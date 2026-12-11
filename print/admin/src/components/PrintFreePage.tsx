import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, Printer, UploadCloud, AlertCircle } from 'lucide-react';
import {
  calculatePrintPrice,
  DEFAULT_PRINT_SETTINGS,
  DEFAULT_PRICING_RULES,
  formatPaiseToInr,
  type ColorMode,
  type NupLayout,
  type Orientation,
  type PaperSize,
  type PricingRules,
  type PrintSettings,
  type PrintStyle,
  type ScalingMode,
} from '@pratham/shared';
import { adminFetch, submitAdminFreePrint } from '../api';

interface PrinterOption {
  id: string;
  name: string;
  status: string;
  pricingConfig?: PricingRules | null;
}

export function PrintFreePage() {
  const [printers, setPrinters] = useState<PrinterOption[]>([]);
  const [printerId, setPrinterId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [settings, setSettings] = useState<PrintSettings>(DEFAULT_PRINT_SETTINGS);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    shortCode: string;
    normalPricePaise: number;
  } | null>(null);

  useEffect(() => {
    adminFetch<{ printers: PrinterOption[] }>('/api/admin/printers').then(
      (data) => {
        setPrinters(data.printers);
        if (data.printers[0]) setPrinterId(data.printers[0].id);
      }
    );
  }, []);

  const selectedPrinter = printers.find((p) => p.id === printerId);
  const rules = selectedPrinter?.pricingConfig ?? DEFAULT_PRICING_RULES;

  const estimatedNormal = useMemo(() => {
    try {
      return calculatePrintPrice({
        documentPages: 1,
        settings,
        rules,
      });
    } catch {
      return null;
    }
  }, [settings, rules]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !printerId) return;
    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const res = await submitAdminFreePrint({
        printerId,
        file,
        settings,
        note,
      });
      setResult({
        shortCode: res.shortCode,
        normalPricePaise: res.normalPricePaise,
      });
      setFile(null);
      setNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue free print');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <h2 className="text-xl font-extrabold text-slate-900">
          Print (Free — Admin / Staff)
        </h2>
        <p className="text-xs text-slate-500">
          Skips Razorpay and queues directly to the printer. Logged in History
          and Transactions with ₹0.00 paid.
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          <div className="text-sm">
            <p className="font-bold">
              Queued Free Print #{result.shortCode}!
            </p>
            <p className="text-xs text-emerald-800">
              Normal price: {formatPaiseToInr(result.normalPricePaise)}, charged:
              ₹0.00 (admin)
            </p>
          </div>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-bold text-slate-700">
              Target Printer
            </label>
            <select
              value={printerId}
              onChange={(e) => setPrinterId(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
            >
              {printers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.status})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">
              Reason / Note (optional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. college notice, test print"
              className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
        </div>

        {/* File Drop/Pick */}
        <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-blue-300 bg-slate-50 px-4 py-6 text-center hover:bg-blue-50/40">
          <UploadCloud className="h-7 w-7 text-blue-600" />
          <span className="mt-2 text-sm font-bold text-slate-900">
            {file ? file.name : 'Click to select PDF, Word, PPT, Excel, or Image'}
          </span>
          <input
            type="file"
            accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png,.webp"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="hidden"
          />
        </label>

        {/* Print Settings Grid */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-bold text-slate-700">
              Color Mode
            </label>
            <select
              value={settings.colorMode}
              onChange={(e) =>
                setSettings({ ...settings, colorMode: e.target.value as ColorMode })
              }
              className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-2.5 text-sm"
            >
              <option value="BW">Black & White</option>
              <option value="COLOR">Color</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">
              Print Style
            </label>
            <select
              value={settings.printStyle}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  printStyle: e.target.value as PrintStyle,
                })
              }
              className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-2.5 text-sm"
            >
              <option value="SINGLE">Single sided</option>
              <option value="DOUBLE">Double sided</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">
              Paper Size
            </label>
            <select
              value={settings.paperSize}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  paperSize: e.target.value as PaperSize,
                })
              }
              className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-2.5 text-sm"
            >
              <option value="A4">A4</option>
              <option value="A3">A3</option>
              <option value="LETTER">Letter</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">
              Orientation
            </label>
            <select
              value={settings.orientation}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  orientation: e.target.value as Orientation,
                })
              }
              className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-2.5 text-sm"
            >
              <option value="AUTO">Auto</option>
              <option value="PORTRAIT">Portrait</option>
              <option value="LANDSCAPE">Landscape</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">
              Scaling
            </label>
            <select
              value={settings.scaling}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  scaling: e.target.value as ScalingMode,
                })
              }
              className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-2.5 text-sm"
            >
              <option value="FIT">Fit to page</option>
              <option value="ACTUAL">Actual size</option>
              <option value="FILL">Fill page</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">
              Pages per sheet (n-up)
            </label>
            <select
              value={settings.nup}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  nup: Number(e.target.value) as NupLayout,
                })
              }
              className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-2.5 text-sm"
            >
              {[1, 2, 4, 6, 9].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? 'Original (1)' : `${n} per sheet`}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">
              Page Range
            </label>
            <input
              type="text"
              value={settings.pageRange}
              onChange={(e) =>
                setSettings({ ...settings, pageRange: e.target.value })
              }
              placeholder="ALL or 1-3,5"
              className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">
              Copies
            </label>
            <input
              type="number"
              min={1}
              max={100}
              value={settings.copies}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  copies: Math.max(1, Number(e.target.value) || 1),
                })
              }
              className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="text-xs text-slate-600">
            {estimatedNormal && (
              <span>
                Est. 1-page rate:{' '}
                <strong>{formatPaiseToInr(estimatedNormal.totalPaise)}</strong>{' '}
                · Charged: <strong className="text-emerald-700">₹0.00 (Admin)</strong>
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={!file || submitting}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Printer className="h-4 w-4" />
            )}
            <span>Send Free Print to Queue</span>
          </button>
        </div>
      </form>
    </div>
  );
}
