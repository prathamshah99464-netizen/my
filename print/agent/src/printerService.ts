import fs from 'node:fs/promises';
import path from 'node:path';
import { getPrinters, print } from 'pdf-to-printer';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { PrintSettings } from '@pratham/shared';

export const VIRTUAL_TEST_PRINTER = '__VIRTUAL_PREVIEW__';

export interface InstalledPrinterInfo {
  name: string;
  displayName: string;
}

export async function listAvailablePrinters(): Promise<InstalledPrinterInfo[]> {
  const list: InstalledPrinterInfo[] = [];
  try {
    const printers = await getPrinters();
    for (const p of printers) {
      list.push({ name: p.name, displayName: p.name });
    }
  } catch {
    // Fallback if WMI/printer query fails
  }
  list.push({
    name: VIRTUAL_TEST_PRINTER,
    displayName: 'Virtual Test Printer (Save PDF Output Locally)',
  });
  return list;
}

export async function printPdfSilently(params: {
  pdfPath: string;
  printerName: string;
  settings: PrintSettings;
  shortCode: string;
  virtualOutputDir: string;
}): Promise<{ virtualOutputPath?: string }> {
  const { pdfPath, printerName, settings, shortCode, virtualOutputDir } = params;

  if (!printerName || printerName === VIRTUAL_TEST_PRINTER) {
    await fs.mkdir(virtualOutputDir, { recursive: true });
    const dest = path.join(virtualOutputDir, `printed-${shortCode}-${Date.now()}.pdf`);
    await fs.copyFile(pdfPath, dest);
    return { virtualOutputPath: dest };
  }

  const paperMap: Record<string, string> = {
    A4: 'A4',
    A3: 'A3',
    LETTER: 'letter',
  };

  await print(pdfPath, {
    printer: printerName,
    copies: settings.copies,
    monochrome: settings.colorMode === 'BW',
    side: settings.printStyle === 'DOUBLE' ? 'duplexlong' : 'simplex',
    paperSize: paperMap[settings.paperSize] ?? 'A4',
    scale: 'noscale',
  });

  return {};
}

export async function createTestPrintPdf(outputPath: string): Promise<void> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);

  page.drawText("Pratham's Home — Print Agent Test Page", {
    x: 60,
    y: 740,
    size: 20,
    font,
    color: rgb(0.14, 0.38, 0.92),
  });

  page.drawText(`Timestamp (UTC): ${new Date().toISOString()}`, {
    x: 60,
    y: 700,
    size: 12,
    font: regular,
    color: rgb(0.2, 0.2, 0.2),
  });

  page.drawText('Silent printing and PDF pipeline verified.', {
    x: 60,
    y: 675,
    size: 12,
    font: regular,
    color: rgb(0.1, 0.5, 0.2),
  });

  const bytes = await doc.save();
  await fs.writeFile(outputPath, Buffer.from(bytes));
}
