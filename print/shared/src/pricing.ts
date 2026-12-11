import type { PriceBreakdown, PricingRules, PrintSettings } from './types.js';

export const DEFAULT_PRICING_RULES: PricingRules = {
  bwPerSidePaise: 100, // Rs 1.00 per side
  colorPerSidePaise: 500, // Rs 5.00 per side
  duplexDiscountBps: 0,
  a3MultiplierBps: 20000, // 2.0x
  minOrderPaise: 0,
  serviceFeePaise: 0,
  gstBps: 0,
};

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  colorMode: 'BW',
  printStyle: 'SINGLE',
  paperSize: 'A4',
  orientation: 'AUTO',
  scaling: 'FIT',
  nup: 1,
  pageRange: 'ALL',
  copies: 1,
};

export interface PageRangeResult {
  valid: boolean;
  selectedPages: number;
  pages: number[];
  error?: string;
}

/**
 * Parses a page range string ('ALL', '', or '1-3,5') against totalDocumentPages.
 * Deduplicates and returns sorted 1-based page numbers.
 */
export function parsePageRange(
  rangeStr: string,
  totalDocumentPages: number
): PageRangeResult {
  if (!Number.isInteger(totalDocumentPages) || totalDocumentPages < 1) {
    return {
      valid: false,
      selectedPages: 0,
      pages: [],
      error: 'Document must have at least 1 page',
    };
  }

  const trimmed = (rangeStr ?? '').trim().toUpperCase();
  if (trimmed === '' || trimmed === 'ALL') {
    const pages = Array.from({ length: totalDocumentPages }, (_, i) => i + 1);
    return { valid: true, selectedPages: pages.length, pages };
  }

  const parts = trimmed.split(',').map((p) => p.trim());
  if (parts.some((p) => p === '')) {
    return {
      valid: false,
      selectedPages: 0,
      pages: [],
      error: 'Invalid page range format (empty segment)',
    };
  }

  const pageSet = new Set<number>();

  for (const part of parts) {
    if (/^\d+$/.test(part)) {
      const page = Number(part);
      if (page < 1 || page > totalDocumentPages) {
        return {
          valid: false,
          selectedPages: 0,
          pages: [],
          error: `Page ${page} is out of range (1-${totalDocumentPages})`,
        };
      }
      pageSet.add(page);
    } else if (/^\d+\s*-\s*\d+$/.test(part)) {
      const [startStr, endStr] = part.split('-').map((s) => s.trim());
      const start = Number(startStr);
      const end = Number(endStr);
      if (start < 1 || end > totalDocumentPages || start > end) {
        return {
          valid: false,
          selectedPages: 0,
          pages: [],
          error: `Range ${start}-${end} is invalid for ${totalDocumentPages} pages`,
        };
      }
      for (let p = start; p <= end; p++) {
        pageSet.add(p);
      }
    } else {
      return {
        valid: false,
        selectedPages: 0,
        pages: [],
        error: `Invalid page range token: "${part}"`,
      };
    }
  }

  const pages = Array.from(pageSet).sort((a, b) => a - b);
  return { valid: true, selectedPages: pages.length, pages };
}

/**
 * Computes print price strictly in integer paise (Rs 1.50 = 150).
 * Shared between client live preview and server-side order verification.
 */
export function calculatePrintPrice(input: {
  documentPages: number;
  settings: PrintSettings;
  rules: PricingRules;
}): PriceBreakdown {
  const { documentPages, settings, rules } = input;

  if (!Number.isInteger(settings.copies) || settings.copies < 1) {
    throw new Error('Copies must be a positive integer');
  }

  const rangeResult = parsePageRange(settings.pageRange, documentPages);
  if (!rangeResult.valid) {
    throw new Error(rangeResult.error ?? 'Invalid page range');
  }

  const selectedPages = rangeResult.selectedPages;
  const sidesPerCopy = Math.ceil(selectedPages / settings.nup);
  const sheetsPerCopy =
    settings.printStyle === 'DOUBLE' ? Math.ceil(sidesPerCopy / 2) : sidesPerCopy;

  const totalPrintedSides = sidesPerCopy * settings.copies;
  const totalSheets = sheetsPerCopy * settings.copies;

  const baseRatePaise =
    settings.colorMode === 'COLOR'
      ? rules.colorPerSidePaise
      : rules.bwPerSidePaise;

  const paperMultiplierBps =
    settings.paperSize === 'A3' ? rules.a3MultiplierBps : 10000;

  const paperAdjustedRatePaise = Math.round(
    (baseRatePaise * paperMultiplierBps) / 10000
  );

  const unitSideRatePaise =
    settings.printStyle === 'DOUBLE'
      ? Math.round(
          (paperAdjustedRatePaise * (10000 - rules.duplexDiscountBps)) / 10000
        )
      : paperAdjustedRatePaise;

  const printSubtotalPaise = totalPrintedSides * unitSideRatePaise;
  const rawBeforeTax = printSubtotalPaise + rules.serviceFeePaise;
  const minOrderApplied =
    rules.minOrderPaise > 0 && rawBeforeTax < rules.minOrderPaise;
  const taxablePaise = minOrderApplied ? rules.minOrderPaise : rawBeforeTax;

  const gstPaise = Math.round((taxablePaise * rules.gstBps) / 10000);
  const totalPaise = taxablePaise + gstPaise;

  return {
    selectedPages,
    sidesPerCopy,
    sheetsPerCopy,
    totalPrintedSides,
    totalSheets,
    unitSideRatePaise,
    printSubtotalPaise,
    serviceFeePaise: rules.serviceFeePaise,
    minOrderApplied,
    gstPaise,
    totalPaise,
  };
}

/**
 * Formats integer paise to INR string, e.g. 150 -> "₹1.50"
 */
export function formatPaiseToInr(paise: number, withSymbol = true): string {
  const safePaise = Math.round(paise);
  const rupees = (safePaise / 100).toFixed(2);
  return withSymbol ? `₹${rupees}` : rupees;
}

/**
 * Formats a UTC Date or ISO string into IST (Asia/Kolkata) display string.
 */
export function formatUtcToIst(dateInput: Date | string): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}
