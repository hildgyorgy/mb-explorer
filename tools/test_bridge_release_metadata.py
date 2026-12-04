import importlib.util
from pathlib import Path
import tempfile
import unittest


MODULE_PATH = Path(__file__).parent / "upnp-bridge/macos/release_metadata.py"
SPEC = importlib.util.spec_from_file_location("bridge_release_metadata", MODULE_PATH)
METADATA = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(METADATA)


class BridgeReleaseMetadataTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.explorer = self.root / "assets/js/core/config.js"
        self.bridge = self.root / "tools/upnp-bridge/musicards_upnp_bridge.py"
        for path in (self.explorer, self.bridge):
            path.parent.mkdir(parents=True)

    def test_derives_package_for_the_two_source_versions(self):
        self.explorer.write_text('export const APP_VERSION = "4.5.6";\n', encoding="utf-8")
        self.bridge.write_text('BRIDGE_VERSION = "1.2.3"\n', encoding="utf-8")
        arm = METADATA.release_metadata(self.root, "arm64")
        intel = METADATA.release_metadata(self.root, "x86_64")
        self.assertEqual(arm["release_tag"], "bridge-v1.2.3-explorer-v4.5.6")
        self.assertEqual(arm["artifact_name"], "MusicBrainz-Explorer-Bridge-1.2.3-Explorer-4.5.6-macOS-arm64")
        self.assertEqual(arm["dmg_path"], "tools/upnp-bridge/dist/MusicBrainz-Explorer-Bridge-1.2.3-macOS-arm64.dmg")
        self.assertEqual(intel["dmg_filename"], "MusicBrainz-Explorer-Bridge-1.2.3-macOS-x86_64.dmg")

    def test_ambiguous_source_blocks_packaging(self):
        self.explorer.write_text('export const APP_VERSION = "4.5.6";\n', encoding="utf-8")
        self.bridge.write_text('BRIDGE_VERSION = "1.2.3"\nBRIDGE_VERSION = "2.0.0"\n', encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "exactly one BRIDGE_VERSION"):
            METADATA.release_metadata(self.root, "arm64")


if __name__ == "__main__":
    unittest.main()
