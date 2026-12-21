"""Offline regression checks for the media SDK selection used at bundle time."""

import hashlib
import os
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import build_media_cef as media


class MediaSdkTests(unittest.TestCase):
    def setUp(self):
        target = media.ROOT / "target"
        target.mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=target)
        self.addCleanup(temporary.cleanup)
        sdk = Path(temporary.name)
        paths = patch.multiple(media, SDK=sdk, ACTIVE=sdk / "active.sha256")
        paths.start()
        self.addCleanup(paths.stop)
        self.dist = sdk / "stage"
        self.dist.mkdir()
        (self.dist / "args.gn").write_text(
            'target_cpu="arm64"\nis_debug=false\nis_component_build=false\n'
            'proprietary_codecs=true\nffmpeg_branding="Chrome"\n'
            'is_official_build=true\ndisable_fieldtrial_testing_config=true\n'
            'enable_dsyms=false\nsymbol_level=0\n'
        )

    def select(self):
        checksum = media.digest(self.dist)
        self.dist = self.dist.rename(media.SDK / checksum)
        media.ACTIVE.write_text(checksum + "\n")

    def test_pins_match_switchboard(self):
        bindings = (media.ROOT / "crates/switchboard-cef-sys/src/generated.rs").read_text()
        self.assertIn(f'CEF_VERSION: &str = "{media.CEF_VERSION}"', bindings)
        self.assertIn(f"CEF_API_VERSION: i32 = {media.CEF_API_VERSION};", bindings)
        self.assertIn(f'CEF_API_HASH_MAC: &str = "{media.CEF_API_HASH_MAC}"', bindings)
        generator = (media.ROOT / "scripts/generate_cef_bindings.sh").read_text()
        self.assertIn(f'PINNED_CEF_VERSION="{media.CEF_VERSION}"', generator)
        self.assertIn(f'PINNED_CEF_API_VERSION="{media.CEF_API_VERSION}"', generator)

    @unittest.skipUnless(sys.platform == "darwin", "macOS bundle preflight")
    def test_old_dev_bundle_is_rejected_before_replacement(self):
        builder = self.dist / "scripts/build_macos_dev_app.sh"
        builder.parent.mkdir()
        shutil.copy2(media.ROOT / "scripts" / builder.name, builder)
        contents = self.dist / "target/dev-bundle/Switchboard Dev.app/Contents"
        framework = contents / "Frameworks" / media.FRAMEWORK
        (framework / "Resources").mkdir(parents=True)
        plist = {"CFBundleShortVersionString": "145.0.26.0"}
        (framework / "Resources/Info.plist").write_bytes(plistlib.dumps(plist))
        binary = framework / "Chromium Embedded Framework"
        binary.write_bytes(b"previous build")
        binary.chmod(0o755)
        env = {k: v for k, v in os.environ.items() if not k.startswith("SWITCHBOARD_")}
        result = subprocess.run([builder], env=env, text=True, capture_output=True)
        self.assertEqual(result.returncode, 2)
        version = media.CEF_VERSION.split("+")[0]
        self.assertIn(f"Expected CEF {version}, found 145.0.26.0", result.stderr)
        self.assertEqual(binary.read_bytes(), b"previous build")

    def test_reuse_only_verified_downloads(self):
        profile = self.dist / "mac-arm.profdata"
        data = b"matching optimization profile"
        checksum = hashlib.sha256(data).hexdigest()
        profile.write_bytes(b"previous download")
        with patch.object(media, "WORK", media.SDK), patch.object(media, "run") as fetch:
            def download(*args):
                args[-2].write_bytes(b"truncated")

            fetch.side_effect = download
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                media.download_verified("https://example.invalid/profile", profile, checksum)
            self.assertEqual(profile.read_bytes(), b"previous download")

            fetch.side_effect = lambda *args: args[-2].write_bytes(data)
            media.download_verified("https://example.invalid/profile", profile, checksum)
            self.assertEqual(profile.read_bytes(), data)
            fetch.reset_mock()
            media.download_verified("https://example.invalid/profile", profile, checksum)
            fetch.assert_not_called()

    def test_reject_profile_name_outside_build_directory(self):
        build = self.dist / "chrome/build"
        build.mkdir(parents=True)
        (build / "mac-arm.pgo.txt").write_text("../external.profdata")
        with patch.object(media, "SRC", self.dist), patch.object(media, "download_verified") as fetch:
            with self.assertRaisesRegex(ValueError, "PGO profile name"):
                media.prepare_profiles()
            fetch.assert_not_called()

    def test_gn_requires_both_flags_and_release_arm64(self):
        path = self.dist / "args.gn"
        media.check_args(path)
        valid = path.read_text()
        for line in valid.splitlines():
            with self.subTest(removed=line), self.assertRaises(ValueError):
                path.write_text(valid.replace(line, ""))
                media.check_args(path)
        for invalid in [valid.replace("Chrome", "Chromium"), valid.replace("arm64", "x64"),
                        valid.replace("true", "false"), valid + "is_debug=true\n"]:
            with self.subTest(args=invalid), self.assertRaises(ValueError):
                path.write_text(invalid)
                media.check_args(path)

    def test_requested_flags_are_insufficient_without_decoder_outputs(self):
        header = self.dist / "gen/media/media_buildflags.h"
        header.parent.mkdir(parents=True)
        flags = ["USE_PROPRIETARY_CODECS", "ENABLE_FFMPEG_VIDEO_DECODERS",
                 "ENABLE_HLS_DEMUXER", "ENABLE_MSE_MPEG2TS_STREAM_PARSER"]
        header.write_text("".join(f"#define BUILDFLAG_INTERNAL_{name}() (1)\n" for name in flags))
        objs = self.dist / "obj/third_party/ffmpeg/ffmpeg_internal"
        objs.mkdir(parents=True)
        for name in ("aacdec.o", "h264dec.o"):
            with self.assertRaisesRegex(ValueError, name):
                media.check_playback_build(self.dist)
            (objs / name).write_bytes(b"object")
        media.check_playback_build(self.dist)
        header.write_text(header.read_text().replace("ENABLE_HLS_DEMUXER() (1)", "ENABLE_HLS_DEMUXER() (0)"))
        with self.assertRaisesRegex(ValueError, "ENABLE_HLS_DEMUXER"):
            media.check_playback_build(self.dist)

    def test_package_requires_the_completed_framework_and_its_build_settings(self):
        out = self.dist
        framework = out / "cefclient.app/Contents/Frameworks" / media.FRAMEWORK / "Versions/A"
        framework.mkdir(parents=True)
        binary = framework / "Chromium Embedded Framework"
        binary.write_bytes(b"first build")
        receipt = out / "switchboard-built.sha256"
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            media.check_built_client(out)
        receipt.write_text(media.build_receipt(out))
        self.assertEqual(media.check_built_client(out), receipt.read_text())
        binary.write_bytes(b"changed build")
        with self.assertRaisesRegex(ValueError, "changed client"):
            media.check_built_client(out)
        binary.write_bytes(b"first build")
        (out / "args.gn").write_text("new settings")
        with self.assertRaisesRegex(ValueError, "changed client"):
            media.check_built_client(out)

    def test_sdk_change_invalidates_selection(self):
        resources = self.dist / "Release" / media.FRAMEWORK / "Resources"
        resources.mkdir(parents=True)
        (resources / "resources.pak").write_bytes(b"data")
        self.select()
        with patch.object(media, "check_dist") as check:
            self.assertEqual(media.verified_sdk(), self.dist)
            check.assert_called_once_with(self.dist)
        (self.dist / "Release" / media.FRAMEWORK / "Resources/resources.pak").write_bytes(b"edit")
        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            media.verified_sdk()

    def test_distribution_must_match_tested_client_before_switching_sdk(self):
        out = self.dist
        framework = out / "cefclient.app/Contents/Frameworks" / media.FRAMEWORK / "Versions/A"
        framework.mkdir(parents=True)
        binary = framework / "Chromium Embedded Framework"
        binary.write_bytes(b"tested")
        (out / "switchboard-built.sha256").write_text(media.build_receipt(out))
        media.ACTIVE.write_text("a" * 64 + "\n")

        def make_distrib(*args):
            dest = next(arg.split("=", 1)[1] for arg in args if str(arg).startswith("--output-dir="))
            copied = Path(dest) / "media_minimal/Release" / media.FRAMEWORK
            copied.mkdir(parents=True)
            (copied / binary.name).write_bytes(payload)

        with patch.object(media, "OUT", out), patch.object(media, "check_checkout"), \
                patch.object(media, "check_playback_build"), patch.object(media, "check_dist"), \
                patch.object(media, "run", side_effect=make_distrib), patch("builtins.print"):
            payload = b"different"
            with self.assertRaisesRegex(ValueError, "differ from the cefclient build"):
                media.package()
            self.assertEqual(media.ACTIVE.read_text().strip(), "a" * 64)
            payload = binary.read_bytes()
            media.package()
            selected = media.verified_sdk()
            self.assertEqual((selected / "Release" / media.FRAMEWORK / binary.name).read_bytes(), payload)
            self.assertEqual((selected / "args.gn").read_bytes(), (out / "args.gn").read_bytes())

    def test_checksum_cannot_select_an_arbitrary_path(self):
        media.ACTIVE.write_text("../other-sdk\n")
        with self.assertRaisesRegex(ValueError, "Invalid SDK checksum"):
            media.verified_sdk()

    def test_dangling_links_are_rejected(self):
        (self.dist / "link").symlink_to("missing")
        with self.assertRaisesRegex(ValueError, "symbolic link"):
            media.digest(self.dist)

    def test_incomplete_version_metadata_is_rejected(self):
        (self.dist / "README.txt").write_text(media.CEF_VERSION + "\n@" + media.CEF_COMMIT)
        self.select()
        with self.assertRaisesRegex(ValueError, "pinned CEF and Chromium"):
            media.verified_sdk()

    def test_mac_api_hash_and_framework_resources_are_required(self):
        (self.dist / "README.txt").write_text(
            f"{media.CEF_VERSION}\n@{media.CEF_COMMIT}\n@{media.CHROMIUM_COMMIT}"
        )
        headers = self.dist / "include"
        headers.mkdir()
        (headers / "cef_version.h").write_text(
            f'#define CEF_VERSION "{media.CEF_VERSION}"\n#define CEF_COMMIT_HASH "{media.CEF_COMMIT}"'
        )
        versions = headers / "cef_api_versions.h"
        definition = f'#define CEF_API_HASH_{media.CEF_API_VERSION} "{media.CEF_API_HASH_MAC}"'
        versions.write_text("#elif defined(OS_LINUX)\n" + definition)
        with self.assertRaisesRegex(ValueError, "macOS CEF"):
            media.check_dist(self.dist)
        versions.write_text("#elif defined(OS_MAC)\n" + definition)
        framework = self.dist / "Release" / media.FRAMEWORK
        for name in media.FRAMEWORK_FILES:
            path = framework / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"fixture")
        with patch.object(media, "output", return_value="arm64"):
            media.check_dist(self.dist)
        with patch.object(media, "output", return_value="x86_64"):
            with self.assertRaisesRegex(ValueError, "arm64"):
                media.check_dist(self.dist)
        for name in ("Libraries/libcef_sandbox.dylib", "Resources/webui_code_cache.arm64.pak"):
            with self.subTest(missing=name):
                (framework / name).write_bytes(b"")
                with self.assertRaisesRegex(ValueError, name):
                    media.check_dist(self.dist)
                (framework / name).write_bytes(b"fixture")


if __name__ == "__main__":
    unittest.main()
