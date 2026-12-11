import { PDFDocument } from 'pdf-lib';
import type { PaperSize, PrintSettings } from '@pratham/shared';

const PAPER_DIMENSIONS_PT: Record<PaperSize, [number, number]> = {
  A4: [595.28, 841.89],
  A3: [841.89, 1190.55],
  LETTER: [612, 792],
};

function getNupGrid(nup: number): { cols: number; rows: number } {
  switch (nup) {
    case 2:
      return { cols: 1, rows: 2 };
    case 4:
      return { cols: 2, rows: 2 };
    case 6:
      return { cols: 2, rows: 3 };
    case 9:
      return { cols: 3, rows: 3 };
    default:
      return { cols: 1, rows: 1 };
  }
}

/**
 * Applies pageRange, paperSize, orientation, scaling, and n-up layout to a PDF buffer
 * so that all customer/admin print settings affect the physical printed output.
 */
export async function transformPdfForPrint(
  inputPdfBuffer: Buffer,
  settings: PrintSettings
): Promise<Buffer> {
  const srcDoc = await PDFDocument.load(inputPdfBuffer, {
    ignoreEncryption: true,
  });
  const { parsePageRange } = await (Function(
    'return import("@pratham/shared")'
  )() as Promise<typeof import('@pratham/shared')>);
  const totalPages = srcDoc.getPageCount();
  const range = parsePageRange(settings.pageRange, totalPages);
  if (!range.valid || range.pages.length === 0) {
    throw new Error(range.error || 'No valid pages selected');
  }

  const outDoc = await PDFDocument.create();
  const selectedIndices = range.pages.map((p) => p - 1);
  const embeddedPages = await outDoc.embedPdf(srcDoc, selectedIndices);

  const [baseW, baseH] = PAPER_DIMENSIONS_PT[settings.paperSize] ?? PAPER_DIMENSIONS_PT.A4;
  const { cols, rows } = getNupGrid(settings.nup);
  const perSheet = cols * rows;
  const margin = settings.nup > 1 ? 14 : 0;
  const cellGap = settings.nup > 1 ? 8 : 0;

  for (let i = 0; i < embeddedPages.length; i += perSheet) {
    const chunk = embeddedPages.slice(i, i + perSheet);
    const first = chunk[0];

    let targetW = baseW;
    let targetH = baseH;
    if (settings.orientation === 'LANDSCAPE') {
      targetW = Math.max(baseW, baseH);
      targetH = Math.min(baseW, baseH);
    } else if (settings.orientation === 'PORTRAIT') {
      targetW = Math.min(baseW, baseH);
      targetH = Math.max(baseW, baseH);
    } else if (settings.nup === 1 && first.width > first.height) {
      // AUTO orientation matches first page aspect ratio for 1-up
      targetW = Math.max(baseW, baseH);
      targetH = Math.min(baseW, baseH);
    }

    const outPage = outDoc.addPage([targetW, targetH]);
    const usableW = targetW - margin * 2 - cellGap * (cols - 1);
    const usableH = targetH - margin * 2 - cellGap * (rows - 1);
    const cellW = usableW / cols;
    const cellH = usableH / rows;

    chunk.forEach((emb, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cellX = margin + col * (cellW + cellGap);
      // PDF Y=0 is bottom-left
      const cellY = targetH - margin - (row + 1) * cellH - row * cellGap;

      let scale = 1;
      if (settings.scaling === 'FIT') {
        scale = Math.min(cellW / emb.width, cellH / emb.height);
      } else if (settings.scaling === 'FILL') {
        scale = Math.max(cellW / emb.width, cellH / emb.height);
      } else {
        // ACTUAL (1:1, clamped down only if n-up cell is smaller)
        scale = settings.nup > 1 ? Math.min(1, cellW / emb.width, cellH / emb.height) : 1;
      }

      const drawW = emb.width * scale;
      const drawH = emb.height * scale;
      const x = cellX + (cellW - drawW) / 2;
      const y = cellY + (cellH - drawH) / 2;

      outPage.drawPage(emb, { x, y, width: drawW, height: drawH });
    });
  }

  const outBytes = await outDoc.save();
  return Buffer.from(outBytes);
}
