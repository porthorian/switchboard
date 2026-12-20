"""Build Switchboard's pinned macOS arm64 CEF with H.264 and AAC support."""

import argparse
import hashlib
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "target/cef-media-145"
DEPOT = WORK / "depot_tools"
SRC = WORK / "chromium/src"
CEF = SRC / "cef"
CONFIG = "Release_GN_arm64"
OUT = SRC / "out" / CONFIG
SDK = ROOT / "target/cef-media-sdk-145"
ACTIVE = SDK / "active.sha256"
FRAMEWORK = "Chromium Embedded Framework.framework"

CEF_VERSION = "145.0.26+g6ed7554+chromium-145.0.7632.110"
CEF_COMMIT = "6ed7554bb3a1cf0b37b7efa4f6da427a0e1aa93a"
CHROMIUM_COMMIT = "26962b44c2d9a1f7ef8e24dd9e3c9151ea8bd463"
# src/third_party/depot_tools in this Chromium revision's DEPS.
DEPOT_COMMIT = "fb0b652edba70f5c4ac867f3beca9e535f905b4c"
CEF_URL = "https://github.com/chromiumembedded/cef.git"
CHROMIUM_URL = "https://chromium.googlesource.com/chromium/src.git"
DEPOT_URL = "https://chromium.googlesource.com/chromium/tools/depot_tools.git"
GN_DEFINES = 'proprietary_codecs=true ffmpeg_branding="Chrome" symbol_level=0'


def run(cwd, *args):
    print("+", *args, flush=True)
    subprocess.run(args, cwd=cwd, check=True)


def output(cwd, *args):
    return subprocess.check_output(args, cwd=cwd, text=True).strip()


def check_checkout(path, url, commit):
    if (not (path / ".git").is_dir()
            or output(path, "git", "remote", "get-url", "origin") != url
            or output(path, "git", "rev-parse", "HEAD") != commit):
        raise ValueError(f"Expected {url} at {commit} in {path}")


def checkout(path, url, commit, *, full_history=False):
    new = not path.exists()
    if new:
        if full_history:
            # CEF computes its version from the branch history and origin/master.
            run(path.parent, "git", "clone", "--no-checkout", url, path.name)
        else:
            run(path.parent, "git", "init", path.name)
            run(path, "git", "remote", "add", "origin", url)
    if not (path / ".git").is_dir() or output(path, "git", "remote", "get-url", "origin") != url:
        raise ValueError(f"Unexpected checkout at {path}")
    if new or subprocess.run(["git", "rev-parse", "-q", "--verify", "HEAD"], cwd=path,
                             stdout=subprocess.DEVNULL).returncode:
        if not full_history:
            run(path, "git", "fetch", "--depth=1", "--no-tags", "origin", commit)
        run(path, "git", "checkout", "--detach", commit)
    check_checkout(path, url, commit)


def prepare_environment():
    if sys.platform != "darwin" or platform.machine() != "arm64":
        raise ValueError("Use a native arm64 macOS shell")
    if any(c.isspace() for c in str(WORK)):
        raise ValueError("Chromium requires a checkout path without whitespace")
    home = WORK / "home"
    home.mkdir(parents=True, exist_ok=True)
    # Keep gclient's Git preferences, package caches and tools in this checkout.
    os.environ.update(
        HOME=str(home), PATH=f"{DEPOT}:{os.environ['PATH']}",
        GIT_CEILING_DIRECTORIES=str(WORK), GIT_TERMINAL_PROMPT="0",
        DEPOT_TOOLS_UPDATE="0", DEPOT_TOOLS_METRICS="0", DEPOT_TOOLS_COLLECT_METRICS="0",
        GN_DEFINES=GN_DEFINES, GN_OUT_CONFIGS=CONFIG,
    )
    for name in ("DEPOT_TOOLS_REPORT_BUILD", "FORCE_MAC_TOOLCHAIN", "GN_ARGUMENTS"):
        os.environ.pop(name, None)


