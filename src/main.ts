import './style.css';
import { openPdf, type OpenedPdf } from './pdf.ts';
import { renderPanels, levelsToCanvas, rotateCW, rotate180, baseOrientation, getTarget, type ConvertOptions, type Panel, type Orientation } from './convert.ts';
import { encodePage, buildXtc } from './xtc.ts';
import type { DitherMode } from './dither.ts';

const $ = <T extends HTMLElement>(selector: string): T =>
  document.querySelector(selector) as T;

const drop = $<HTMLElement>('#drop');
const fileInput = $<HTMLInputElement>('#file');
const fileNote = $<HTMLElement>('#file-note');
const outNameInput = $<HTMLInputElement>('#out-name');
const form = $<HTMLFormElement>('#opts');
const splitHint = $<HTMLElement>('#split-hint');
const keepPagesInput = $<HTMLInputElement>('#keep-pages');
const keepPagesInputModal = $<HTMLInputElement>('#keep-pages-modal');
const keepPageToggle = $<HTMLInputElement>('#keep-page-toggle');
const keepPageToggleModal = $<HTMLInputElement>('#keep-page-toggle-modal');
const thumbs = $<HTMLElement>('#thumbs');
const overlap = $<HTMLInputElement>('#overlap');
const overlapOut = $<HTMLOutputElement>('#overlap-out');
const overlapHint = $<HTMLElement>('#overlap-hint');
const ditherHint = $<HTMLElement>('#dither-hint');
const deviceSel = $<HTMLSelectElement>('#device');
const customSize = $<HTMLElement>('#custom-size');
const customW = $<HTMLInputElement>('#custom-w');
const customH = $<HTMLInputElement>('#custom-h');
const portraitSize = $<HTMLElement>('#portrait-size');
const landscapeSize = $<HTMLElement>('#landscape-size');
const convertBtn = $<HTMLButtonElement>('#convert');
const progress = $<HTMLElement>('#progress');
const bar = $<HTMLElement>('#bar');
const progressText = $<HTMLElement>('#progress-text');
const statusEl = $<HTMLElement>('#status');
const errorEl = $<HTMLElement>('#error');
const download = $<HTMLAnchorElement>('#download');
const screen = $<HTMLElement>('#screen');
const empty = $<HTMLElement>('#empty');
const panelsEl = $<HTMLElement>('#panels');
const cap = $<HTMLElement>('#cap');
const prevPageBtn = $<HTMLButtonElement>('#prev-page');
const nextPageBtn = $<HTMLButtonElement>('#next-page');
const pageJump = $<HTMLInputElement>('#page-jump');
const pageTotal = $<HTMLElement>('#page-total');
const lightbox = $<HTMLDialogElement>('#lightbox');
const lightboxBody = $<HTMLElement>('#lightbox-body');
const lightboxInfo = $<HTMLElement>('#lightbox-info');
const lbPrev = $<HTMLButtonElement>('#lb-prev');
const lbNext = $<HTMLButtonElement>('#lb-next');
const lbClose = $<HTMLButtonElement>('#lb-close');
const pageJumpModal = $<HTMLInputElement>('#page-jump-modal');
const pageTotalModal = $<HTMLElement>('#page-total-modal');
const infoDialog = $<HTMLDialogElement>('#info-dialog');
const infoOpen = $<HTMLButtonElement>('#info-open');
const infoClose = $<HTMLButtonElement>('#info-close');
const themeToggle = $<HTMLButtonElement>('#theme-toggle');
const menuToggle = $<HTMLButtonElement>('#menu-toggle');
const controls = $<HTMLElement>('#controls');
const drawerBackdrop = $<HTMLElement>('#drawer-backdrop');
const drawerClose = $<HTMLButtonElement>('#drawer-close');

function applyTheme(theme: 'light' | 'dark'): void {
  document.documentElement.dataset.theme = theme;
  const dark = theme === 'dark';
  themeToggle.innerHTML = dark
    ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2 12h2.5M19.5 12H22M4.2 19.8 6 18M18 6l1.8-1.8"/></svg>'
    : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M14.5 3a8.5 8.5 0 1 0 6.5 14A7 7 0 0 1 14.5 3Z"/></svg>';
  themeToggle.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  themeToggle.title = dark ? 'Light mode' : 'Dark mode';
}

