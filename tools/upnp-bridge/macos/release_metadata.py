#!/usr/bin/env python3
"""Read release metadata from the Explorer and Bridge source versions."""

import argparse
from pathlib import Path
import re


VERSION_PATTERN = r"[0-9]+\.[0-9]+\.[0-9]+"
FIELDS = ("bridge_version", "explorer_version", "dmg_filename", "dmg_path", "artifact_name", "release_tag")


def read_version(path, declaration):
    matches = re.findall(
        rf'^{re.escape(declaration)}\s*=\s*"({VERSION_PATTERN})"[ \t]*;?[ \t]*$',
        path.read_text(encoding="utf-8"),
        flags=re.MULTILINE,
    )
    if len(matches) != 1:
        raise ValueError(f"{path}: expected exactly one {declaration} version")
    return matches[0]


def release_metadata(repo_root, arch):
    if arch not in {"arm64", "x86_64"}:
        raise ValueError(f"Unsupported macOS architecture: {arch}")
    explorer = read_version(repo_root / "assets/js/core/config.js", "export const APP_VERSION")
    bridge = read_version(repo_root / "tools/upnp-bridge/musicards_upnp_bridge.py", "BRIDGE_VERSION")
    filename = f"MusicBrainz-Explorer-Bridge-{bridge}-macOS-{arch}.dmg"
    return {
        "bridge_version": bridge,
        "explorer_version": explorer,
        "dmg_filename": filename,
        "dmg_path": f"tools/upnp-bridge/dist/{filename}",
        "artifact_name": f"MusicBrainz-Explorer-Bridge-{bridge}-Explorer-{explorer}-macOS-{arch}",
        "release_tag": f"bridge-v{bridge}-explorer-v{explorer}",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arch", required=True, choices=["arm64", "x86_64"])
    parser.add_argument("--field", choices=FIELDS, help="Print one value instead of GitHub Actions outputs.")
    args = parser.parse_args()
    try:
        metadata = release_metadata(Path(__file__).resolve().parents[3], args.arch)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    if args.field:
        print(metadata[args.field])
    else:
        for key, value in metadata.items():
            print(f"{key}={value}")


if __name__ == "__main__":
    main()
