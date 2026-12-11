// XTC container with XTG (1-bit) or XTH (2-bit) pages, as read by Xteink devices.
// Layout mirrors the writer in varo6/xtcjs (MIT), which was validated against a real device.

export type Bits = 1 | 2;

const PAGE_HEADER_SIZE = 22;
const XTC_HEADER_SIZE = 48;
const INDEX_ENTRY_SIZE = 16;

/**
 * Encode one screen of ink levels (0 = paper white, max = black) as an XTG or XTH page.
 */
export function encodePage(
  levels: Uint8Array,
  width: number,
  height: number,
  bits: Bits,
): ArrayBuffer {
  const pixelData = bits === 1
    ? packOneBit(levels, width, height)
    : packTwoBit(levels, width, height);

  const buffer = new ArrayBuffer(PAGE_HEADER_SIZE + pixelData.length);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  bytes[0] = 0x58; // X
  bytes[1] = 0x54; // T
  bytes[2] = bits === 1 ? 0x47 : 0x48; // G or H
  bytes[3] = 0x00;
  view.setUint16(4, width, true);
  view.setUint16(6, height, true);
  view.setUint32(10, pixelData.length, true);
  bytes.set(pixelData.subarray(0, 8), 14); // digest seed, unused by readers

  bytes.set(pixelData, PAGE_HEADER_SIZE);
  return buffer;
}

function packOneBit(levels: Uint8Array, width: number, height: number): Uint8Array {
  const rowBytes = (width + 7) >> 3;
  const out = new Uint8Array(rowBytes * height);

  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    const src = y * width;
    for (let x = 0; x < width; x++) {
      if (levels[src + x] === 0) {
        out[row + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return out;
}

function packTwoBit(levels: Uint8Array, width: number, height: number): Uint8Array {
  const colBytes = (height + 7) >> 3;
  const planeSize = colBytes * width;
  const plane0 = new Uint8Array(planeSize);
  const plane1 = new Uint8Array(planeSize);

  for (let x = 0; x < width; x++) {
    // Hardware reads columns right to left.
    const column = (width - 1 - x) * colBytes;
    for (let y = 0; y < height; y++) {
      const level = levels[y * width + x];
      const at = column + (y >> 3);
      const bit = 0x80 >> (y & 7);
      if (level & 1) plane0[at] |= bit;
      if (level & 2) plane1[at] |= bit;
    }
  }

  const out = new Uint8Array(planeSize * 2);
  out.set(plane0);
  out.set(plane1, planeSize);
  return out;
}

/**
 * Wrap encoded pages into a single XTC (1-bit) or XTCH (2-bit) file.
 */
export function buildXtc(pages: ArrayBuffer[], bits: Bits): ArrayBuffer {
  if (pages.length === 0) throw new Error('no pages');
  if (pages.length > 0xffff) throw new Error('too many pages for XTC');

  const indexOffset = XTC_HEADER_SIZE;
  const dataOffset = indexOffset + pages.length * INDEX_ENTRY_SIZE;

  let total = dataOffset;
  for (const page of pages) total += page.byteLength;

  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  bytes[0] = 0x58; // X
  bytes[1] = 0x54; // T
  bytes[2] = 0x43; // C
  bytes[3] = bits === 1 ? 0x00 : 0x48; // H for the 2-bit variant
  view.setUint16(4, 1, true); // version
  view.setUint16(6, pages.length, true);

  // 8..15 flags, 40..47 reserved: zero means no embedded metadata block.
  setUint64(view, 16, 0n); // metadata offset
  setUint64(view, 24, BigInt(indexOffset));
  setUint64(view, 32, BigInt(dataOffset));

  let offset = dataOffset;
  pages.forEach((page, i) => {
    const entry = indexOffset + i * INDEX_ENTRY_SIZE;
    const header = new DataView(page);
    setUint64(view, entry, BigInt(offset));
    view.setUint32(entry + 8, page.byteLength, true);
    view.setUint16(entry + 12, header.getUint16(4, true), true);
    view.setUint16(entry + 14, header.getUint16(6, true), true);
    bytes.set(new Uint8Array(page), offset);
    offset += page.byteLength;
  });

  return buffer;
}

function setUint64(view: DataView, offset: number, value: bigint): void {
  view.setUint32(offset, Number(value & 0xffffffffn), true);
  view.setUint32(offset + 4, Number(value >> 32n), true);
}
