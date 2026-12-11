import * as pdfjs from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

const base = import.meta.env.BASE_URL;

export interface OpenedPdf {
  doc: pdfjs.PDFDocumentProxy;
  destroy(): Promise<void>;
}

export async function openPdf(bytes: Uint8Array): Promise<OpenedPdf> {
  const task = pdfjs.getDocument({
    data: bytes,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
  });
  const doc = await task.promise;
  return { doc, destroy: () => task.destroy() };
}
