import type { PDFPageProxy } from 'pdfjs-dist';
import { dither, type DitherMode } from './dither.ts';

export interface ConvertOptions {
  split: number;
  orientation: 'portrait' | 'landscape';
  overlapPct: number;
  dither: DitherMode;
  bits: 1 | 2;
}

export const TARGETS = {
  portrait: { label: 'Portrait', width: 480, height: 800 },
  landscape: { label: 'Landscape', width: 800, height: 480 },
} as const;

export interface Panel {
  levels: Uint8Array;
  width: number;
  height: number;
}

export interface BandWindow {
  top: number;
  bottom: number;
}

const MAX_RENDER_PIXELS = 24_000_000;

/**
 * Vertical crop windows for each panel, in PDF points.
 * Every cut gets `overlapPct` of a band added on both sides, so text at the
 * boundary stays readable on both panels.
 */
export function bandWindows(pageHeight: number, bands: number, overlapPct: number): BandWindow[] {
  const bandHeight = pageHeight / bands;
  const overlap = bandHeight * (overlapPct / 100);

  return Array.from({ length: bands }, (_, i) => ({
    top: Math.max(0, i * bandHeight - overlap),
    bottom: Math.min(pageHeight, (i + 1) * bandHeight + overlap),
  }));
}

/**
 * Render one PDF page and cut it into `split` screen-sized panels.
 * Neighbouring panels share `overlapPct` of a band, so a line on a cut stays readable.
 */
export async function renderPanels(
  page: PDFPageProxy,
  options: ConvertOptions,
): Promise<Panel[]> {
  const base = page.getViewport({ scale: 1 });
  const { width: W, height: H } = TARGETS[options.orientation];
  const bands = Math.max(1, Math.floor(options.split));
  const windows = bandWindows(base.height, bands, options.overlapPct);
  const windowHeight = Math.max(...windows.map((w) => w.bottom - w.top));

  let scale = Math.min(W / base.width, H / windowHeight);
  const pixels = base.width * base.height * scale * scale;
  if (pixels > MAX_RENDER_PIXELS) {
    scale = Math.sqrt(MAX_RENDER_PIXELS / (base.width * base.height));
  }

  const viewport = page.getViewport({ scale });
  const sheet = document.createElement('canvas');
  sheet.width = Math.max(1, Math.round(viewport.width));
  sheet.height = Math.max(1, Math.round(viewport.height));
  const sheetCtx = sheet.getContext('2d', { willReadFrequently: true })!;
  sheetCtx.fillStyle = '#ffffff';
  sheetCtx.fillRect(0, 0, sheet.width, sheet.height);

  await page.render({ canvas: sheet, viewport }).promise;

  const panels: Panel[] = [];
  const cropWidth = sheet.width;

  for (let i = 0; i < bands; i++) {
    const top = Math.round(windows[i].top * scale);
    const bottom = Math.round(windows[i].bottom * scale);
    const cropHeight = Math.max(1, bottom - top);

    const panel = document.createElement('canvas');
    panel.width = W;
    panel.height = H;
    const ctx = panel.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    const fit = Math.min(1, W / cropWidth, H / cropHeight);
    const drawWidth = Math.round(cropWidth * fit);
    const drawHeight = Math.round(cropHeight * fit);
    ctx.drawImage(
      sheet,
      0, top, cropWidth, cropHeight,
      Math.floor((W - drawWidth) / 2), Math.floor((H - drawHeight) / 2),
      drawWidth, drawHeight,
    );

    const image = ctx.getImageData(0, 0, W, H);
    panels.push({
      levels: dither(image.data, W, H, options.dither, options.bits),
      width: W,
      height: H,
    });
  }

  sheet.width = 0;
  sheet.height = 0;
  return panels;
}

/**
 * Paint encoded levels back into a canvas so the preview shows exactly what the device gets.
 */
export function levelsToCanvas(panel: Panel, maxLevel = 1): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = panel.width;
  canvas.height = panel.height;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(panel.width, panel.height);
  const max = Math.max(1, maxLevel);

  for (let i = 0; i < panel.levels.length; i++) {
    const tone = 255 - Math.round((panel.levels[i] / max) * 255);
    const p = i * 4;
    image.data[p] = tone;
    image.data[p + 1] = tone;
    image.data[p + 2] = tone;
    image.data[p + 3] = 255;
  }

  ctx.putImageData(image, 0, 0);
  return canvas;
}
