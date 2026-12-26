# Content Security Policy

The app is served both by GitHub Pages and by the local Bridge. Both `index.html` and `support.html` enforce the same meta CSP, including `form-action 'none'`. The policy restricts scripts and styles to local files, blocks objects and frames, and allows HTTP(S) connections and media because Navidrome and Bridge hosts are user-configured. Cover and Wikipedia images require HTTPS image sources. The Bridge bundle copies `assets/`, so the support stylesheets and module remain available offline. The standalone Navidrome probe has a stricter policy and loads its script and stylesheet from the same origin. The Bridge adds `frame-ancestors 'none'` and `Referrer-Policy: no-referrer` response headers to static files.

## Inline code and styles

| Location | Current use | Required change |
| --- | --- | --- |
| `index.html` | External module script; no inline script or style | `script-src 'self'` applies. |
| `support.html` | Local `assets/support.css`, `assets/support-guide.css` and `assets/js/support.js` | The detailed guide remains bundled with the Bridge. |
| `tools/navidrome-probe.html` | Local `tools/navidrome-probe.js` and `tools/navidrome-probe.css` | Inline script and style are disallowed by its standalone CSP. |
| `assets/js/ui/lightbox.js` | Static rules in `assets/styles.css` | Dynamic visibility is still controlled through CSSOM. |
| Browser modules | CSSOM writes for layout, tracks, player, and lightbox | Verify these in target browsers when changing the policy. |

The search thumbnail's inline error handler has been moved to an event listener. Keep event handlers out of generated HTML.

Release and credit links created from MusicBrainz metadata use `mbEntityUrl` to validate entity types and full MBIDs. Renderers keep escaping text and quoted attributes, and display plain labels for credits without valid link targets.

The artist panel uses a validated Wikidata item reference to look up an English Wikipedia title. It builds the article link from that title and renders the summary as plain text.

## Network and media origins

| Directive | Required sources and reason |
| --- | --- |
| `connect-src` | `'self'`; MusicBrainz, Cover Art Archive, Wikidata, and English Wikipedia APIs; configured Navidrome and Bridge HTTP(S) endpoints. Since the latter have user-selected hosts, a static policy needs HTTP(S) scheme allowances unless connection configuration is redesigned. |
| `img-src` | `'self'`; Cover Art Archive images and search thumbnails. The release gallery and Versions normalize artwork URLs to HTTPS before rendering. Cover Art Archive can redirect to a separate image host; verify redirect hosts before narrowing the policy. |
| `media-src` | `blob:` for browser-selected files and HTTP(S) for Navidrome streams. |
| `script-src` / `style-src` | `'self'` after the support page and lightbox cleanup. No external runtime scripts or styles are required. |

The meta policy cannot supply report-only mode or `frame-ancestors`; those require HTTP headers. GitHub Pages does not expose a repository-level header configuration. Check the browser console for CSP violations in light and dark themes, at narrow widths, with no library, with Navidrome, and through the local and HTTPS Bridge paths when those configurations are available.

GitHub Pages projects served under different paths on `https://hildgyorgy.github.io` share browser storage at that origin. Storage key prefixes prevent naming collisions. A separate hostname would isolate Explorer's saved Navidrome profile, Bridge pairing codes and folder handles from other projects. A hostname change would also require reviewing the Navidrome CORS configuration and the Bridge's allowed browser origins.
