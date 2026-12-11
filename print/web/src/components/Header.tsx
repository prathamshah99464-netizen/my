import { Lock, Printer, Languages } from 'lucide-react';
import type { PrinterInfo } from '@pratham/shared';
import { TRANSLATIONS, type Lang } from '../i18n';

interface HeaderProps {
  printer: PrinterInfo;
  lang: Lang;
  onToggleLang: () => void;
}

export function Header({ printer, lang, onToggleLang }: HeaderProps) {
  const t = TRANSLATIONS[lang];

  const getStatusBadge = () => {
    if (!printer.shopOpen) {
      return {
        label: t.shopClosed,
        classes: 'bg-slate-100 text-slate-700 border-slate-200',
        dot: 'bg-slate-400',
      };
    }
    if (printer.status === 'ONLINE') {
      return {
        label: t.online,
        classes: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        dot: 'bg-emerald-500',
      };
    }
    if (printer.status === 'OUT_OF_PAPER') {
      return {
        label: t.outOfPaper,
        classes: 'bg-amber-50 text-amber-800 border-amber-200',
        dot: 'bg-amber-500',
      };
    }
    return {
      label: t.offline,
      classes: 'bg-rose-50 text-rose-700 border-rose-200',
      dot: 'bg-rose-500',
    };
  };

  const status = getStatusBadge();

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-md items-center justify-between px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm shadow-blue-600/20">
            <Printer className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="truncate text-sm font-bold text-slate-900">
                {printer.name}
              </h1>
            </div>
            <div className="flex items-center gap-1 text-xs text-slate-500">
              <Lock className="h-3 w-3 shrink-0 text-blue-600" />
              <span className="truncate">
                {t.brandName} · {t.securePrintOrder}
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${status.classes}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />
            {status.label}
          </span>

          <button
            type="button"
            onClick={onToggleLang}
            aria-label="Toggle language"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-700 active:bg-slate-100"
          >
            <Languages className="h-3.5 w-3.5 text-blue-600" />
            <span>{lang === 'en' ? 'हिं' : 'EN'}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