function initTheme(): void {
  const saved = localStorage.getItem('theme');
  const theme = saved === 'dark' || saved === 'light'
    ? saved
    : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyTheme(theme);
}

const DITHER_HINTS: Record<DitherMode, string> = {
  floyd: 'Spreads gray error to nearby pixels. Good for mixed text and images.',
  atkinson: 'Spreads less error, higher contrast. Good for small text.',
  'sierra-lite': 'Lighter than Floyd, clean and fast.',
  burkes: 'Smooth for photos/grayscale, faster than Stucki.',
  bayer: 'Regular dot pattern, most stable on e-ink.',
  ambang: 'Hard threshold at one value. Sharpest, but photos may break up.',
};

let pdf: OpenedPdf | null = null;
let docName = 'dokumen';
let pageCount = 0;
let busy = false;
let previewJob = 0;
let loadJob = 0;
let downloadUrl: string | null = null;
let previewPage = 1;

function readDevice(): { deviceW: number; deviceH: number } {
  if (deviceSel.value === 'custom') {
    return { deviceW: Math.max(100, Number(customW.value) || 480), deviceH: Math.max(100, Number(customH.value) || 800) };
  }
  const [w, h] = deviceSel.value.split('x').map(Number);
  return { deviceW: w || 480, deviceH: h || 800 };
}

function parsePageSet(text: string, max: number): Set<number> {
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const s = part.trim();
    if (!s) continue;
    const m = s.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) continue;
    let a = Number(m[1]);
    let b = Number(m[2] ?? m[1]);
    if (a > b) [a, b] = [b, a];
    for (let i = Math.max(1, a); i <= Math.min(max, b); i++) out.add(i);
  }
  return out;
}

function optionsForPage(options: ConvertOptions, page: number, keep: Set<number>): ConvertOptions {
  return keep.has(page) ? { ...options, split: 1, orientation: 'portrait' } : options;
}

function panelCountFor(total: number, split: number, keep: Set<number>): number {
  let n = 0;
  for (let i = 1; i <= total; i++) n += keep.has(i) ? 1 : split;
  return n;
}

function panelBaseFor(page: number, split: number, keep: Set<number>): number {
  let n = 1;
  for (let i = 1; i < page; i++) n += keep.has(i) ? 1 : split;
  return n;
}

function readOptions(): ConvertOptions {
  const data = new FormData(form);
  const dev = readDevice();
  const base = String(data.get('orientation') ?? 'portrait') === 'landscape' ? 'landscape' : 'portrait';
  const inv = data.get('invert') === 'on';
  const o = (inv ? `${base}-inverted` : base) as Orientation;
  form.dataset.invert = inv ? 'true' : 'false';
  return {
    split: Math.min(4, Math.max(1, Number(data.get('split') ?? 1))),
    orientation: o,
    overlapPct: Number(overlap.value),
    dither: (data.get('dither') ?? 'floyd') as DitherMode,
    bits: Number(data.get('bits')) === 2 ? 2 : 1,
    deviceW: dev.deviceW,
    deviceH: dev.deviceH,
    overlay: {
      time: data.get('ov-time') === 'on',
      page: data.get('ov-page') === 'on',
      name: data.get('ov-name') === 'on',
      progress: data.get('ov-progress') === 'on',
      timeFormat: data.get('time-format') === '12' ? '12' : '24',
    },
  };
}

function updatePageNav(): void {
  const total = pageCount || 1;
  previewPage = Math.min(Math.max(1, previewPage), total);
  pageJump.value = String(pageCount ? previewPage : 1);
  pageJump.max = String(total);
  pageJump.disabled = !pdf || busy;
  pageTotal.textContent = String(pageCount || '-');
  prevPageBtn.disabled = !pdf || busy || previewPage <= 1;
  nextPageBtn.disabled = !pdf || busy || previewPage >= pageCount;
  if (lightbox.open) syncLightboxNav();
  syncKeepToggle();
}

function compressRanges(pages: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; ) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(i === j ? String(pages[i]) : `${pages[i]}-${pages[j]}`);
    i = j + 1;
  }
  return out.join(', ');
}

function readKeep(): Set<number> {
  return parsePageSet(keepPagesInput.value, pageCount || 99999);
}

function outputName(): string {
  return outNameInput.value.trim() || docName;
}

