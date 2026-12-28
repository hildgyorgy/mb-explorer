## 1. Install

Download the Apple Silicon DMG from **Assets** below. Open it, drag **MusicBrainz Explorer Bridge** to Applications, and launch it. Allow local network access if macOS asks.

## 2. Set up

- **Bundled Explorer.** Choose **Open MB Explorer locally** in the Bridge menu and use `http://127.0.0.1:9181` as the **Bridge URL**.
- **Hosted Explorer.** With the Bridge and Tailscale running on the same Mac, run this in Terminal:

  ```sh
  /Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg http://127.0.0.1:9181
  ```

  Open the hosted Explorer and paste the HTTPS address printed by Serve into **Bridge URL**. Restrict the Serve endpoint to the devices or users that control playback.

In either Explorer, connect **Navidrome** under **Settings → Source**. In the Bridge menu, open **Configure Navidrome URLs…** and enter the Navidrome base addresses from Explorer, including **Home network URL for UPnP** if configured. Choose **Copy Bridge Pairing Code**. In Explorer, go to **Settings → Output → UPnP renderer**, enter the Bridge URL for your setup, paste the pairing code, and choose **Discover UPnP renderers**.

## 3. Play

Open a release matched to your Navidrome library and start a playable track. Keep the Bridge running and the Mac awake. [Full Bridge setup guide and troubleshooting](https://hildgyorgy.github.io/mb-explorer/support.html#upnp-bridge).
