# tech-tools

The **Tech tools** section of SoloSyncTech, served by GitHub Pages from the root of `main`.

- Address: **https://tech.solosync.live** (custom domain; DNS has four `A` records for `tech` pointing at GitHub Pages)
- `solosync.live/tech-tools/...` links redirect here (nginx in `chithraguptha/solosync-home`)

Each tool lives in its own folder. Use relative links so pages work at both addresses.

| Tool | Folder | Source |
|---|---|---|
| Posture Coach (web) | `posture-coach/` | [chithraguptha/posture-coach](https://github.com/chithraguptha/posture-coach) `web/index.html` |
| Image Studio | `image-studio/` | here. libvips via [wasm-vips](https://github.com/kleisauke/wasm-vips) in `image-studio/lib/` (MIT), run in a worker; `coi-serviceworker.js` adds the cross-origin isolation headers GitHub Pages can't send. Keep `lib/` inside the tool folder: workers outside the service worker's folder aren't isolated. |
| Unwind | external: https://unwind.click | its own repo and domain |

Icon: `assets/icon.svg` (three sliders, one in mint). PNGs in `assets/` are rendered from it: `favicon-32.png`, `apple-touch-icon.png` (180), `icon-512.png` (also the share image).

## Search engines

`sitemap.xml` lists every page and `robots.txt` points to it. When you add a tool, add its URL to `sitemap.xml` and bump `lastmod`.
