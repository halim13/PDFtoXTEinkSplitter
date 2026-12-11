// Builds a small multi-page PDF used by the browser check. Dev only.
import { mkdirSync, writeFileSync } from 'node:fs';

const bodies = new Map();
let next = 1;
const take = () => next++;
const put = (n, body) => bodies.set(n, body);

const catalog = take();
const pagesObj = take();
const font = take();

const kids = [];

for (let p = 0; p < 3; p++) {
  let text = 'BT /F1 11 Tf 40 806 Td 13 TL\n';
  for (let i = 1; i <= 56; i++) {
    text += `(Halaman ${p + 1} baris ${String(i).padStart(2, '0')} contoh teks untuk uji potong) Tj T*\n`;
  }
  text += 'ET\n';
  text += '0.55 g 40 40 230 140 re f\n';
  text += '0 g BT /F1 18 Tf 40 190 Td (Kotak abu 55 persen) Tj ET\n';

  const stream = take();
  const page = take();
  put(stream, `<< /Length ${text.length} >>\nstream\n${text}endstream`);
  put(
    page,
    `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 842] ` +
      `/Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${stream} 0 R >>`,
  );
  kids.push(`${page} 0 R`);
}

put(catalog, `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
put(pagesObj, `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`);
put(font, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');

let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
const offsets = [];
for (let n = 1; n < next; n++) {
  offsets[n] = pdf.length;
  pdf += `${n} 0 obj\n${bodies.get(n)}\nendobj\n`;
}

const xrefAt = pdf.length;
let xref = `xref\n0 ${next}\n0000000000 65535 f \n`;
for (let n = 1; n < next; n++) {
  xref += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
}
pdf += `${xref}trailer << /Size ${next} /Root ${catalog} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;

mkdirSync('test', { recursive: true });
writeFileSync('test/sample.pdf', pdf, 'latin1');
console.log(`wrote test/sample.pdf (${pdf.length} bytes, ${kids.length} pages)`);
