import { describe, expect, it } from 'vitest';
import {
  calculatePrintPrice,
  DEFAULT_PRINT_SETTINGS,
  DEFAULT_PRICING_RULES,
  formatPaiseToInr,
  formatUtcToIst,
  parsePageRange,
} from '../pricing.js';
import type { PricingRules, PrintSettings } from '../types.js';

describe('parsePageRange', () => {
  it('handles ALL and empty string', () => {
    expect(parsePageRange('ALL', 5)).toEqual({
      valid: true,
      selectedPages: 5,
      pages: [1, 2, 3, 4, 5],
    });
    expect(parsePageRange('', 3)).toEqual({
      valid: true,
      selectedPages: 3,
      pages: [1, 2, 3],
    });
  });

  it('parses single pages, ranges, and deduplicates', () => {
    const res = parsePageRange('1-3, 5, 2-4', 8);
    expect(res.valid).toBe(true);
    expect(res.selectedPages).toBe(5);
    expect(res.pages).toEqual([1, 2, 3, 4, 5]);
  });

  it('rejects out-of-bounds and reversed ranges', () => {
    expect(parsePageRange('1-6', 5).valid).toBe(false);
    expect(parsePageRange('0', 5).valid).toBe(false);
    expect(parsePageRange('4-2', 5).valid).toBe(false);
    expect(parsePageRange('abc', 5).valid).toBe(false);
  });
});

describe('calculatePrintPrice (integer paise math)', () => {
  it('computes basic B&W single-sided A4', () => {
    const res = calculatePrintPrice({
      documentPages: 4,
      settings: { ...DEFAULT_PRINT_SETTINGS },
      rules: { ...DEFAULT_PRICING_RULES },
    });
    expect(res.selectedPages).toBe(4);
    expect(res.totalPrintedSides).toBe(4);
    expect(res.totalSheets).toBe(4);
    expect(res.totalPaise).toBe(400); // Rs 4.00
    expect(formatPaiseToInr(res.totalPaise)).toBe('₹4.00');
  });

  it('computes Color double-sided with duplex discount and copies', () => {
    const settings: PrintSettings = {
      ...DEFAULT_PRINT_SETTINGS,
      colorMode: 'COLOR',
      printStyle: 'DOUBLE',
      copies: 2,
    };
    const rules: PricingRules = {
      ...DEFAULT_PRICING_RULES,
      colorPerSidePaise: 500, // Rs 5.00
      duplexDiscountBps: 1000, // 10% off -> 450 paise per side
    };
    const res = calculatePrintPrice({
      documentPages: 3,
      settings,
      rules,
    });
    // 3 pages -> 2 sheets per copy * 2 copies = 4 sheets; 3 sides per copy * 2 = 6 sides
    expect(res.sheetsPerCopy).toBe(2);
    expect(res.totalSheets).toBe(4);
    expect(res.totalPrintedSides).toBe(6);
    expect(res.unitSideRatePaise).toBe(450);
    expect(res.totalPaise).toBe(2700); // Rs 27.00
  });

  it('computes n-up layout reducing printed sides and sheets', () => {
    const settings: PrintSettings = {
      ...DEFAULT_PRINT_SETTINGS,
      nup: 4,
      printStyle: 'DOUBLE',
    };
    const res = calculatePrintPrice({
      documentPages: 9,
      settings,
      rules: { ...DEFAULT_PRICING_RULES },
    });
    // 9 pages / 4 per side = 3 sides; double sided = 2 sheets
    expect(res.sidesPerCopy).toBe(3);
    expect(res.sheetsPerCopy).toBe(2);
    expect(res.totalPaise).toBe(300); // 3 sides * 100 paise
  });

  it('applies A3 multiplier, service fee, minimum order, and GST in integer paise', () => {
    const settings: PrintSettings = {
      ...DEFAULT_PRINT_SETTINGS,
      paperSize: 'A3',
      pageRange: '1-2',
    };
    const rules: PricingRules = {
      bwPerSidePaise: 150, // Rs 1.50
      colorPerSidePaise: 500,
      duplexDiscountBps: 0,
      a3MultiplierBps: 20000, // 2x -> 300 paise/side
      serviceFeePaise: 100, // Rs 1.00
      minOrderPaise: 1000, // Rs 10.00 min
      gstBps: 1800, // 18%
    };
    const res = calculatePrintPrice({
      documentPages: 5,
      settings,
      rules,
    });
    // 2 sides * 300 = 600 + 100 fee = 700 < 1000 minOrder -> minOrder 1000 + 18% GST (180) = 1180
    expect(res.printSubtotalPaise).toBe(600);
    expect(res.minOrderApplied).toBe(true);
    expect(res.gstPaise).toBe(180);
    expect(res.totalPaise).toBe(1180);
    expect(formatPaiseToInr(150)).toBe('₹1.50');
  });

  it('formats UTC timestamp in IST', () => {
    const formatted = formatUtcToIst('2026-01-15T10:30:00.000Z');
    // 10:30 UTC = 16:00 IST (04:00 pm)
    expect(formatted.toLowerCase()).toContain('4:00');
  });
});