function syncKeepToggle(): void {
  const kept = pageCount > 0 && readKeep().has(previewPage);
  keepPageToggle.checked = kept;
  keepPageToggle.disabled = !pdf || busy;
  keepPageToggleModal.checked = kept;
  keepPageToggleModal.disabled = !pdf || busy;
}

function updateLabels(): void {
  const options = readOptions();
  const keep = readKeep();
  const single = options.split === 1;
  customSize.hidden = deviceSel.value !== 'custom';
  const p = getTarget({ orientation: 'portrait', deviceW: options.deviceW, deviceH: options.deviceH });
  const l = getTarget({ orientation: 'landscape', deviceW: options.deviceW, deviceH: options.deviceH });
  portraitSize.textContent = `${p.width} x ${p.height}`;
  landscapeSize.textContent = `${l.width} x ${l.height}`;

  overlapOut.textContent = `${options.overlapPct}%`;
  overlap.disabled = single;
  overlapHint.textContent = single
    ? 'Not used when there is 1 panel per page.'
    : 'Extra height on each side of a split. Set 0 if not needed.';
  ditherHint.textContent = DITHER_HINTS[options.dither];

  const totalPanels = pageCount ? panelCountFor(pageCount, options.split, keep) : 0;
  splitHint.textContent = pageCount
    ? `${pageCount} pages → ${totalPanels} panels.` + (options.split > 1 ? ' Each slice is read top to bottom.' : '')
    : 'One page stays one panel.';

  convertBtn.textContent = `Convert to ${options.bits === 2 ? 'XTCH' : 'XTC'}`;
  convertBtn.disabled = pageCount === 0 || busy;
  updatePageNav();
}

function clearResult(): void {
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = null;
  download.hidden = true;
  download.removeAttribute('href');
}

function showError(text: string): void {
  errorEl.textContent = text;
  errorEl.hidden = false;
}

function clearError(): void {
  errorEl.hidden = true;
  errorEl.textContent = '';
}

function showScreenMessage(text: string): void {
  empty.textContent = text;
  empty.hidden = false;
  panelsEl.hidden = true;
}

function setProgress(percent: number, label: string): void {
  bar.style.setProperty('--p', `${percent}%`);
  bar.setAttribute('aria-valuenow', String(Math.round(percent)));
  bar.setAttribute('aria-valuetext', label);
  progressText.textContent = label;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function messageFor(error: unknown): string {
  const err = error as { name?: string; message?: string };
  if (err?.name === 'PasswordException') {
    return 'This PDF is password-protected. Unlock it first, then reload the file.';
  }
  if (err?.name === 'InvalidPDFException') {
    return 'This file could not be read as a PDF. Try another file.';
  }
  return err?.message ? `Failed to process PDF: ${err.message}` : 'Failed to process PDF.';
}

function nextTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function debounce(fn: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };
}

function renderFigures(options: ConvertOptions, panels: Panel[], clickable: boolean): HTMLElement[] {
  return panels.map((panel, index) => {
    const figure = document.createElement('figure');
    figure.className = 'panel';
    let p = panel;
    if (options.orientation.endsWith('inverted')) p = rotate180(p.levels, p.width, p.height);
    const preview = baseOrientation(options.orientation) === 'landscape' ? rotateCW(p.levels, p.width, p.height) : p;
    const canvas = levelsToCanvas(preview, options.bits === 2 ? 3 : 1);
    canvas.setAttribute('aria-hidden', 'true');
    if (clickable) canvas.addEventListener('click', () => openLightbox(options, panels));
    const caption = document.createElement('figcaption');
    caption.textContent = `Panel ${index + 1}`;
    figure.append(canvas, caption);
    return figure;
  });
}

let thumbObserver: IntersectionObserver | null = null;

async function renderThumb(btn: HTMLButtonElement, pageNum: number): Promise<void> {
  if (!pdf) return;
  try {
    const page = await pdf.doc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 0.2 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, viewport }).promise;
    page.cleanup();
    btn.querySelector('.thumb-empty')?.replaceWith(canvas);
  } catch {
    // ignore
  }
}