def sync():
    checkout(DEPOT, DEPOT_URL, DEPOT_COMMIT)
    if not (DEPOT / "python3_bin_reldir.txt").is_file():
        run(DEPOT, str(DEPOT / "ensure_bootstrap"))
    SRC.parent.mkdir(exist_ok=True)
    checkout(SRC, CHROMIUM_URL, CHROMIUM_COMMIT)
    checkout(CEF, CEF_URL, CEF_COMMIT, full_history=True)
    if not (SRC.parent / ".gclient").exists():
        run(SRC.parent, "gclient", "config", "--name=src", "--unmanaged", CHROMIUM_URL)
    # A failed first sync must retry all dependencies before running CEF's
    # patcher. Subsequent builds reuse the patched source and Ninja outputs.
    marker = WORK / "synced"
    revisions = "\n".join([CHROMIUM_COMMIT, DEPOT_COMMIT, CEF_COMMIT])
    if not marker.is_file() or marker.read_text() != revisions:
        run(SRC.parent, "gclient", "sync", "--no-history", "--nohooks",
            "--revision", "src@" + CHROMIUM_COMMIT)
        check_checkout(SRC, CHROMIUM_URL, CHROMIUM_COMMIT)
        (WORK / "hooks-complete").unlink(missing_ok=True)
        marker.write_text(revisions)


def prepare_client_menu():
    # ibtool is exclusive to Xcode. Reuse only the two compiled menu resources
    # from the upstream client built at the exact same CEF revision.
    menu = CEF / "tests/cefclient/mac/English.lproj/MainMenu.nib"
    resources = {
        "keyedobjects.nib": "9ba2cea5e5b48083b063a7ebf097425a0cf789eeb5647236fd78443370665e3b",
        "keyedobjects-101300.nib": "5c28462282dab2d3298baf52eb31ebb1c205acf231a504023fdbbb075b9ee0bf",
    }
    if all((menu / name).is_file() and sha256(menu / name) == checksum
           for name, checksum in resources.items()):
        return
    client = f"cef_binary_{CEF_VERSION}_macosarm64_client"
    archive = WORK / "cefclient.tar.bz2"
    expected = "90f3c8b589ee731ca85e963128138e51634d438ef94af0868401f14fbd1f61e5"
    if not archive.is_file() or sha256(archive) != expected:
        url = "https://cef-builds.spotifycdn.com/" + quote(client) + ".tar.bz2"
        with tempfile.TemporaryDirectory(dir=WORK) as stage:
            download = Path(stage) / archive.name
            run(WORK, "curl", "--fail", "--location", "--proto", "=https",
                "--proto-redir", "=https", "--retry", "3", "--output", download, url)
            if sha256(download) != expected:
                raise ValueError("Unexpected upstream client archive")
            download.replace(archive)
    prefix = client + "/Release/cefclient.app/Contents/Resources/English.lproj/MainMenu.nib/"
    menu.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive, "r|bz2") as source:
        for member in source:
            name = Path(member.name).name
            if name in resources and member.name == prefix + name and member.isfile():
                data = source.extractfile(member).read()
                if hashlib.sha256(data).hexdigest() != resources.pop(name):
                    raise ValueError(f"Invalid menu resource {name}")
                (menu / name).write_bytes(data)
    if resources:
        raise ValueError("Client archive is missing menu resources")


def prepare_mac_tools():
    run(ROOT, "xcrun", "--sdk", "macosx", "--show-sdk-version")
    patch = ROOT / "scripts/cef_mac_clt.patch"
    applied = subprocess.run(["git", "apply", "--reverse", "--check", patch],
                             cwd=SRC, stderr=subprocess.DEVNULL).returncode == 0
    if output(ROOT, "xcode-select", "-p").endswith("/CommandLineTools"):
        prepare_client_menu()
        if not applied:
            run(SRC, "git", "apply", patch)
    else:
        run(ROOT, "xcodebuild", "-version")
        run(ROOT, "xcrun", "--find", "ibtool")
        if applied:
            run(SRC, "git", "apply", "--reverse", patch)


def build():
    sync()
    prepare_mac_tools()
    os.environ["PATH"] = f"{DEPOT / 'python-bin'}:{os.environ['PATH']}"
    if not (WORK / "hooks-complete").exists():
        run(SRC.parent, "gclient", "runhooks")
        (WORK / "hooks-complete").touch()
    run(CEF, "python3", "tools/gclient_hook.py")
    check_args(OUT / "args.gn")
    run(SRC, "autoninja", "-C", "out/" + CONFIG, "cefclient")
    print("Test this build with the loopback media fixture before packaging.")
    print(OUT / "cefclient.app")


def check_args(path):
    # gclient_hook.py generates one literal assignment per line.
    pairs = re.findall(r"(?m)^[ \t]*(\w+)[ \t]*=[ \t]*(.*)$", path.read_text())
    args = dict(pairs)
    if len(args) != len(pairs):
        raise ValueError(f"Duplicate GN arguments in {path}")
    expected = {
        "target_cpu": '"arm64"', "is_debug": "false", "is_component_build": "false",
        "proprietary_codecs": "true", "ffmpeg_branding": '"Chrome"',
    }
    for key, value in expected.items():
        if args.get(key) != value:
            raise ValueError(f"Missing {key}={value} in {path}")


