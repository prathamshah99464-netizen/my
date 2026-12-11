export type ColorMode = 'BW' | 'COLOR';
export type PrintStyle = 'SINGLE' | 'DOUBLE';
export type PaperSize = 'A4' | 'A3' | 'LETTER';
export type Orientation = 'AUTO' | 'PORTRAIT' | 'LANDSCAPE';
export type ScalingMode = 'FIT' | 'ACTUAL' | 'FILL';
export type NupLayout = 1 | 2 | 4 | 6 | 9;

export type PrinterStatus = 'ONLINE' | 'OFFLINE' | 'OUT_OF_PAPER';

export type OrderStatus =
  | 'CREATED'
  | 'UPLOADED'
  | 'PAYMENT_PENDING'
  | 'PAID'
  | 'QUEUED'
  | 'PRINTING'
  | 'PRINTED'
  | 'FAILED'
  | 'REFUNDED'
  | 'CANCELLED'
  | 'EXPIRED';

export type OrderSource = 'CUSTOMER' | 'ADMIN_FREE';

export type TransactionType = 'PAID' | 'ADMIN_FREE';

export type TransactionStatus =
  | 'INITIATED'
  | 'PENDING'
  | 'SUCCESS'
  | 'FAILED'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED'
  | 'AMOUNT_MISMATCH';

export type AdminRole = 'OWNER' | 'STAFF';

export interface PrintSettings {
  colorMode: ColorMode;
  printStyle: PrintStyle;
  paperSize: PaperSize;
  orientation: Orientation;
  scaling: ScalingMode;
  nup: NupLayout;
  /** 'ALL' or custom range string like '1-3,5' */
  pageRange: string;
  copies: number;
}

export interface PricingRules {
  bwPerSidePaise: number;
  colorPerSidePaise: number;
  /** Discount in basis points (1000 = 10% off) for double-sided printing */
  duplexDiscountBps: number;
  /** Multiplier in basis points (20000 = 2.0x) for A3 paper */
  a3MultiplierBps: number;
  minOrderPaise: number;
  serviceFeePaise: number;
  /** GST in basis points (1800 = 18%) */
  gstBps: number;
}

export interface PriceBreakdown {
  selectedPages: number;
  sidesPerCopy: number;
  sheetsPerCopy: number;
  totalPrintedSides: number;
  totalSheets: number;
  unitSideRatePaise: number;
  printSubtotalPaise: number;
  serviceFeePaise: number;
  minOrderApplied: boolean;
  gstPaise: number;
  totalPaise: number;
}

export interface PrinterInfo {
  id: string;
  token: string;
  name: string;
  shopName: string;
  shopOpen: boolean;
  status: PrinterStatus;
  maxFileSizeMb: number;
  maxCopies: number;
  supportedPaperSizes: PaperSize[];
  pricing: PricingRules;
}
