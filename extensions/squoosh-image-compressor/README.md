# Squoosh Image Compressor for Raycast

Compress selected images locally in Raycast on Windows.

This extension is based on the open-source [GoogleChromeLabs/squoosh](https://github.com/GoogleChromeLabs/squoosh) project and keeps compression on your machine.

## What it does

- compresses selected images from Explorer or the Desktop
- runs locally with no remote API
- saves output beside the original as `filename--squooshed.ext`

## Supported formats

- PNG
- JPG / JPEG
- WebP
- AVIF

## Development

```bash
npm install
npm run build
```

Import the extension folder into Raycast after building.

## Notes

- This extension is not affiliated with Google or Chrome Labs.
- See `NOTICE` and `licenses/` for vendored runtime attribution.
