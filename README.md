# PDF to XTC Splitter

Converts PDF to XTC or XTCH for Xteink devices (X4/X4 Pro, X3, or custom size), fully in the browser. No backend, no upload, no OCR.

Problem: X4 screen is 480×800 px. A full A4 page scaled down is hard to read. This tool splits each PDF page into screen-sized panels, with overlap at cut boundaries so cut lines stay readable.

## Features

- Split 1–4 panels per PDF page.
- Device presets: X4/X4 Pro (480×800), X3 (528×792), or custom size.
- Portrait/landscape + 180° flip.
- Overlap 0–25% per side.
- Dithering: Floyd-Steinberg, Atkinson, Sierra Lite, Burkes, Bayer 8×8, or threshold.
- Output: XTC 1-bit or XTCH 2-bit (4 gray levels).
- Optional panel overlay: time, file name, progress, page count.
- Live preview (click to open larger modal, navigate pages).
- Dark/light mode.

## Run

```sh
npm install
npm run dev
```

Build:

```sh
npm run build
npm run preview
```

Output goes to `dist/` and can be hosted as static files.

## Output format

- Container: `XTC\0` (1-bit) or `XTCH` (2-bit), 48-byte header, 16-byte index per page, then page data.
- 1-bit page: `XTG`, 22-byte header, row-packed pixels.
- 2-bit page: `XTH`, two 1-bit planes per column.
- No metadata block. Filename is used as device title.

Limit: max 65,535 panels per file. Password-protected PDFs must be unlocked first.

## Limits

- No OCR. Scanned PDFs stay images; dithering controls quality.
- No automatic margin cropping.
- Memory grows with page count; convert very large files in parts.

## Test

```sh
npm run check
```

```sh
node scripts/make-sample.mjs
npm run build
npm run preview -- --port 4173
node scripts/browser-check.mjs
node scripts/check-xtc.mjs test/out-1bit.xtc 9 800 480
node scripts/check-xtc.mjs test/out-2bit.xtch 9 800 480
```

`browser-check.mjs` memuat PDF contoh 3 halaman, mengubah pengaturan, mengunduh XTC dan XTCH, lalu memeriksa fokus keyboard, gulir pratinjau, dan luapan horizontal di layar 390 px.

## Struktur

| Berkas | Isi |
| --- | --- |
| `src/main.ts` | Alur unggah, pratinjau, konversi, unduhan |
| `src/convert.ts` | Render halaman, potong per panel, tumpang tindih, pratinjau |
| `src/dither.ts` | Konversi abu ke level 1-bit atau 2-bit |
| `src/xtc.ts` | Encoder XTG/XTH dan pembungkus XTC/XTCH |
| `src/pdf.ts` | Pemuat PDF.js dan worker |
| `scripts/` | Pembuat PDF contoh dan pemeriksa hasil |

## Kredit

- [xtcjs](https://github.com/varo6/xtcjs) oleh varo6, MIT. Acuan tata letak XTC, XTG, dan XTH.
- [PDF.js](https://mozilla.github.io/pdf.js/), Apache-2.0, untuk rasterisasi PDF di browser.