function buildThumbs(): void {
  thumbs.replaceChildren();
  thumbObserver?.disconnect();
  thumbObserver = null;
  if (!pdf) return;
  const obs = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const btn = e.target as HTMLButtonElement;
      const n = Number(btn.dataset.page);
      if (btn.dataset.done !== '1') { btn.dataset.done = '1'; void renderThumb(btn, n); }
    }
  }, { root: thumbs, rootMargin: '200px' });
  thumbObserver = obs;
  const keep = readKeep();
  for (let i = 1; i <= pageCount; i++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'thumb';
    btn.dataset.page = String(i);
    btn.setAttribute('aria-current', i === previewPage ? 'true' : 'false');
    const ph = document.createElement('div');
    ph.className = 'thumb-empty';
    const mark = document.createElement('b');
    mark.className = 'thumb-mark';
    mark.textContent = 'FULL';
    mark.hidden = !keep.has(i);
    const label = document.createElement('span');
    label.textContent = String(i);
    btn.append(ph, mark, label);
    btn.addEventListener('click', () => { if (busy) return; previewPage = i; void refreshPreview(); });
    thumbs.append(btn);
    obs.observe(btn);
  }
}

function syncThumbMarks(): void {
  const keep = readKeep();
  thumbs.querySelectorAll<HTMLElement>('.thumb').forEach((el) => {
    const mark = el.querySelector<HTMLElement>('.thumb-mark');
    if (mark) mark.hidden = !keep.has(Number(el.dataset.page));
  });
}

function syncThumbs(): void {
  thumbs.querySelectorAll<HTMLElement>('.thumb').forEach((el) => {
    el.setAttribute('aria-current', el.dataset.page === String(previewPage) ? 'true' : 'false');
  });
  thumbs.querySelector<HTMLElement>(`.thumb[data-page="${previewPage}"]`)?.scrollIntoView({ block: 'nearest' });
}

function syncLightboxNav(): void {
  pageJumpModal.value = String(pageCount ? previewPage : 1);
  pageJumpModal.max = String(pageCount || 1);
  pageJumpModal.disabled = !pdf || busy;
  pageTotalModal.textContent = String(pageCount || '-');
  lbPrev.disabled = !pdf || busy || previewPage <= 1;
  lbNext.disabled = !pdf || busy || previewPage >= pageCount;
  lightboxInfo.textContent = pageCount ? `Page ${previewPage} of ${pageCount}` : '';
  syncThumbs();
  syncThumbMarks();
}

function openLightbox(options: ConvertOptions, panels: Panel[]): void {
  lightboxBody.dataset.orient = baseOrientation(options.orientation);
  lightboxBody.replaceChildren(...renderFigures(options, panels, false));
  if (thumbs.childElementCount !== pageCount) buildThumbs();
  syncLightboxNav();
  if (!lightbox.open) lightbox.showModal();
}

function drawPanels(options: ConvertOptions, panels: Panel[]): void {
  panelsEl.replaceChildren(...renderFigures(options, panels, true));
  empty.hidden = true;
  panelsEl.hidden = false;
  panelsEl.scrollLeft = 0;

  const target = getTarget(options);
  cap.textContent =
    `Page ${previewPage} of ${pageCount}. ${panels.length} panel(s) per page, ` +
    `${target.width} x ${target.height} piksel.`;

  if (lightbox.open) {
    lightboxBody.dataset.orient = baseOrientation(options.orientation);
    lightboxBody.replaceChildren(...renderFigures(options, panels, false));
    lightboxBody.scrollLeft = 0;
    syncLightboxNav();
  }
}

async function refreshPreview(): Promise<void> {
  if (!pdf || busy) return;
  const job = ++previewJob;
  const doc = pdf.doc;
  const options = readOptions();
  const keep = readKeep();
  const pageOptions = optionsForPage(options, previewPage, keep);
  screen.dataset.orient = baseOrientation(pageOptions.orientation);
  updatePageNav();
  showScreenMessage('Preparing preview...');

  try {
    const page = await doc.getPage(previewPage);
    const totalPanels = panelCountFor(doc.numPages, options.split, keep);
    const panels = await renderPanels(page, pageOptions, { name: outputName(), page: previewPage, totalPages: doc.numPages, totalPanels, panelBase: panelBaseFor(previewPage, options.split, keep) });
    if (job !== previewJob) return;
    drawPanels(pageOptions, panels);
  } catch (error) {
    if (job !== previewJob) return;
    showScreenMessage('Preview failed.');
    showError(messageFor(error));
  }
}

