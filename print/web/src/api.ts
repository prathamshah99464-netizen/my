import type {
  PriceBreakdown,
  PrinterInfo,
  PrintSettings,
} from '@pratham/shared';

export interface UploadedOrderResponse {
  orderId: string;
  shortCode: string;
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  amount: number;
  breakdown: PriceBreakdown;
  previewUrl: string;
}

export interface CreatePaymentOrderResponse {
  orderId: string;
  shortCode: string;
  razorpayOrderId: string;
  keyId: string;
  amount: number;
  currency: string;
  simulated: boolean;
  printerName: string;
}

export interface OrderStatusResponse {
  orderId: string;
  shortCode: string;
  printerName: string;
  printerToken: string;
  fileName: string;
  pageCount: number;
  totalSheets: number;
  settings: PrintSettings;
  amount: number;
  amountPaid: number;
  status: string;
  failureReason?: string | null;
  statusTimeline: Array<{ status: string; at: string; note?: string }>;
  createdAt: string;
  transaction: {
    transactionId: string;
    status: string;
    method?: string | null;
    paidAt?: string | null;
  } | null;
}

export async function fetchPrinterStatus(token: string): Promise<PrinterInfo> {
  const res = await fetch(`/api/printers/${encodeURIComponent(token)}/status`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Printer not found');
  }
  return res.json();
}

export function uploadDocumentWithProgress(
  printerToken: string,
  file: File,
  onProgress: (pct: number) => void
): Promise<UploadedOrderResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/orders');
    xhr.timeout = 120000;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const pct = Math.min(95, Math.round((event.loaded / event.total) * 95));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      onProgress(100);
      try {
        const json = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(json);
        } else {
          reject(new Error(json.error || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Unexpected server response (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error during upload. Check Wi-Fi connection.'));
    xhr.ontimeout = () => reject(new Error('Upload timed out. Please try again.'));

    const formData = new FormData();
    formData.append('printerToken', printerToken);
    formData.append('file', file);
    xhr.send(formData);
  });
}

export async function saveOrderSettings(
  orderId: string,
  settings: PrintSettings
): Promise<{ orderId: string; amount: number; totalSheets: number; breakdown: PriceBreakdown }> {
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Failed to update settings');
  return json;
}

export async function createPaymentOrder(
  orderId: string
): Promise<CreatePaymentOrderResponse> {
  const res = await fetch('/api/payments/create-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Failed to create payment order');
  return json;
}

export async function verifyPayment(payload: {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  method?: string;
}): Promise<{ verified: boolean; result: string; orderId: string }> {
  const res = await fetch('/api/payments/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Payment verification failed');
  return json;
}

export async function simulateDevPayment(payload: {
  razorpayOrderId: string;
  outcome: 'success' | 'failed' | 'cancelled';
  method: 'upi' | 'card' | 'netbanking';
}): Promise<{
  ok: boolean;
  razorpayPaymentId?: string;
  reason?: string;
  orderId?: string;
}> {
  const res = await fetch('/api/payments/simulate-dev', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Simulation failed');
  return json;
}

export async function fetchOrderStatus(orderId: string): Promise<OrderStatusResponse> {
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Failed to load order status');
  return json;
}
