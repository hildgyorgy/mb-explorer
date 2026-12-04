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
    def test_reads_explorer_settings(self):
        settings = load_settings({f"MUSICBRAINZ_EXPLORER_{key}": value for key, value in SETTINGS.items()})
        self.assertEqual(settings["PORT"], 9421)
        self.assertEqual(settings["HOST"], "127.0.0.1")
        self.assertEqual(settings["PARENT_PID"], 123)
        self.assertEqual(settings["RENDERER_IP"], "192.168.0.10")
        self.assertEqual(settings["SITE_ROOT"], Path.cwd())
        self.assertIn("https://music.example.test", settings["ALLOWED_ORIGINS"])
        self.assertEqual(settings["ALLOWED_HOSTS"], {"bridge.example.test"})

    def test_uses_defaults_when_settings_are_unset(self):
        settings = load_settings({})
        self.assertEqual(settings["PORT"], 9181)
        self.assertEqual(settings["ALLOWED_ORIGINS"], {"https://hildgyorgy.github.io"})
        self.assertEqual(settings["RENDERER_IP"], "")


if __name__ == "__main__":
    unittest.main()
