import { DEFAULT_PRICING_RULES, type PrinterInfo } from '@pratham/shared';

export const MOCK_PRINTERS: Record<string, PrinterInfo> = {
  'campus-printer': {
    id: 'printer-1',
    token: 'campus-printer',
    name: 'Campus Printer',
    shopName: "Pratham's Home",
    shopOpen: true,
    status: 'ONLINE',
    maxFileSizeMb: 25,
    maxCopies: 50,
    supportedPaperSizes: ['A4', 'A3', 'LETTER'],
    pricing: {
      ...DEFAULT_PRICING_RULES,
      bwPerSidePaise: 100, // Rs 1.00
      colorPerSidePaise: 500, // Rs 5.00
      duplexDiscountBps: 1000, // 10% off double-sided
    },
  },
  'offline-printer': {
    id: 'printer-2',
    token: 'offline-printer',
    name: 'Library Counter Printer',
    shopName: "Pratham's Home",
    shopOpen: true,
    status: 'OFFLINE',
    maxFileSizeMb: 25,
    maxCopies: 50,
    supportedPaperSizes: ['A4', 'LETTER'],
    pricing: DEFAULT_PRICING_RULES,
  },
  'no-paper-printer': {
    id: 'printer-3',
    token: 'no-paper-printer',
    name: 'Hostel Block B Printer',
    shopName: "Pratham's Home",
    shopOpen: true,
    status: 'OUT_OF_PAPER',
    maxFileSizeMb: 25,
    maxCopies: 50,
    supportedPaperSizes: ['A4'],
    pricing: DEFAULT_PRICING_RULES,
  },
  'closed-shop': {
    id: 'printer-4',
    token: 'closed-shop',
    name: 'Campus Printer',
    shopName: "Pratham's Home",
    shopOpen: false,
    status: 'ONLINE',
    maxFileSizeMb: 25,
    maxCopies: 50,
    supportedPaperSizes: ['A4', 'A3', 'LETTER'],
    pricing: DEFAULT_PRICING_RULES,
  },
};

export interface UploadedDocumentMock {
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  pageCount: number;
  previewImageUrl?: string;
}

export const ALLOWED_EXTENSIONS = [
  '.pdf',
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.xls',
  '.xlsx',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
];

export function isSupportedFile(file: File): boolean {
  const name = file.name.toLowerCase();
  if (ALLOWED_EXTENSIONS.some((ext) => name.endsWith(ext))) return true;
  if (file.type === 'application/pdf') return true;
  if (file.type === 'image/jpeg' || file.type === 'image/png' || file.type === 'image/webp') {
    return true;
  }
  return false;
}

/**
 * Estimates mock page count from file type/size in Phase 1 before Phase 2 server conversion.
 */
export function estimateMockPageCount(file: File): number {
  const name = file.name.toLowerCase();
  if (name.endsWith('.jpg') || name.endsWith('.jpeg') || name.endsWith('.png')) {
    return 1;
  }
  const kb = file.size / 1024;
  if (kb < 80) return 2;
  if (kb < 300) return 5;
  if (kb < 1000) return 10;
  return 16;
}
