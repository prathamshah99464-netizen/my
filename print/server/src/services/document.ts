import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';

const execFileAsync = promisify(execFile);

export type SniffedKind =
  | 'pdf'
  | 'png'
  | 'jpg'
  | 'webp'
  | 'office_zip'
  | 'office_ole';

const OFFICE_ZIP_EXTS = new Set(['.docx', '.pptx', '.xlsx']);
const OFFICE_OLE_EXTS = new Set(['.doc', '.ppt', '.xls']);

/**
 * Validates file type using magic bytes (not just file extension).
 */
export function sniffAllowedFileType(
  buffer: Buffer,
  originalName: string
): { valid: boolean; kind?: SniffedKind; ext?: string; error?: string } {
  if (buffer.length < 8) {
    return { valid: false, error: 'File is empty or corrupted.' };
  }

  const ext = path.extname(originalName).toLowerCase();

  // PDF: %PDF
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46
  ) {
    return { valid: true, kind: 'pdf', ext: '.pdf' };
  }

  // PNG: 89 50 4E 47
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { valid: true, kind: 'png', ext: '.png' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { valid: true, kind: 'jpg', ext: '.jpg' };
  }

  // WEBP: RIFF....WEBP (phones sometimes save .jpg/.png as WebP)
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { valid: true, kind: 'webp', ext: '.webp' };
  }

  // ZIP-based Office (DOCX, PPTX, XLSX): PK\x03\x04
  if (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04 &&
    OFFICE_ZIP_EXTS.has(ext)
  ) {
    return { valid: true, kind: 'office_zip', ext };
  }

  // Legacy OLE Office (DOC): D0 CF 11 E0
  if (
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    OFFICE_OLE_EXTS.has(ext)
  ) {
    return { valid: true, kind: 'office_ole', ext };
  }

  return {
    valid: false,
    error:
      'Unsupported or invalid file content. Allowed: PDF, DOCX, DOC, PPTX, XLSX, JPG, PNG.',
  };
}

async function findLibreOfficeBinary(): Promise<string | null> {
  const candidates =
    process.platform === 'win32'
      ? [
          'soffice.exe',
          'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
          'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
        ]
      : ['soffice', '/usr/bin/soffice', '/usr/local/bin/soffice'];

  for (const cmd of candidates) {
    if (cmd.includes('\\') || cmd.startsWith('/')) {
      try {
        await fs.access(cmd);
        return cmd;
      } catch {
        continue;
      }
    } else {
      try {
        await execFileAsync(cmd, ['--version'], { timeout: 3000 });
        return cmd;
      } catch {
        continue;
      }
    }
  }
  return null;
}

/**
 * Pure-JS fallback for .docx / .pptx / .xlsx when LibreOffice is not installed on the dev machine.
 */
