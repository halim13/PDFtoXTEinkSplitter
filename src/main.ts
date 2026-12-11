import './style.css';
import { openPdf, type OpenedPdf } from './pdf.ts';
import { renderPanels, levelsToCanvas, TARGETS, type ConvertOptions, type Panel } from './convert.ts';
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
const convertBtn = $<HTMLButtonElement>('#convert');
const progress = $<HTMLElement>('#progress');
const bar = $<HTMLElement>('#bar');
const progressText = $<HTMLElement>('#progress-text');
const statusEl = $<HTMLElement>('#status');
const errorEl = $<HTMLElement>('#error');
const resultEl = $<HTMLElement>('#result');
const download = $<HTMLAnchorElement>('#download');
const resultMeta = $<HTMLElement>('#result-meta');
const screen = $<HTMLElement>('#screen');
const empty = $<HTMLElement>('#empty');
const panelsEl = $<HTMLElement>('#panels');
const cap = $<HTMLElement>('#cap');

const DITHER_HINTS: Record<DitherMode, string> = {
  floyd: 'Menebar selisih abu ke piksel sekitar. Cocok untuk teks dan gambar bercampur.',
  atkinson: 'Error disebar lebih sedikit, hasil lebih kontras. Bagus untuk teks kecil.',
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

function readOptions(): ConvertOptions {
  const data = new FormData(form);
  return {
    split: Math.min(4, Math.max(1, Number(data.get('split') ?? 1))),
    orientation: data.get('orientation') === 'landscape' ? 'landscape' : 'portrait',
    overlapPct: Number(overlap.value),
    dither: (data.get('dither') ?? 'floyd') as DitherMode,
    bits: Number(data.get('bits')) === 2 ? 2 : 1,
  };
}

function updateLabels(): void {
  const options = readOptions();
  const single = options.split === 1;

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

  convertBtn.textContent = pageCount
    ? `Konversi ${pageCount} halaman jadi ${pageCount * options.split} panel`
    : 'Konversi ke XTC';
  convertBtn.disabled = pageCount === 0 || busy;
}

function clearResult(): void {
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = null;
  resultEl.hidden = true;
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

function drawPanels(options: ConvertOptions, panels: Panel[]): void {
  const figures = panels.map((panel, index) => {
    const figure = document.createElement('figure');
    figure.className = 'panel';

    const canvas = levelsToCanvas(panel, options.bits === 2 ? 3 : 1);
    canvas.setAttribute('aria-hidden', 'true');

    const caption = document.createElement('figcaption');
    caption.textContent = `Panel ${index + 1}`;

    figure.append(canvas, caption);
    return figure;
  });

  panelsEl.replaceChildren(...figures);
  empty.hidden = true;
  panelsEl.hidden = false;

  const target = TARGETS[options.orientation];
  cap.textContent =
    `Halaman 1 dari ${pageCount}. ${panels.length} panel per halaman, ` +
    `${target.width} x ${target.height} piksel.`;
}

async function refreshPreview(): Promise<void> {
  if (!pdf || busy) return;
  const job = ++previewJob;
  const doc = pdf.doc;
  const options = readOptions();
  screen.dataset.orient = options.orientation;
  showScreenMessage('Menyiapkan pratinjau...');

  try {
    const page = await doc.getPage(1);
    const panels = await renderPanels(page, options);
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
    fileNote.textContent = `${file.name} · ${pageCount} halaman · ${formatBytes(file.size)}`;
    fileNote.hidden = false;
    statusEl.textContent = 'PDF siap diubah.';
    updateLabels();
    await refreshPreview();
  } catch (error) {
    if (job !== loadJob) return;
    pdf = null;
    pageCount = 0;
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
  clearError();
  clearResult();
  progress.hidden = false;
  setProgress(0, `0 dari ${total} halaman`);
  statusEl.textContent = 'Mengubah halaman...';

  const pages: ArrayBuffer[] = [];

  try {
    for (let index = 1; index <= total; index++) {
      const page = await doc.getPage(index);
      const panels = await renderPanels(page, options);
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
    download.textContent = `Unduh ${filename}`;
    resultMeta.textContent = `${pages.length} panel, ${formatBytes(blob.size)}.`;
    resultEl.hidden = false;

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
  }
}

form.addEventListener('input', () => {
  if (busy) return;
  updateLabels();
  screen.dataset.orient = readOptions().orientation;
  if (pdf) schedulePreview();
  else clearResult();
});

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

convertBtn.addEventListener('click', () => void convert());

updateLabels();
screen.dataset.orient = readOptions().orientation;
