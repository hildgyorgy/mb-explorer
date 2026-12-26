# MusicBrainz Explorer UPnP bridge

A small local helper connecting the MusicBrainz Explorer web app to UPnP
MediaRenderers. It discovers renderers with SSDP, sends AVTransport commands,
and sends direct Navidrome stream URLs to the renderer. The Mac acts only as
the controller; audio bytes do not pass through the Bridge.

The published download is a native macOS menu-bar app. This repository also
contains Docker source files for people building their own deployment; no
prebuilt Docker image or Umbrel package is currently released. The
browser-control API requires loopback access, an allowed Host and Origin for
browser requests, and the installation's pairing code. Renderers on the LAN
can fetch audio using the temporary URL issued for the queued stream.

## macOS user instructions

Use the latest Bridge with the current hosted Explorer or the Explorer bundled
with that Bridge.

Download the Apple Silicon Mac app from the
[latest Bridge release](https://github.com/hildgyorgy/mb-explorer/releases/latest).
The [Bridge setup guide](https://hildgyorgy.github.io/mb-explorer/support.html#upnp-bridge)
covers installation and both playback setups, including the hosted Explorer
with Tailscale Serve.

For each new GitHub release, start with the [release template](RELEASE-TEMPLATE.md)
and add that version’s changes at the end.

1. Open `MusicBrainz-Explorer-Bridge-…-macOS-….dmg`.
2. Drag **MusicBrainz Explorer Bridge** into **Applications**.
3. Start it. On first launch, allow local-network access when macOS asks.
4. The app starts the bridge and shows its logo in the menu bar. The icon is
   blue while the bridge is running and uses the system menu-bar color when
   stopped. Choose **Open MB Explorer locally (easy UPnP playback)** to open
   its bundled webapp at
   `http://127.0.0.1:9181/`. This local webapp talks to the bridge at the
   same address, so Safari does not need Tailscale Serve for bridge control.
   The menu shows the Bridge version and **running** status, and lets you stop or start the bridge, or quit.
   Under **Detected renderers**, it shows each discovered device's name and
   local IP address. Opening the menu refreshes this list in the background.
   Discovery first uses multicast SSDP, then a bounded local-network deep
   search if needed. If both miss a renderer, choose **Renderer IP** and enter
   its local address; the bridge restarts with direct discovery enabled.
5. In the Bridge menu, open **Configure Navidrome URLs…** and enter the Navidrome
   base addresses used by Explorer, including **Home network URL for UPnP** if
   configured. Choose **Copy Bridge Pairing Code** from the same menu.
6. In the local MusicBrainz Explorer, choose **Output → UPnP renderer**, paste the
   pairing code, and select **Discover UPnP renderers**.
7. Select the renderer and play a Navidrome-backed release.

While UPnP playback is active, the speaker button between Next and the seek
bar opens a vertical renderer volume control. It uses the device's own supported
volume range; system-audio playback continues to use the Mac's volume controls.

The Mac, renderer and Navidrome server must be reachable on the relevant local
network. Configure a Home network URL for UPnP playback; without it, only
System audio is available. With it, choose either System audio or UPnP. For
UPnP, the renderer fetches the original Navidrome stream directly, without
audio passing through or being transcoded by the Mac. The Mac must remain
awake while it controls playback. The menu-bar
item can open the Explorer, show the diagnostic log, stop or start the bridge,
or quit the app.

## Run from source

```sh
python3 upnp_bridge.py
```

Set the pairing code and allowed Navidrome URLs in the environment before
starting the Bridge. Generate a separate pairing code for each installation
with `python3 -c 'import secrets; print(secrets.token_urlsafe(32))'`. Keep the code
private and enter it under **Output → UPnP renderer**. Open
`http://127.0.0.1:9181/` for the bundled website. The local and published
websites have separate browser storage.

If multicast discovery does not find a known renderer, supply its local IP for
direct SSDP discovery as well:

```sh
MUSICBRAINZ_EXPLORER_RENDERER_IP=192.168.1.50 python3 upnp_bridge.py
```

The startup message shows `http://localhost:9181` for the default bind address.
`0.0.0.0` means the bridge listens on all network interfaces; it is not a URL
to enter in a browser or the Explorer's Bridge URL field.

Environment variables:

- `MUSICBRAINZ_EXPLORER_BRIDGE_HOST` — listener address, default `0.0.0.0` for
  renderer discovery and control on the local network.
- `MUSICBRAINZ_EXPLORER_BRIDGE_PORT` — HTTP port, default `9181`.
- `MUSICBRAINZ_EXPLORER_RENDERER_IP` — optional private IPv4 address for direct renderer
  discovery alongside multicast.
- `MUSICBRAINZ_EXPLORER_PAIRING_TOKEN` — installation-specific pairing code.
  Renderer discovery and control require it.
- `MUSICBRAINZ_EXPLORER_NAVIDROME_URLS` — comma-separated trusted Navidrome base
  URLs, including any port and path prefix. Both browser stream URLs and Home
  URL renderer stream URLs must use configured servers. The renderer handles
  its own HTTP requests and redirects.
- `MUSICBRAINZ_EXPLORER_ALLOWED_ORIGINS` — additional comma-separated browser origins.
- `MUSICBRAINZ_EXPLORER_ALLOWED_HOSTS` — additional comma-separated Host names for custom
  local proxy setups. The default accepts loopback names and, from an allowed
  browser origin, Tailscale Serve `*.ts.net` names.
- `MUSICBRAINZ_EXPLORER_SITE_ROOT` — optional path to the static Explorer files.

## Build the macOS DMG

The **Build macOS Bridge** GitHub Actions workflow bundles the current Explorer
on an Apple Silicon runner. Every successful run uploads a DMG
artifact for inspection. Checkout and artifact upload are pinned to full
upstream commit SHAs. To publish a signed and notarized release, restore
these secrets in the existing `bridge-release` Actions environment before
dispatching the workflow:

- `APPLE_DEVELOPER_ID_P12_BASE64`: base64-encoded Developer ID Application `.p12`
- `APPLE_DEVELOPER_ID_P12_PASSWORD`: password for that `.p12`
- `APPLE_NOTARY_KEY`: App Store Connect API key `.p8` contents
- `APPLE_NOTARY_KEY_ID`: API key ID
- `APPLE_NOTARY_ISSUER`: issuer ID

Without all five secrets, the workflow creates an ad-hoc signed test artifact
and skips the public release. With them, it publishes the notarized DMG under
`bridge-v<bridge-version>-explorer-v<explorer-version>`.

The workflow and local macOS build take the Bridge version from `BRIDGE_VERSION`
in `upnp_bridge.py` and the Explorer version from `APP_VERSION` in
`assets/js/core/config.js`. The Bridge download links follow GitHub's
`releases/latest` URL. The workflow marks the notarized Bridge release as
**Latest**. Use **Set as latest release** when publishing a Bridge DMG manually.
Publish source-only Explorer releases with `gh release create --latest=false`
to keep the Bridge at that download URL.

The build requires macOS, Xcode command-line tools and Python 3.12.16. It
creates an isolated build environment and installs exact, hash-checked
packages from `macos/requirements.lock`. The build logs the bundled Python and
Expat versions for release review.

```sh
chmod +x macos/build_macos.sh macos/notarize_macos.sh
macos/build_macos.sh
```

Output is written to `dist/`. The current machine builds its native
architecture. Build arm64 and x86_64 artifacts on matching Python installations
or use a universal2 Python distribution for a universal app.

Build public DMGs from a clean checkout or a `git archive` of the release
commit. The build copies the working tree's `assets/` directory, which can
contain local Finder metadata. After verifying the published download,
`tools/upnp-bridge/.build/` and `tools/upnp-bridge/dist/` can be removed.
Keep private deployment notes outside the checkout.

For a public Developer ID build:

```sh
CODESIGN_IDENTITY="Developer ID Application: …" macos/build_macos.sh
macos/notarize_macos.sh dist/MusicBrainz-Explorer-Bridge-…dmg NOTARY_PROFILE
```

Store notarization credentials once with `xcrun notarytool store-credentials`;
never place them in the repository or build script.

## Docker / Linux: build from source

This is a source-build example, not a downloadable Bridge release. A custom
always-on Docker deployment on Linux, Raspberry Pi or Umbrel requires host
networking for SSDP. Export the pairing token and Navidrome URL settings above
before starting Compose:

```sh
docker compose up -d --build
```

The same bridge API is served on port `9181`.

Safari may block `http://localhost:9181` from the published Explorer HTTPS page
as mixed content. Opening the bundled local webapp from the Bridge app avoids
that conflict. To keep using the published HTTPS page, a Mac running Tailscale
can use `tailscale serve --bg 9181` for a private HTTPS Bridge URL.

### Custom Umbrel deployment with Tailscale Serve

The Explorer is an HTTPS page, so it cannot reliably call a plain HTTP service
at `umbrel.local`. Keep the bridge private and put Tailscale Serve in front of
its loopback endpoint on the Umbrel host:

```sh
tailscale serve --bg 9181
tailscale serve status
```

Enter the resulting `https://…ts.net` address as **Bridge URL** in the
Explorer's UPnP output settings. Tailscale is used only for browser-to-bridge
control. The bridge discovers and controls the renderer on the LAN, and the
renderer fetches audio directly from the Navidrome **Home network URL** such as
`http://umbrel.local:4533`.

Use [Tailscale grants or ACLs](https://tailscale.com/docs/features/access-control) to restrict the Serve endpoint to the devices or
users that control playback. Enter the Bridge pairing code in Explorer before
discovery. Keep Funnel off so the endpoint stays private.
