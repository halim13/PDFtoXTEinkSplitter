import './style.css';
import { openPdf, type OpenedPdf } from './pdf.ts';
import { renderPanels, levelsToCanvas, rotateCW, rotateCCW, rotate180, baseOrientation, getTarget, type ConvertOptions, type Panel, type Orientation } from './convert.ts';
import { encodePage, buildXtc } from './xtc.ts';
import type { DitherMode } from './dither.ts';

const $ = <T extends HTMLElement>(selector: string): T =>
  document.querySelector(selector) as T;

const drop = $<HTMLElement>('#drop');
const fileInput = $<HTMLInputElement>('#file');
const fileNote = $<HTMLElement>('#file-note');
const form = $<HTMLFormElement>('#opts');
const splitHint = $<HTMLElement>('#split-hint');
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
const pageIndicator = $<HTMLElement>('#page-indicator');
const lightbox = $<HTMLDialogElement>('#lightbox');
const lightboxBody = $<HTMLElement>('#lightbox-body');
const lightboxInfo = $<HTMLElement>('#lightbox-info');
const lbPrev = $<HTMLButtonElement>('#lb-prev');
const lbNext = $<HTMLButtonElement>('#lb-next');
const lbPage = $<HTMLElement>('#lb-page');
const lbClose = $<HTMLButtonElement>('#lb-close');
const infoDialog = $<HTMLDialogElement>('#info-dialog');
const infoOpen = $<HTMLButtonElement>('#info-open');
const infoClose = $<HTMLButtonElement>('#info-close');

const DITHER_HINTS: Record<DitherMode, string> = {
  floyd: 'Menebar selisih abu ke piksel sekitar. Cocok untuk teks dan gambar bercampur.',
  atkinson: 'Error disebar lebih sedikit, hasil lebih kontras. Bagus untuk teks kecil.',
  'sierra-lite': 'Lebih ringan dari Floyd, hasil bersih dan cepat.',
  burkes: 'Mirip Stucki tapi lebih cepat, halus untuk foto/abu-abu.',
  bayer: 'Pola titik teratur, hasil paling stabil di layar e-ink.',
  ambang: 'Abu dipotong di satu nilai. Paling tajam, tapi foto bisa pecah.',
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
    },
  };
}

function updatePageNav(): void {
  const total = pageCount || 1;
  previewPage = Math.min(Math.max(1, previewPage), total);
  pageIndicator.textContent = `${pageCount ? previewPage : '-'} / ${pageCount || '-'}`;
  prevPageBtn.disabled = !pdf || busy || previewPage <= 1;
  nextPageBtn.disabled = !pdf || busy || previewPage >= pageCount;
  if (lightbox.open) syncLightboxNav();
}

function updateLabels(): void {
  const options = readOptions();
  const single = options.split === 1;
  customSize.hidden = deviceSel.value !== 'custom';
  const p = getTarget({ orientation: 'portrait', deviceW: options.deviceW, deviceH: options.deviceH });
  const l = getTarget({ orientation: 'landscape', deviceW: options.deviceW, deviceH: options.deviceH });
  portraitSize.textContent = `${p.width} x ${p.height}`;
  landscapeSize.textContent = `${l.width} x ${l.height}`;

  overlapOut.textContent = `${options.overlapPct}%`;
  overlap.disabled = single;
  overlapHint.textContent = single
    ? 'Tidak dipakai saat satu panel per halaman.'
    : 'Tambahan tinggi di tiap sisi potongan. Isi 0 kalau tidak perlu.';
  ditherHint.textContent = DITHER_HINTS[options.dither];

  splitHint.textContent = pageCount
    ? `${pageCount} halaman jadi ${pageCount * options.split} panel.` +
      (options.split > 1 ? ' Tiap potongan dibaca berurutan dari atas ke bawah.' : '')
    : 'Satu halaman tetap satu panel.';

  convertBtn.textContent = `Konversi ke ${options.bits === 2 ? 'XTCH' : 'XTC'}`;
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
    return 'PDF ini terkunci kata sandi. Buka proteksinya dulu, lalu muat ulang file.';
  }
  if (err?.name === 'InvalidPDFException') {
    return 'File ini tidak terbaca sebagai PDF. Coba file lain.';
  }
  return err?.message ? `Gagal memproses PDF: ${err.message}` : 'Gagal memproses PDF.';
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

