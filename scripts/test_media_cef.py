"""Offline regression checks for the media SDK selection used at bundle time."""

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
        )

    def select(self):
        checksum = media.digest(self.dist)
        self.dist = self.dist.rename(media.SDK / checksum)
        media.ACTIVE.write_text(checksum + "\n")

    def test_pins_match_switchboard(self):
        bindings = (media.ROOT / "crates/switchboard-cef-sys/src/generated.rs").read_text()
        self.assertIn(f'CEF_VERSION: &str = "{media.CEF_VERSION}"', bindings)
        self.assertIn("CEF_API_VERSION: i32 = 14500;", bindings)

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


if __name__ == "__main__":
    unittest.main()