const schedulePreview = debounce(() => {
  clearResult();
  void refreshPreview();
}, 140);

async function loadFile(file: File): Promise<void> {
  const job = ++loadJob;
  previewJob++;
  clearError();

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (job !== loadJob) return;

  const signature = String.fromCharCode(...bytes.subarray(0, 4));
  if (signature !== '%PDF') {
    showError('This file does not start with %PDF and cannot be read.');
    return;
  }

  clearResult();
  progress.hidden = true;
  statusEl.textContent = '';

  const previous = pdf;
  pdf = null;
  await previous?.destroy();

  statusEl.textContent = 'Reading PDF...';

  try {
    const opened = await openPdf(bytes);
    if (job !== loadJob) {
      await opened.destroy();
      return;
    }
    pdf = opened;
    pageCount = pdf.doc.numPages;
    docName = file.name.replace(/\.pdf$/i, '');
    outNameInput.value = docName;
    keepPagesInput.value = '';
    keepPagesInputModal.value = '';
    previewPage = 1;
    thumbs.replaceChildren();
    fileNote.textContent = `${file.name} · ${pageCount} pages · ${formatBytes(file.size)}`;
    fileNote.hidden = false;
    statusEl.textContent = 'PDF ready.';
    updateLabels();
    await refreshPreview();
  } catch (error) {
    if (job !== loadJob) return;
    pdf = null;
    pageCount = 0;
    previewPage = 1;
    thumbs.replaceChildren();
    fileNote.hidden = true;
    statusEl.textContent = '';
    updateLabels();
    showScreenMessage('No panels yet. Pick a PDF first.');
    cap.textContent = 'Panel size follows the selected orientation.';
    showError(messageFor(error));
  }
}

async function convert(): Promise<void> {
  if (!pdf || busy) return;
  const doc = pdf.doc;
  const options = readOptions();
  const keep = readKeep();
  const total = doc.numPages;
  const panelCount = panelCountFor(total, options.split, keep);

  if (panelCount > 0xffff) {
    showError(
      `Result is ${panelCount} panels, over the 65,535 panel limit per file. ` +
        'Reduce page count or split count.',
    );
    return;
  }

  busy = true;
  form.inert = true;
  fileInput.disabled = true;
  drop.dataset.busy = 'true';
  convertBtn.disabled = true;
  updatePageNav();
  clearError();
  clearResult();
  progress.hidden = false;
  setProgress(0, `0 of ${total} pages`);
  statusEl.textContent = 'Converting pages...';

  const pages: ArrayBuffer[] = [];

  try {
    let panelBase = 1;
    for (let index = 1; index <= total; index++) {
      const page = await doc.getPage(index);
      const pageOptions = optionsForPage(options, index, keep);
      const panels = await renderPanels(page, pageOptions, { name: outputName(), page: index, totalPages: total, totalPanels: panelCount, panelBase });
      page.cleanup();
      for (const panel of panels) {
        pages.push(encodePage(panel.levels, panel.width, panel.height, options.bits));
      }
      panelBase += panels.length;
      setProgress((index / total) * 100, `Page ${index} of ${total}, ${panelBase - 1} panels`);
      await nextTick();
    }

    const file = buildXtc(pages, options.bits);
    const blob = new Blob([file], { type: 'application/octet-stream' });
    downloadUrl = URL.createObjectURL(blob);
    const filename = `${outputName()}.${options.bits === 2 ? 'xtch' : 'xtc'}`;

    download.href = downloadUrl;
    download.download = filename;
    download.textContent = 'Download';
    download.hidden = false;
    download.scrollIntoView?.({ block: 'nearest' });

    setProgress(100, `${pages.length} panels ready`);
    statusEl.textContent = 'Done. File ready to download.';
  } catch (error) {
    showError(`Conversion stopped. ${messageFor(error)}`);
    statusEl.textContent = 'Conversion stopped.';
  } finally {
    busy = false;
    form.inert = false;
    fileInput.disabled = false;
    delete drop.dataset.busy;
    convertBtn.disabled = !pdf;
    updatePageNav();
  }
}