def check_dist(dist):
    check_args(dist / "args.gn")
    readme = (dist / "README.txt").read_text()
    if any(item not in readme for item in (CEF_VERSION, "@" + CEF_COMMIT, "@" + CHROMIUM_COMMIT)):
        raise ValueError("Distribution does not match Switchboard's pinned CEF and Chromium")
    headers = dist / "include"
    version = (headers / "cef_version.h").read_text()
    if (f'#define CEF_VERSION "{CEF_VERSION}"' not in version
            or f'#define CEF_COMMIT_HASH "{CEF_COMMIT}"' not in version
            or '#define CEF_API_HASH_14500 "b2511b07e182653ba558bf1873cc45738ba598da"'
            not in (headers / "cef_api_versions.h").read_text()):
        raise ValueError("Expected the pinned macOS CEF 14500 headers")
    framework = dist / "Release" / FRAMEWORK
    for item in ("Chromium Embedded Framework", "Libraries/libcef_sandbox.dylib",
                 "Libraries/libEGL.dylib", "Libraries/libGLESv2.dylib",
                 "Resources/Info.plist", "Resources/icudtl.dat", "Resources/resources.pak",
                 "Resources/chrome_100_percent.pak", "Resources/chrome_200_percent.pak",
                 "Resources/v8_context_snapshot.arm64.bin"):
        path = framework / item
        if not path.is_file() or not path.stat().st_size:
            raise ValueError(f"Missing framework file {path}")
    for item in ("Chromium Embedded Framework", "Libraries/libcef_sandbox.dylib"):
        if output(dist, "lipo", "-archs", framework / item) != "arm64":
            raise ValueError(f"Expected an arm64 build of {item}")


def sha256(path):
    result = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def digest(directory):
    """Hash sorted file names and contents, including resources and build args."""
    result = hashlib.sha256()
    for path in sorted(directory.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"Unexpected symbolic link {path}")
        if path.is_dir():
            continue
        if not path.is_file():
            raise ValueError(f"Unexpected file type {path}")
        name = path.relative_to(directory).as_posix()
        result.update(f"{sha256(path)}  {name}\n".encode())
    return result.hexdigest()


def verified_sdk():
    if ACTIVE.is_symlink() or SDK.is_symlink():
        raise ValueError("Expected a local SDK directory and checksum file")
    checksum = ACTIVE.read_text().strip()
    if not re.fullmatch("[a-f0-9]{64}", checksum):
        raise ValueError(f"Invalid SDK checksum in {ACTIVE}")
    dist = SDK / checksum
    if not dist.is_dir() or dist.is_symlink() or digest(dist) != checksum:
        raise ValueError(f"Media SDK checksum mismatch at {dist}")
    check_dist(dist)
    return dist


def package():
    check_checkout(DEPOT, DEPOT_URL, DEPOT_COMMIT)
    check_checkout(SRC, CHROMIUM_URL, CHROMIUM_COMMIT)
    check_checkout(CEF, CEF_URL, CEF_COMMIT)
    check_args(OUT / "args.gn")
    if SDK.is_symlink():
        raise ValueError("Expected a local SDK directory")
    SDK.mkdir(exist_ok=True)
    # Only change the selected SDK after make_distrib and validation succeed.
    with tempfile.TemporaryDirectory(dir=SDK) as stage:
        run(CEF / "tools", str(DEPOT / "python-bin/python3"), "make_distrib.py",
            "--output-dir=" + stage,
            "--distrib-subdir=media", "--ninja-build", "--arm64-build", "--minimal",
            "--allow-partial", "--no-symbols", "--no-archive")
        dist = Path(stage) / "media_minimal"
        shutil.copyfile(OUT / "args.gn", dist / "args.gn")
        check_dist(dist)
        checksum = digest(dist)
        destination = SDK / checksum
        if not destination.exists():
            dist.rename(destination)
        elif destination.is_symlink() or digest(destination) != checksum:
            raise ValueError(f"Unexpected existing SDK at {destination}")
        selection = Path(stage) / ACTIVE.name
        selection.write_text(checksum + "\n")
        selection.replace(ACTIVE)
    print("Selected media SDK", destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["sync", "build", "package", "check"],
                        help="Fetch sources, compile cefclient, package a tested build, or verify the SDK")
    action = parser.parse_args().action
    if action == "check":
        print(verified_sdk())
        return
    prepare_environment()
    if action == "sync":
        sync()
        return
    if action == "build":
        build()
    else:
        package()


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(f"Media CEF error — {error}")
