# Browser regressions

Run the three checks against an installed Chromium, Chrome, or Edge browser.
Pass the path to the browser executable.

```sh
python3 tools/browser/check.py "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
```

The runner serves the fixture on loopback and uses a temporary browser profile
for each case. The fixture supplies the Bridge and MusicBrainz responses.
It checks local playback while renderer restoration is pending, the
Now Playing clock when seeking and returning to browsing, the artist panel's
retry actions, and a Play button inserted after the track list has loaded.

The GitHub Actions **Tests** workflow runs these three checks together in the
**Browser regressions (Linux Chrome)** job on pushes and pull requests. The
job uses Chrome from the Ubuntu runner image.
