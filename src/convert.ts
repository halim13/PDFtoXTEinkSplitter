import type { PDFPageProxy } from 'pdfjs-dist';
import { dither, type DitherMode } from './dither.ts';

export interface OverlayOptions {
  time: boolean;
  page: boolean;
  name: boolean;
  progress: boolean;
  timeFormat: '12' | '24';
}

export type Orientation = 'portrait' | 'landscape' | 'portrait-inverted' | 'landscape-inverted';

export interface ConvertOptions {
  split: number;
  orientation: Orientation;
  overlapPct: number;
  dither: DitherMode;
  bits: 1 | 2;
  deviceW: number;
  deviceH: number;
  overlay: OverlayOptions;
}

export function baseOrientation(o: Orientation): 'portrait' | 'landscape' {
  return o.startsWith('landscape') ? 'landscape' : 'portrait';
}

export function getTarget(options: Pick<ConvertOptions, 'orientation' | 'deviceW' | 'deviceH'>) {
  const w = Math.max(100, Math.floor(options.deviceW || 480));
  const h = Math.max(100, Math.floor(options.deviceH || 800));
  const portrait = w <= h ? { width: w, height: h } : { width: h, height: w };
  return baseOrientation(options.orientation) === 'landscape'
    ? { label: 'Landscape', width: portrait.height, height: portrait.width }
    : { label: 'Portrait', width: portrait.width, height: portrait.height };
}

export interface Panel {
  levels: Uint8Array;
  width: number;
  height: number;
}

export interface PanelMeta {
  name: string;
  page: number;
  totalPages: number;
  totalPanels: number;
  panelBase: number;
}

// Xteink buffer native 480x800; landscape content pre-rotated into it.
export function rotateCW(levels: Uint8Array, w: number, h: number): Panel {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out[x * h + (h - 1 - y)] = levels[y * w + x];
    }
  }
  return { levels: out, width: h, height: w };
}

export function rotateCCW(levels: Uint8Array, w: number, h: number): Panel {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out[(w - 1 - x) * h + y] = levels[y * w + x];
    }
  }
  return { levels: out, width: h, height: w };
}

export function rotate180(levels: Uint8Array, w: number, h: number): Panel {
  const out = new Uint8Array(levels.length);
  for (let i = 0, j = levels.length - 1; i < levels.length; i++, j--) out[i] = levels[j];
  return { levels: out, width: w, height: h };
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

function wrapLine(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width <= max) { line = test; continue; }
    if (line) lines.push(line);
    if (ctx.measureText(w).width <= max) { line = w; continue; }
    let rest = w;
    while (rest) {
      let cut = rest.length;
      while (cut > 1 && ctx.measureText(rest.slice(0, cut)).width > max) cut--;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    line = '';
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function drawOverlay(ctx: CanvasRenderingContext2D, W: number, H: number, options: ConvertOptions, meta: PanelMeta, panel: number): void {
  const o = options.overlay;
  if (!o.time && !o.page && !o.name && !o.progress) return;
  const left = [o.progress ? `${panel}/${meta.totalPanels}` : '', o.page ? `${meta.totalPages} pages` : ''].filter(Boolean).join(' · ');
  const right = o.time ? new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: o.timeFormat === '12' }) : '';

  const pad = 8;
  const padX = 14;
  const fontSize = 14;
  const lineH = fontSize + 4;
  ctx.font = `${fontSize}px sans-serif`;
  ctx.textBaseline = 'bottom';

  const sideMax = Math.max(ctx.measureText(left).width, ctx.measureText(right).width);
  const centerMax = Math.max(40, W - padX * 2 - (sideMax ? sideMax * 2 + 16 : 0));
  const centerLines = o.name ? wrapLine(ctx, meta.name, centerMax).slice(0, 2) : [];

  const lines = Math.max(1, centerLines.length);
  const boxH = lines * lineH + pad * 2 - 4;
  const y = H - boxH;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, y, W, boxH);
  ctx.fillStyle = '#000000';

  const bottom = H - pad;
  if (left) { ctx.textAlign = 'left'; ctx.fillText(left, padX, bottom); }
  if (right) { ctx.textAlign = 'right'; ctx.fillText(right, W - padX, bottom); }
  if (centerLines.length) {
    ctx.textAlign = 'center';
    const start = bottom - (centerLines.length - 1) * lineH;
    centerLines.forEach((line, i) => ctx.fillText(line, W / 2, start + i * lineH, W - padX * 2));
  }
}

/**
 * Render one PDF page and cut it into `split` screen-sized panels.
 * Neighbouring panels share `overlapPct` of a band, so a line on a cut stays readable.
 */
export async function renderPanels(
  page: PDFPageProxy,
  options: ConvertOptions,
  meta?: PanelMeta,
): Promise<Panel[]> {
  const base = page.getViewport({ scale: 1 });
  const { width: W, height: H } = getTarget(options);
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

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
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

    if (meta) drawOverlay(ctx, W, H, options, meta, meta.panelBase + i);

    const image = ctx.getImageData(0, 0, W, H);
    const levels = dither(image.data, W, H, options.dither, options.bits);
    // Device buffer native portrait; rotate landscape content into it.
    let panel: Panel = baseOrientation(options.orientation) === 'landscape' ? rotateCCW(levels, W, H) : { levels, width: W, height: H };
    if (options.orientation.endsWith('inverted')) panel = rotate180(panel.levels, panel.width, panel.height);
    panels.push(panel);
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
