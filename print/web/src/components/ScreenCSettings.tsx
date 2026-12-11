import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Loader2,
  Minus,
  Plus,
  AlertCircle,
} from 'lucide-react';
import {
  calculatePrintPrice,
  formatPaiseToInr,
  parsePageRange,
  type ColorMode,
  type NupLayout,
  type Orientation,
  type PaperSize,
  type PrinterInfo,
  type PrintSettings,
  type PrintStyle,
  type ScalingMode,
} from '@pratham/shared';
import { TRANSLATIONS, type Lang } from '../i18n';
import {
  createPaymentOrder,
  saveOrderSettings,
  type CreatePaymentOrderResponse,
  type UploadedOrderResponse,
} from '../api';

interface ScreenCSettingsProps {
  printer: PrinterInfo;
  lang: Lang;
  document: UploadedOrderResponse;
  settings: PrintSettings;
  onChangeSettings: (next: PrintSettings) => void;
  onProceedToPayment: (paymentOrder: CreatePaymentOrderResponse) => void;
  onBack: () => void;
}

export function ScreenCSettings({
  printer,
  lang,
  document,
  settings,
  onChangeSettings,
  onProceedToPayment,
  onBack,
}: ScreenCSettingsProps) {
  const t = TRANSLATIONS[lang];
  const [rangeMode, setRangeMode] = useState<'ALL' | 'CUSTOM'>(
    settings.pageRange === 'ALL' ? 'ALL' : 'CUSTOM'
  );
  const [customRangeInput, setCustomRangeInput] = useState(
    settings.pageRange === 'ALL' ? `1-${document.pageCount}` : settings.pageRange
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rangeValidation = useMemo(() => {
    const value = rangeMode === 'ALL' ? 'ALL' : customRangeInput;
    return parsePageRange(value, document.pageCount);
  }, [rangeMode, customRangeInput, document.pageCount]);

  const effectiveSettings = useMemo<PrintSettings>(
    () => ({
      ...settings,
      pageRange: rangeMode === 'ALL' ? 'ALL' : customRangeInput,
    }),
    [settings, rangeMode, customRangeInput]
  );

  const priceBreakdown = useMemo(() => {
    if (!rangeValidation.valid) return null;
    try {
      return calculatePrintPrice({
        documentPages: document.pageCount,
        settings: effectiveSettings,
        rules: printer.pricing,
      });
    } catch {
      return null;
    }
  }, [rangeValidation.valid, document.pageCount, effectiveSettings, printer.pricing]);

  const update = <K extends keyof PrintSettings>(key: K, val: PrintSettings[K]) => {
    setError(null);
    onChangeSettings({ ...settings, [key]: val });
  };

  const handleConfirmPay = async () => {
    if (!priceBreakdown || submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      await saveOrderSettings(document.orderId, effectiveSettings);
      const paymentOrder = await createPaymentOrder(document.orderId);
      onProceedToPayment(paymentOrder);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create order');
    } finally {
      setSubmitting(false);
    }
  };

  const sheetWord =
    priceBreakdown && priceBreakdown.totalSheets === 1 ? t.sheet : t.sheets;
  const breakdownSummary = priceBreakdown
    ? `${priceBreakdown.totalSheets} ${sheetWord} × ${
        settings.colorMode === 'BW' ? t.bw : t.color
      } × ${settings.printStyle === 'SINGLE' ? t.singleSided : t.doubleSided}`
    : '';

  return (
    <div className="pb-28">
      <div className="mb-4 flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-10 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 active:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t.back}</span>
        </button>
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-900">{t.settingsTitle}</h2>
          <p className="truncate text-xs text-slate-500">
            {document.fileName} ({document.pageCount}{' '}
            {document.pageCount === 1 ? t.pageDetected : t.pagesDetected})
          </p>
        </div>
      </div>

      {error && (
        <div className="mb-3.5 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      <div className="space-y-3.5">
        {/* Color Mode */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
            {t.colorMode}
          </h3>
          <div className="mt-2.5 grid grid-cols-2 gap-2.5">
            {(['BW', 'COLOR'] as ColorMode[]).map((mode) => {
              const active = settings.colorMode === mode;
              const rate =
                mode === 'BW'
                  ? printer.pricing.bwPerSidePaise
                  : printer.pricing.colorPerSidePaise;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => update('colorMode', mode)}
                  className={`flex min-h-14 flex-col items-start justify-center rounded-xl border px-3.5 py-2.5 text-left transition ${
                    active
                      ? 'border-blue-600 bg-blue-50/80 ring-1 ring-blue-600'
                      : 'border-slate-200 bg-white active:bg-slate-50'
                  }`}
                >
                  <span className="text-sm font-bold text-slate-900">
                    {mode === 'BW' ? t.bw : t.color}
                  </span>
                  <span className="text-xs text-slate-500">
                    {formatPaiseToInr(rate)} / side
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Print Style */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
            {t.printStyle}
          </h3>
          <div className="mt-2.5 grid grid-cols-2 gap-2.5">
            {(['SINGLE', 'DOUBLE'] as PrintStyle[]).map((style) => {
              const active = settings.printStyle === style;
              return (
                <button
                  key={style}
                  type="button"
                  onClick={() => update('printStyle', style)}
                  className={`flex min-h-14 flex-col items-start justify-center rounded-xl border px-3.5 py-2.5 text-left transition ${
                    active
                      ? 'border-blue-600 bg-blue-50/80 ring-1 ring-blue-600'
                      : 'border-slate-200 bg-white active:bg-slate-50'
                  }`}
                >
                  <span className="text-sm font-bold text-slate-900">
                    {style === 'SINGLE' ? t.singleSided : t.doubleSided}
                  </span>
                  {style === 'DOUBLE' && (
                    <span className="text-[11px] text-slate-500">
                      {t.duplexHint}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Paper & Orientation */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
            {t.paperAndOrientation}
          </h3>

          <p className="mt-2.5 text-xs font-medium text-slate-600">
            {t.paperSize}
          </p>
          <div className="mt-1.5 grid grid-cols-3 gap-2">
            {(['A4', 'A3', 'LETTER'] as PaperSize[]).map((paper) => {
              const supported = printer.supportedPaperSizes.includes(paper);
              const active = settings.paperSize === paper;
              return (
                <button
                  key={paper}
                  type="button"
                  disabled={!supported}
                  onClick={() => update('paperSize', paper)}
                  className={`min-h-11 rounded-xl border px-3 text-sm font-semibold transition ${
                    active
                      ? 'border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600'
                      : 'border-slate-200 bg-white text-slate-700'
                  } disabled:opacity-40`}
                >
                  {paper}
                </button>
              );
            })}
          </div>

          <p className="mt-3 text-xs font-medium text-slate-600">
            {t.orientation}
          </p>
          <div className="mt-1.5 grid grid-cols-3 gap-2">
            {(
              [
                ['AUTO', t.auto],
                ['PORTRAIT', t.portrait],
                ['LANDSCAPE', t.landscape],
              ] as [Orientation, string][]
            ).map(([val, label]) => {
              const active = settings.orientation === val;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => update('orientation', val)}
                  className={`min-h-11 rounded-xl border px-2 text-xs font-semibold transition ${
                    active
                      ? 'border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Scaling */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
            {t.scaling}
          </h3>
          <div className="mt-2.5 grid grid-cols-3 gap-2">
            {(
              [
                ['FIT', t.fitToPage],
                ['ACTUAL', t.actualSize],
                ['FILL', t.fillPage],
              ] as [ScalingMode, string][]
            ).map(([val, label]) => {
              const active = settings.scaling === val;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => update('scaling', val)}
                  className={`min-h-11 rounded-xl border px-2 text-xs font-semibold transition ${
                    active
                      ? 'border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Photo Collage / Pages per sheet (n-up) */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
            {t.photoCollage}
          </h3>
          <div className="mt-2.5 grid grid-cols-5 gap-1.5">
            {([1, 2, 4, 6, 9] as NupLayout[]).map((nupVal) => {
              const active = settings.nup === nupVal;
              return (
                <button
                  key={nupVal}
                  type="button"
                  onClick={() => update('nup', nupVal)}
                  className={`flex min-h-11 flex-col items-center justify-center rounded-xl border px-1 text-xs font-bold transition ${
                    active
                      ? 'border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <span>{nupVal === 1 ? '1' : nupVal}</span>
                  <span className="text-[10px] font-normal text-slate-500">
                    {nupVal === 1 ? 'Orig' : 'up'}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Page Range */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
            {t.pageRange}
          </h3>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setRangeMode('ALL');
                update('pageRange', 'ALL');
              }}
              className={`min-h-11 rounded-xl border px-3 text-sm font-semibold ${
                rangeMode === 'ALL'
                  ? 'border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600'
                  : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              {t.allPages} (1–{document.pageCount})
            </button>
            <button
              type="button"
              onClick={() => {
                setRangeMode('CUSTOM');
                update('pageRange', customRangeInput);
              }}
              className={`min-h-11 rounded-xl border px-3 text-sm font-semibold ${
                rangeMode === 'CUSTOM'
                  ? 'border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600'
                  : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              {t.customPages}
            </button>
          </div>

          {rangeMode === 'CUSTOM' && (
            <div className="mt-3">
              <input
                type="text"
                value={customRangeInput}
                onChange={(e) => {
                  setCustomRangeInput(e.target.value);
                  update('pageRange', e.target.value);
                }}
                placeholder={t.pageRangePlaceholder}
                className="h-11 w-full rounded-xl border border-slate-300 px-3 text-sm font-medium text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
              {!rangeValidation.valid && (
                <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-rose-600">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{rangeValidation.error}</span>
                </p>
              )}
            </div>
          )}
        </section>

        {/* Copies Stepper */}
        <section className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div>
            <h3 className="text-sm font-bold text-slate-900">{t.copies}</h3>
            <p className="text-xs text-slate-500">Max {printer.maxCopies}</p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Decrease copies"
              onClick={() =>
                update('copies', Math.max(1, settings.copies - 1))
              }
              disabled={settings.copies <= 1}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 active:bg-slate-100 disabled:opacity-40"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="w-8 text-center text-base font-bold text-slate-900">
              {settings.copies}
            </span>
            <button
              type="button"
              aria-label="Increase copies"
              onClick={() =>
                update(
                  'copies',
                  Math.min(printer.maxCopies, settings.copies + 1)
                )
              }
              disabled={settings.copies >= printer.maxCopies}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 active:bg-slate-100 disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </section>
      </div>

      {/* Sticky Bottom Bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-md items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500">
              {t.estimatedPrice}
            </p>
            <p className="text-xl font-extrabold text-slate-900">
              {priceBreakdown
                ? formatPaiseToInr(priceBreakdown.totalPaise)
                : '—'}
            </p>
            {breakdownSummary && (
              <p className="truncate text-[11px] text-slate-500">
                {breakdownSummary}
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={!priceBreakdown || submitting}
            onClick={handleConfirmPay}
            className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-md shadow-blue-600/20 active:bg-blue-700 disabled:opacity-50"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{t.sending}</span>
              </>
            ) : (
              <span>{t.confirmAndPay}</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
