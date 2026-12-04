import os
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch


BRIDGE = Path(__file__).parent / "upnp-bridge/musicards_upnp_bridge.py"
SETTINGS = {
    "BRIDGE_PORT": "9421",
    "BRIDGE_HOST": "127.0.0.1",
    "BRIDGE_PARENT_PID": "123",
    "RENDERER_IP": "192.168.0.10",
    "SITE_ROOT": ".",
    "ALLOWED_ORIGINS": "https://music.example.test/",
    "ALLOWED_HOSTS": "BRIDGE.example.test",
}


def load_settings(environment):
    with patch.dict(os.environ, environment, clear=True):
        return runpy.run_path(str(BRIDGE))


class BridgeEnvironmentTests(unittest.TestCase):
    def test_reads_both_prefixes(self):
        for prefix in ("MUSICARDS_", "MUSICBRAINZ_EXPLORER_"):
            with self.subTest(prefix=prefix):
                settings = load_settings({prefix + key: value for key, value in SETTINGS.items()})
                self.assertEqual(settings["PORT"], 9421)
                self.assertEqual(settings["HOST"], "127.0.0.1")
                self.assertEqual(settings["PARENT_PID"], 123)
                self.assertEqual(settings["RENDERER_IP"], "192.168.0.10")
                self.assertEqual(settings["SITE_ROOT"], Path.cwd())
                self.assertIn("https://music.example.test", settings["ALLOWED_ORIGINS"])
                self.assertEqual(settings["ALLOWED_HOSTS"], {"bridge.example.test"})

    def test_explorer_names_override_legacy_values_including_empty_settings(self):
        settings = load_settings({
            "MUSICARDS_BRIDGE_PORT": "9421",
            "MUSICARDS_ALLOWED_ORIGINS": "https://old.example.test",
            "MUSICARDS_RENDERER_IP": "192.168.0.10",
            "MUSICBRAINZ_EXPLORER_BRIDGE_PORT": "9521",
            "MUSICBRAINZ_EXPLORER_ALLOWED_ORIGINS": "",
            "MUSICBRAINZ_EXPLORER_RENDERER_IP": "",
        })
        self.assertEqual(settings["PORT"], 9521)
        self.assertEqual(settings["ALLOWED_ORIGINS"], {"https://hildgyorgy.github.io"})
        self.assertEqual(settings["RENDERER_IP"], "")


if __name__ == "__main__":
    unittest.main()