function syncLightboxNav(): void {
  lbPage.textContent = `${pageCount ? previewPage : '-'} / ${pageCount || '-'}`;
  lbPrev.disabled = !pdf || busy || previewPage <= 1;
  lbNext.disabled = !pdf || busy || previewPage >= pageCount;
  lightboxInfo.textContent = pageCount ? `Halaman ${previewPage} dari ${pageCount}` : '';
}

function openLightbox(options: ConvertOptions, panels: Panel[]): void {
  lightboxBody.dataset.orient = baseOrientation(options.orientation);
  lightboxBody.replaceChildren(...renderFigures(options, panels, false));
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
    `Halaman ${previewPage} dari ${pageCount}. ${panels.length} panel per halaman, ` +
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
  screen.dataset.orient = baseOrientation(options.orientation);
  updatePageNav();
  showScreenMessage('Menyiapkan pratinjau...');

  try {
    const page = await doc.getPage(previewPage);
    const panels = await renderPanels(page, options, { name: docName, page: previewPage, totalPages: doc.numPages, totalPanels: doc.numPages * options.split });
    if (job !== previewJob) return;
    drawPanels(options, panels);
  } catch (error) {
    if (job !== previewJob) return;
    showScreenMessage('Pratinjau gagal dibuat.');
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
    showError('File ini tidak diawali penanda %PDF, jadi tidak bisa dibaca.');
    return;
  }

  clearResult();
  progress.hidden = true;
  statusEl.textContent = '';

  const previous = pdf;
  pdf = null;
  await previous?.destroy();

  statusEl.textContent = 'Membaca PDF...';

  try {
    const opened = await openPdf(bytes);
    if (job !== loadJob) {
      await opened.destroy();
      return;
    }
    pdf = opened;
    pageCount = pdf.doc.numPages;
    docName = file.name.replace(/\.pdf$/i, '');
    previewPage = 1;
    fileNote.textContent = `${file.name} · ${pageCount} halaman · ${formatBytes(file.size)}`;
    fileNote.hidden = false;
    statusEl.textContent = 'PDF siap diubah.';
    updateLabels();
    await refreshPreview();
  } catch (error) {
    if (job !== loadJob) return;
    pdf = null;
    pageCount = 0;
    previewPage = 1;
    fileNote.hidden = true;
    statusEl.textContent = '';
    updateLabels();
    showScreenMessage('Belum ada panel. Pilih PDF dulu.');
    cap.textContent = 'Ukuran panel mengikuti orientasi yang dipilih.';
    showError(messageFor(error));
  }
}

async function convert(): Promise<void> {
  if (!pdf || busy) return;
  const doc = pdf.doc;
  const options = readOptions();
  const total = doc.numPages;
  const panelCount = total * options.split;

  if (panelCount > 0xffff) {
    showError(
      `Hasilnya ${panelCount} panel, melebihi batas 65.535 panel per file. ` +
        'Kurangi jumlah halaman atau potongan.',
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
  setProgress(0, `0 dari ${total} halaman`);
  statusEl.textContent = 'Mengubah halaman...';

  const pages: ArrayBuffer[] = [];

  try {
    for (let index = 1; index <= total; index++) {
      const page = await doc.getPage(index);
      const panels = await renderPanels(page, options, { name: docName, page: index, totalPages: total, totalPanels: panelCount });
      page.cleanup();
      for (const panel of panels) {
        pages.push(encodePage(panel.levels, panel.width, panel.height, options.bits));
      }
      setProgress((index / total) * 100, `Halaman ${index} dari ${total}, ${index * options.split} panel`);
      await nextTick();
    }

    const file = buildXtc(pages, options.bits);
    const blob = new Blob([file], { type: 'application/octet-stream' });
    downloadUrl = URL.createObjectURL(blob);
    const filename = `${docName}.${options.bits === 2 ? 'xtch' : 'xtc'}`;

    download.href = downloadUrl;
    download.download = filename;
    download.textContent = 'Unduh';
    download.hidden = false;
    download.scrollIntoView?.({ block: 'nearest' });

    setProgress(100, `${pages.length} panel siap`);
    statusEl.textContent = 'Selesai. File siap diunduh.';
  } catch (error) {
    showError(`Konversi berhenti. ${messageFor(error)}`);
    statusEl.textContent = 'Konversi berhenti.';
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
  screen.dataset.orient = baseOrientation(readOptions().orientation);
  if (pdf) schedulePreview();
  else clearResult();
};
form.addEventListener('input', onFormChange);
form.addEventListener('change', onFormChange);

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

convertBtn.addEventListener('click', () => void convert());

updateLabels();
screen.dataset.orient = baseOrientation(readOptions().orientation);