async function fallbackOfficeZipToPdf(
  buffer: Buffer,
  ext: string
): Promise<{ pdfBuffer: Buffer; pageCount: number }> {
  const zip = await JSZip.loadAsync(buffer);
  const xmlFiles: string[] = [];

  zip.forEach((relativePath) => {
    if (
      (ext === '.docx' && relativePath === 'word/document.xml') ||
      (ext === '.pptx' && /^ppt\/slides\/slide\d+\.xml$/.test(relativePath)) ||
      (ext === '.xlsx' &&
        (relativePath === 'xl/sharedStrings.xml' ||
          /^xl\/worksheets\/sheet\d+\.xml$/.test(relativePath)))
    ) {
      xmlFiles.push(relativePath);
    }
  });

  xmlFiles.sort();
  const paragraphs: string[] = [];

  for (const filePath of xmlFiles) {
    const xml = await zip.file(filePath)!.async('string');
    const withBreaks = xml
      .replace(/<\/w:p>|<\/a:p>|<\/row>|<\/si>/g, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'");

    for (const line of withBreaks.split('\n')) {
      const cleaned = line.replace(/\s+/g, ' ').trim();
      if (cleaned) paragraphs.push(cleaned);
    }
  }

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontSize = 11;
  const lineHeight = 16;
  const margin = 48;
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const maxCharsPerLine = 82;

  const wrappedLines: string[] = [];
  if (paragraphs.length === 0) {
    wrappedLines.push('(Document preview — no extractable text)');
  } else {
    for (const p of paragraphs) {
      // Strip non-WinAnsi characters so Helvetica doesn't throw
      const safe = p.replace(/[^\x20-\x7E]/g, ' ');
      for (let i = 0; i < safe.length; i += maxCharsPerLine) {
        wrappedLines.push(safe.slice(i, i + maxCharsPerLine));
      }
      wrappedLines.push('');
    }
  }

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  for (const line of wrappedLines) {
    if (y < margin + lineHeight) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
    if (line.length > 0) {
      page.drawText(line, {
        x: margin,
        y,
        size: fontSize,
        font,
        color: rgb(0.1, 0.1, 0.1),
      });
    }
    y -= lineHeight;
  }

  const pdfBytes = await pdfDoc.save();
  return {
    pdfBuffer: Buffer.from(pdfBytes),
    pageCount: pdfDoc.getPageCount(),
  };
}

/**
 * Converts uploaded document (image or Office) to PDF if needed, and counts pages using pdf-lib.
 */
export async function convertToPdfAndCountPages(
  buffer: Buffer,
  kind: SniffedKind,
  ext: string
): Promise<{ pdfBuffer: Buffer; pageCount: number }> {
  if (kind === 'pdf') {
    const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const pageCount = pdfDoc.getPageCount();
    if (pageCount < 1) {
      throw new Error('PDF contains no pages.');
    }
    return { pdfBuffer: buffer, pageCount };
  }

  if (kind === 'png' || kind === 'jpg' || kind === 'webp') {
    // Normalize orientation (EXIF) and format via sharp so any phone image works cleanly
    const normalizedPng = await sharp(buffer).rotate().png().toBuffer();

    const pdfDoc = await PDFDocument.create();
    const image = await pdfDoc.embedPng(normalizedPng);

    // A4 points: 595.28 x 841.89
    const isLandscape = image.width > image.height;
    const pageWidth = isLandscape ? 841.89 : 595.28;
    const pageHeight = isLandscape ? 595.28 : 841.89;
    const page = pdfDoc.addPage([pageWidth, pageHeight]);

    const margin = 20;
    const maxW = pageWidth - margin * 2;
    const maxH = pageHeight - margin * 2;
    const scale = Math.min(maxW / image.width, maxH / image.height);
    const drawW = image.width * scale;
    const drawH = image.height * scale;

    page.drawImage(image, {
      x: (pageWidth - drawW) / 2,
      y: (pageHeight - drawH) / 2,
      width: drawW,
      height: drawH,
    });

    const pdfBytes = await pdfDoc.save();
    return { pdfBuffer: Buffer.from(pdfBytes), pageCount: 1 };
  }

  // Office document conversion via LibreOffice headless if installed
  const sofficeCmd = await findLibreOfficeBinary();
  if (sofficeCmd) {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pratham-conv-'));
    const inputName = `${crypto.randomUUID()}${ext}`;
    const inputPath = path.join(tmpDir, inputName);

    try {
      await fs.writeFile(inputPath, buffer);
      await execFileAsync(
        sofficeCmd,
        ['--headless', '--convert-to', 'pdf', '--outdir', tmpDir, inputPath],
        { timeout: 30000 }
      );
      const outputPdfPath = path.join(
        tmpDir,
        `${path.basename(inputName, ext)}.pdf`
      );
      const pdfBuffer = await fs.readFile(outputPdfPath);
      const pdfDoc = await PDFDocument.load(pdfBuffer, {
        ignoreEncryption: true,
      });
      const pageCount = pdfDoc.getPageCount();
      if (pageCount < 1) {
        throw new Error('Converted PDF contains no pages.');
      }
      return { pdfBuffer, pageCount };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  // Fallback when LibreOffice is not installed on dev machine
  if (kind === 'office_zip') {
    console.warn(
      `[DocumentConversion] LibreOffice not found; using pure-JS fallback for ${ext}`
    );
    return fallbackOfficeZipToPdf(buffer, ext);
  }

  throw new Error(
    'Legacy .doc/.ppt/.xls conversion requires LibreOffice on the server. Please upload .docx, .pptx, .xlsx, PDF, or an image.'
  );
}
