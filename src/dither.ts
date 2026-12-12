// Grayscale dithering for 1-bit (XTG) and 2-bit (XTH) e-ink pages.
// Output levels: 0 = paper white, max = black.

export type DitherMode = 'ambang' | 'bayer' | 'floyd' | 'atkinson' | 'sierra-lite' | 'burkes';

const BAYER_8 = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
];

type Kernel = Array<[number, number, number]>;

const KERNELS: Record<string, { k: Kernel; div: number }> = {
  floyd: { div: 16, k: [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]] },
  atkinson: { div: 8, k: [[1, 0, 1], [2, 0, 1], [-1, 1, 1], [0, 1, 1], [1, 1, 1], [0, 2, 1]] },
  'sierra-lite': { div: 4, k: [[1, 0, 2], [-1, 1, 1], [0, 1, 1]] },
  burkes: { div: 32, k: [[1, 0, 8], [2, 0, 4], [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2]] },
};

export function dither(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  mode: DitherMode,
  bits: 1 | 2,
): Uint8Array {
  const gray = toGray(rgba, width, height);
  const levels = bits === 1 ? 2 : 4;

  if (mode === 'ambang') return threshold(gray, levels);
  if (mode === 'bayer') return ordered(gray, width, height, levels);
  return diffuse(gray, width, height, levels, KERNELS[mode] ?? KERNELS.floyd);
}

function toGray(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
  }
  return gray;
}

function quantize(value: number, levels: number): number {
  const steps = levels - 1;
  return steps - Math.round((value / 255) * steps);
}

function threshold(gray: Float32Array, levels: number): Uint8Array {
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) {
    out[i] = levels === 2
      ? (gray[i] >= 128 ? 0 : 1)
      : (gray[i] >= 212 ? 0 : gray[i] >= 127 ? 1 : gray[i] >= 42 ? 2 : 3);
  }
  return out;
}

function ordered(gray: Float32Array, width: number, height: number, levels: number): Uint8Array {
  const out = new Uint8Array(gray.length);
  const step = 255 / (levels - 1);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const bias = (BAYER_8[(y & 7) * 8 + (x & 7)] / 64 - 0.5) * step;
      out[i] = clampLevel(quantize(gray[i] + bias, levels), levels);
    }
  }
  return out;
}

function diffuse(
  gray: Float32Array,
  width: number,
  height: number,
  levels: number,
  kernel: { k: Kernel; div: number },
): Uint8Array {
  const out = new Uint8Array(gray.length);
  const step = 255 / (levels - 1);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const old = gray[i];
      const level = clampLevel(quantize(old, levels), levels);
      out[i] = level;
      const error = old - (levels - 1 - level) * step;
      for (const [dx, dy, w] of kernel.k) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        gray[ny * width + nx] += (error * w) / kernel.div;
      }
    }
  }
  return out;
}

function clampLevel(level: number, levels: number): number {
  return level < 0 ? 0 : level > levels - 1 ? levels - 1 : level;
}
