![MusicBrainz Explorer screenshot](assets/hero.png)

# MusicBrainz Explorer

A small, framework-free web app for exploring MusicBrainz releases and playing
the matching files from your own music library.

▶ [Open MusicBrainz Explorer](https://hildgyorgy.github.io/mb-explorer/)

❔ [How to, support and privacy](https://hildgyorgy.github.io/mb-explorer/support.html)

Built on the MusicBrainz API and Cover Art Archive. Designed for clear credits,
calm navigation and an optional local playback layer.

**Explore releases. Play your own library.**

## What it focuses on

- Fast MusicBrainz release search
- Clean release overview with cover art and edition metadata
- Expandable track details with performers, writers, works and technical credits
- Versions of the same release group
- Artist information and discography
- Cover navigation, MusicBrainz and Discogs links, and streaming links from the release group's digital editions on physical release pages
- Classical works and movements presented as structured track groups
- Slate and Olive glass palettes in light and dark modes, with responsive desktop and mobile layouts
- Local-library results integrated into the same MusicBrainz search
- Local-folder and Navidrome/OpenSubsonic sources, with separate HTTPS browser and local UPnP stream addresses
- System-audio playback and optional UPnP network-renderer output through the Mac Bridge app
- MusicBrainz compatibility reports for connected libraries
- Minimal playback controls that stay available while browsing other releases
- Full-screen Now Playing view with release artwork, track credits, stereo meters and a frequency analyzer for local files and Navidrome through System audio
- Source information such as codec, bit depth, sample rate and channel count

The Explorer remains a complete MusicBrainz viewer without a connected music
folder. Local playback is an optional additional layer.

The transport controls sit under the seek bar. During System audio playback,
the meter switch above it opens and closes Now Playing. Esc also returns to
browsing. Now Playing places the elapsed time and duration between the meters.
While browsing, the times appear below the seek bar on the right. The meters
start when the view opens. If the browser needs to route playback through Web
Audio for the meters, closing the view restores direct playback.
**Settings → VU + Spectrum** switches between Modern, with meters on the
metal surface, and Classic, with recessed windows for the meters and cover.
The Classic meter window lights up around the edges in dark mode.
On wide screens the header shows the release year and a File column lists
the available source, format, bit depth and sample rate.
**Settings → Theme** chooses Slate or Olive. Slate is the default.
The sun/moon button controls light or dark mode.

## Searching MusicBrainz

Use the search field at the top of the page:

| Input | Search |
| --- | --- |
| `miles davis,` | Artist |
| `, kind of blue` | Release title |
| `miles davis, kind of blue` | Artist and release title must both match |
| `353021d1-3d84-4f17-9fe4-66788d785a9d` | Exact release MBID |

You can also paste a MusicBrainz release URL. In a connected library, the text
after the comma can also match a track title, as in `miles davis, so what`.

## Playing your local music

The Explorer does not identify albums from folder names. It connects local
files to MusicBrainz releases and recordings using the MBIDs embedded in their
metadata.

### Requirements

- Music files tagged with [MusicBrainz Picard](https://picard.musicbrainz.org/)
- A MusicBrainz release MBID in each file
- A MusicBrainz recording MBID in each file
- FLAC or M4A files (ALAC/AAC)
- A generated `library.json` file in the root of each connected Music folder

The current library model assumes that one album folder represents one MusicBrainz
release. Multi-disc releases work naturally when all their files are kept in
that release folder; MusicBrainz provides the disc and track structure shown
by the Explorer.

### 1. Create the library index

There are two supported methods. Run either method separately for each source folder.

#### Browser indexer

1. Open the Explorer.
2. Open **Settings** with the gear icon, then choose **Local** under **Source**.
3. Select **Create Library Index** and choose one source folder.
4. Approve saving the generated index and report.
5. Keep `library.json` and `library-report.json` in the root of that source folder.

Indexing happens entirely in the browser. Embedded cover artwork is skipped;
only the required tags, technical audio properties and relative file locations
are read. The generated file uses index format version 2 and stores both the
MusicBrainz recording and release-track IDs. A folder is indexed when its
readable files identify one release MBID. Untagged tracks can remain in that
folder, and conflicting release IDs are flagged in the report. An older
version 2 index still loads. The first reindex rereads its folders once to
record the per-file release tags needed for later reuse.

At the end of indexing, the Explorer shows a local tagging report grouped into
fully tagged, partially tagged, missing-release-MBID and incomplete-metadata
albums. Display names come from embedded Album Artist and Album tags; folder
names are never used as album identities in the report. The report is also
saved as `library-report.json`, so it can be reopened after reconnecting the
Music folder.

The new index is active immediately. Browsers with persistent directory-handle
support remember connected folders and restore access automatically where permitted.
A browser may still ask you to approve access again; browsers without this
support require each folder to be selected again.

Some browsers use the word **Upload** in their native folder picker. Despite
that wording, the Explorer does not upload your index or music files to a
server.

#### Python indexer

[`generate_library.py`](generate_library.py) provides a faster command-line
alternative for large libraries. It uses only the Python standard library and
requires no additional packages.

macOS or Linux:

```bash
python3 generate_library.py "/path/to/Music"
```

Windows:

```powershell
py generate_library.py "D:\Music"
```

You may also run the script without a path and enter or drag the Music folder
path when prompted:

```bash
python3 generate_library.py
```

By default, the script writes `library.json` and `library-report.json` into the
selected Music folder and reports how many albums and files were indexed and
how long it took.

### 2. Connect or reconnect Music folders

1. Open **Settings** with the gear icon, then choose **Local** under **Source**.
2. Select **Connect Music Folders**.
3. Choose a Music folder that contains its own `library.json`.
4. Repeat for each source folder. The connected folders appear below the button and can be removed there.

The Explorer combines the indexes for search and playback while keeping each
file tied to its source folder. When persistent directory handles are supported,
folders are remembered across sessions, although the browser may ask for
permission again. The folder list shows `../` before each folder name as a
visual label; browsers do not reveal the full path. Removing a folder from
Explorer does not delete its files.

### 3. Search and play

Search normally in the same field used for MusicBrainz:

- A small play triangle marks releases found in the connected library.
- Open a marked release.
- Hover over a track number and select the play icon.
- The mini-player at the bottom of the window remains active while you explore another release.

Playability is matched per track. An exact MusicBrainz release-track ID is
preferred; recording ID is used only when release-track data is unavailable.
This prevents another medium or layer of the same release from appearing
playable merely because it uses the same recording.

The release header shows how many tracks are available locally, for example
`Local: 8 / 8 playable`.

## Privacy and local access

- The hosted webapp has no application backend; UPnP playback uses the optional
  local Bridge app.
- Music files are not uploaded to the project or to MusicBrainz.
- Browser indexing runs locally on your device.
- Playback uses the original files from your connected Music folders.
- Folder access is controlled by the browser; supported browsers can remember
  connected folders and may ask for permission again.

The app itself is hosted as static files on GitHub Pages. MusicBrainz metadata
and cover art are requested from their respective public services.

For Navidrome, use a dedicated account without administrator privileges. The
Explorer saves a reusable login token in the browser so it can reconnect.
Keep playback URLs private, since they carry the login token.
[Navidrome setup and saved login](https://hildgyorgy.github.io/mb-explorer/support.html#navidrome-saved-login)

## Audio playback

Playback uses the browser's native HTML audio pipeline. The Explorer requests
the original local file and does not deliberately transcode it.

The mini-player can display source properties stored in the index when the window is wide enough, for example:

```text
SOURCE LOCAL FILE • ALAC · 16-bit / 44.1 kHz • STEREO
```

Because the browser, operating-system mixer and selected audio device remain
part of the playback chain, bit-perfect output cannot be guaranteed.

## Current scope and limitations

- The indexers currently support FLAC and M4A (ALAC/AAC).
- Files must already be tagged correctly with Picard.
- One local copy is expected for each MusicBrainz release MBID.
- Persistent local-folder access depends on browser support and permission policy.
- Browser support and folder-picker wording vary by platform.
- If Safari on iPhone or iPad cannot reach a `.ts.net` Navidrome address, check that Tailscale is connected, then try another browser or temporarily turn off iCloud Private Relay if needed. [Safari setup help](https://hildgyorgy.github.io/mb-explorer/support.html#iphone-private-relay)
- The [Navidrome connection probe](https://hildgyorgy.github.io/mb-explorer/tools/navidrome-probe.html) compares browser requests to your server without asking for your login.
- Cloud-storage connections are not currently supported.

## Architecture

Plain HTML, CSS and vanilla JavaScript ES modules.

- No framework
- No build step
- No application server
- No external runtime dependency for the web app

For local development, serve the repository root with a static server and open
`http://localhost:8000/`:

```sh
python3 -m http.server 8000
```

GitHub Pages publishes the repository root from `main`. The optional Bridge
has a separate [build and release guide](tools/upnp-bridge/README.md).

Developer context: [architecture](docs/ARCHITECTURE.md), [current status](docs/STATUS.md),
[roadmap and open questions](docs/ROADMAP.md), [design decisions](docs/DECISIONS.md),
and [project instructions](AGENTS.md). `generate_library.py` is the optional
standalone local indexer.

## Project background

MusicBrainz Explorer evolved from
MusicBrainz Release Viewer
and its local-playback spin-off,
MusicBrainz Release Player.
It preserves the Viewer's release-focused interface and metadata presentation,
then adds local-library mapping and playback.

This is an independent project and is not affiliated with or endorsed by
MusicBrainz or MetaBrainz.

---

© 2026 György Hild<br>
Data: MusicBrainz contributors — CC BY-NC-SA 3.0<br>
Made with respect for structured music data and personal music libraries.
