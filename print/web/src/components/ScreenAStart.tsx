import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  FileUp,
  Loader2,
  ShieldCheck,
  Sparkles,
  WifiOff,
  Clock,
} from 'lucide-react';
import type { PrinterInfo } from '@pratham/shared';
import { TRANSLATIONS, type Lang } from '../i18n';

interface ScreenAStartProps {
  printer: PrinterInfo;
  lang: Lang;
  onStart: () => void;
}

export function ScreenAStart({ printer, lang, onStart }: ScreenAStartProps) {
  const t = TRANSLATIONS[lang];
  const [loading, setLoading] = useState(false);

  const isAvailable = printer.shopOpen && printer.status === 'ONLINE';

  const handleStart = () => {
    if (!isAvailable || loading) return;
    setLoading(true);
    setTimeout(() => {
      setLoading(false);
      onStart();
    }, 450);
  };

  return (
    <div className="space-y-4">
      {!isAvailable ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
              {!printer.shopOpen ? (
                <Clock className="h-6 w-6" />
              ) : printer.status === 'OUT_OF_PAPER' ? (
                <AlertTriangle className="h-6 w-6 text-amber-600" />
              ) : (
                <WifiOff className="h-6 w-6" />
              )}
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {!printer.shopOpen
                  ? t.shopClosedTitle
                  : printer.status === 'OUT_OF_PAPER'
                    ? t.outOfPaperTitle
                    : t.printerOfflineTitle}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">
                {!printer.shopOpen
                  ? t.shopClosedBody
                  : printer.status === 'OUT_OF_PAPER'
                    ? t.outOfPaperBody
                    : t.printerOfflineBody}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-blue-100 bg-white p-5 shadow-sm">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
            <Sparkles className="h-3.5 w-3.5" />
            <span>{t.noLoginBadge}</span>
          </div>

          <h2 className="mt-3 text-xl font-bold tracking-tight text-slate-900">
            {t.startCardTitle}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
            {t.startCardSubtitle}
          </p>

          <button
            type="button"
            onClick={handleStart}
            disabled={loading}
            className="mt-5 flex min-h-14 w-full items-center justify-center gap-2.5 rounded-xl bg-blue-600 px-5 py-3.5 text-base font-semibold text-white shadow-md shadow-blue-600/20 transition active:scale-[0.99] active:bg-blue-700 disabled:opacity-80"
          >
            {loading ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>{t.openingUpload}</span>
              </>
            ) : (
              <>
                <FileUp className="h-5 w-5" />
                <span>{t.startButton}</span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>

          <div className="mt-4 flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{t.autoDeleteNote}</span>
          </div>
        </div>
      )}

      {/* Quick pricing info card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between text-xs font-medium text-slate-500">
          <span>{t.bw}</span>
          <span className="font-bold text-slate-900">
            ₹{(printer.pricing.bwPerSidePaise / 100).toFixed(2)} / side
          </span>
        </div>
        <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-xs font-medium text-slate-500">
          <span>{t.color}</span>
          <span className="font-bold text-slate-900">
            ₹{(printer.pricing.colorPerSidePaise / 100).toFixed(2)} / side
          </span>
        </div>
      </div>
    </div>
  );
}
