# Hold measurement

Measures climbing holds (length, width, Mistigrip template size) from one photo of a wall with a 20 cm hole grid. Everything runs in the browser; no image leaves the device.

- `src/core.js` — vision: grid, homography, planes, segmentation, splitting, measurement, template sizing
- `src/app.js` — page logic: view, edit mode, list, exports
- `src/page.html` — markup and styles; the build inlines the two scripts
- `assets/wall.jpg` — sample photo loaded at start

Build locally with `node scripts/build.mjs`, then serve `dist/` (for example `python3 -m http.server -d dist`).
Every push to `main` deploys to GitHub Pages through `.github/workflows/pages.yml`.
