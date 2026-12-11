// Reads an XTC/XTCH file and prints a structural summary. Dev only.
import { readFileSync } from 'node:fs';

const [path, expectedPages, expectedWidth, expectedHeight] = process.argv.slice(2);
const file = readFileSync(path);
const view = new DataView(file.buffer, file.byteOffset, file.byteLength);

const variant = String.fromCharCode(file[3]);
const version = view.getUint16(4, true);
const pages = view.getUint16(6, true);
const indexAt = Number(view.getBigUint64(24, true));
const dataAt = Number(view.getBigUint64(32, true));

const problems = [];
const expect = (label, actual, wanted) => {
  if (String(actual) !== String(wanted)) problems.push(`${label}: ${actual}, expected ${wanted}`);
};

expect('magic', String.fromCharCode(...file.subarray(0, 3)), 'XTC');
expect('variant', variant, path.endsWith('.xtch') ? 'H' : '\u0000');
expect('version', version, 1);
expect('page count', pages, expectedPages);
expect('index offset', indexAt, 48);
expect('data offset', dataAt, 48 + pages * 16);

let offset = dataAt;
for (let i = 0; i < pages; i++) {
  const entry = indexAt + i * 16;
  const pageAt = Number(view.getBigUint64(entry, true));
  const size = view.getUint32(entry + 8, true);
  const width = view.getUint16(entry + 12, true);
  const height = view.getUint16(entry + 14, true);

  const expectedSize = 22 + (variant === 'H'
    ? 2 * Math.ceil(height / 8) * width
    : Math.ceil(width / 8) * height);

  expect(`page ${i + 1} offset`, pageAt, offset);
  expect(`page ${i + 1} magic`, String.fromCharCode(...file.subarray(pageAt, pageAt + 3)), variant === 'H' ? 'XTH' : 'XTG');
  expect(`page ${i + 1} width`, width, expectedWidth);
  expect(`page ${i + 1} height`, height, expectedHeight);
  expect(`page ${i + 1} size`, size, expectedSize);
  offset += size;
}
expect('total size', offset, file.byteLength);

console.log(`${path}: XTC${variant}, version ${version}, ${pages} pages, ${expectedWidth}x${expectedHeight}, ${file.length} bytes`);
if (problems.length) {
  console.error('FAIL\n' + problems.join('\n'));
  process.exit(1);
}
console.log('structure OK');
