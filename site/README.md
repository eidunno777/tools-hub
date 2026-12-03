# Tools Hub documentation page

Static page, no build step. Files: `index.html`, `styles.css`, `app.js`, `assets/`.

## Preview

```
python -m http.server 8123 --directory site
```

## Deploy

- **GitHub Pages (automatic):** `.github/workflows/pages.yml` publishes `site/` on every push to `main` that touches it. Live at `https://eidunno777.github.io/tools-hub/`.
- **ewl-motion.tv:** upload the contents of `site/` over SFTP to `ewl-motion.tv/tools-hub/`.

## Notes

- Fonts: Inter from Google Fonts, with system fallbacks.
- Download buttons read the latest GitHub Release (`eidunno777/tools-hub`) and fall back to `/releases/latest` if the API is unavailable.
- To ship a new installer, bump `version` in `package.json`, commit, then `git tag vX.Y.Z && git push origin vX.Y.Z`. `.github/workflows/release.yml` builds Windows and macOS and publishes the release.
