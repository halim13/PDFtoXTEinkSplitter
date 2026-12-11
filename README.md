# PDF ke XTC Splitter

Konverter PDF ke XTC atau XTCH untuk Xteink X4 dan X4 Pro, berjalan sepenuhnya di browser. Tidak ada backend, tidak ada unggahan, tidak ada OCR.

Masalah yang dipecahkan: layar X4 hanya 480 x 800 piksel. Satu halaman A4 yang diperkecil utuh jadi sulit dibaca. Alat ini memotong tiap halaman PDF menjadi beberapa panel selebar layar, dengan tumpang tindih di tiap batas supaya baris teks yang terpotong tetap terbaca di panel sebelah.

## Fitur

- Potong 1 sampai 4 panel per halaman PDF.
- Orientasi panel portrait (480 x 800) atau landscape (800 x 480).
- Tumpang tindih 0 sampai 25 persen dari tinggi potongan, ditambahkan di tiap sisi.
- Dithering: Floyd-Steinberg, Atkinson, Bayer 8 x 8, atau ambang tanpa dithering.
- Keluaran XTC 1-bit atau XTCH 2-bit (4 tingkat abu).
- Pratinjau halaman 1 yang memakai piksel hasil konversi, bukan gambar sumber.
- Progres per halaman saat konversi file besar.

## Menjalankan

```sh
npm install
npm run dev
```

Build statis:

```sh
npm run build
npm run preview
```

Hasil build ada di `dist/` dan bisa diunggah ke hosting statis apa pun. Semua aset (worker PDF, font standar, wasm) disalin ke `dist/`.

## Format keluaran

File mengikuti tata letak yang dipakai xtcjs dan sudah diuji dengan pembaca XTC:

- Container: magic `XTC\0` (1-bit) atau `XTCH` (2-bit), header 48 byte, indeks 16 byte per halaman, lalu data halaman.
- Halaman 1-bit: `XTG`, header 22 byte, baris piksel `ceil(width / 8)` byte, bit paling kiri di MSB, bit 1 berarti putih.
- Halaman 2-bit: `XTH`, dua plane 1-bit per kolom, kolom dibaca dari kanan ke kiri.
- Tanpa blok metadata, jadi file tidak membawa judul atau daftar isi. Nama file dipakai sebagai judul di perangkat.

Batas: satu file paling banyak 65.535 panel. PDF terkunci kata sandi harus dibuka dulu.

## Batas yang disengaja

- Tanpa OCR. PDF hasil scan tetap gambar, kualitas ditentukan dithering.
- Tanpa pemangkasan margin otomatis. Margin ikut terpotong supaya tata letak asli tidak berubah.
- Hanya halaman 1 yang dipratinjau, karena merender semua halaman dua kali akan memperlambat konversi.
- Memori naik seiring jumlah halaman. File ratusan halaman sebaiknya dikonversi per bagian.

## Uji

Uji unit format dan container:

```sh
npm run check
```

Uji browser memakai Edge dan server pratinjau:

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