const onFormChange = () => {
  if (busy) return;
  updateLabels();
  const o = readOptions();
  const keep = readKeep();
  screen.dataset.orient = baseOrientation(optionsForPage(o, previewPage, keep).orientation);
  if (pdf) schedulePreview();
  else clearResult();
};
form.addEventListener('input', onFormChange);
form.addEventListener('change', onFormChange);

function syncKeepInputs(source: HTMLInputElement): void {
  const other = source === keepPagesInput ? keepPagesInputModal : keepPagesInput;
  if (other.value !== source.value) other.value = source.value;
}

function toggleKeepCurrent(kept: boolean): void {
  if (!pdf || busy) return;
  const keep = readKeep();
  if (kept) keep.add(previewPage); else keep.delete(previewPage);
  const val = compressRanges([...keep].sort((a, b) => a - b));
  keepPagesInput.value = val;
  keepPagesInputModal.value = val;
  updateLabels();
  syncThumbMarks();
  void refreshPreview();
}
keepPageToggle.addEventListener('change', () => toggleKeepCurrent(keepPageToggle.checked));
keepPageToggleModal.addEventListener('change', () => toggleKeepCurrent(keepPageToggleModal.checked));
const onKeepInput = (source: HTMLInputElement) => {
  syncKeepInputs(source);
  if (busy) return;
  updateLabels();
  syncThumbMarks();
  if (pdf) schedulePreview();
  else clearResult();
};
keepPagesInput.addEventListener('input', () => onKeepInput(keepPagesInput));
keepPagesInputModal.addEventListener('input', () => onKeepInput(keepPagesInputModal));

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (file && !busy) void loadFile(file);
});

const onDrop = (event: DragEvent): void => {
  event.preventDefault();
  const file = event.dataTransfer?.files?.[0];
  if (file && !busy) void loadFile(file);
};

drop.addEventListener('dragover', (event) => event.preventDefault());
drop.addEventListener('drop', onDrop);
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => event.preventDefault());

function jumpToPage(value: number): void {
  if (!pdf || busy) return;
  const p = Math.min(pageCount, Math.max(1, Math.floor(value)));
  if (!Number.isFinite(p)) return;
  if (p === previewPage) { pageJump.value = String(p); pageJumpModal.value = String(p); return; }
  previewPage = p;
  void refreshPreview();
}
pageJump.addEventListener('change', () => jumpToPage(Number(pageJump.value)));
pageJumpModal.addEventListener('change', () => jumpToPage(Number(pageJumpModal.value)));

prevPageBtn.addEventListener('click', () => {
  if (!pdf || busy || previewPage <= 1) return;
  previewPage--;
  void refreshPreview();
});
nextPageBtn.addEventListener('click', () => {
  if (!pdf || busy || previewPage >= pageCount) return;
  previewPage++;
  void refreshPreview();
});
lbPrev.addEventListener('click', () => { if (!pdf || busy || previewPage <= 1) return; previewPage--; void refreshPreview(); });
lbNext.addEventListener('click', () => { if (!pdf || busy || previewPage >= pageCount) return; previewPage++; void refreshPreview(); });
lbClose.addEventListener('click', () => lightbox.close());
lightbox.addEventListener('click', (e) => { if (e.target === lightbox) lightbox.close(); });
infoOpen.addEventListener('click', () => infoDialog.showModal());
infoClose.addEventListener('click', () => infoDialog.close());
infoDialog.addEventListener('click', (e) => { if (e.target === infoDialog) infoDialog.close(); });

themeToggle.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('theme', next);
  applyTheme(next);
});

convertBtn.addEventListener('click', () => void convert());

function openDrawer(open: boolean): void {
  const mobile = window.matchMedia('(max-width: 900px)').matches;
  const show = mobile && open;
  controls.dataset.open = show ? 'true' : 'false';
  menuToggle.setAttribute('aria-expanded', show ? 'true' : 'false');
  drawerBackdrop.hidden = !show;
}

menuToggle.addEventListener('click', () => openDrawer(controls.dataset.open !== 'true'));
drawerClose.addEventListener('click', () => openDrawer(false));
drawerBackdrop.addEventListener('click', () => openDrawer(false));
window.matchMedia('(max-width: 900px)').addEventListener('change', () => openDrawer(false));

initTheme();
updateLabels();
screen.dataset.orient = baseOrientation(readOptions().orientation);
openDrawer(false);
