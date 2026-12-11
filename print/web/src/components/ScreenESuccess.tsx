import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Printer,
  RotateCcw,
  AlertCircle,
} from 'lucide-react';
import { io } from 'socket.io-client';
import { formatPaiseToInr } from '@pratham/shared';
import { fetchOrderStatus, type OrderStatusResponse } from '../api';
import { TRANSLATIONS, type Lang } from '../i18n';

interface ScreenESuccessProps {
  lang: Lang;
  orderId: string;
  onPrintAnother: () => void;
}

export function ScreenESuccess({
  lang,
  orderId,
  onPrintAnother,
}: ScreenESuccessProps) {
  const t = TRANSLATIONS[lang];
  const [order, setOrder] = useState<OrderStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const data = await fetchOrderStatus(orderId);
        if (active) setOrder(data);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load order');
        }
      }
    };

    load();

    // Realtime Socket.IO subscription + polling fallback
    const socket = io({ path: '/socket.io', transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      socket.emit('order:subscribe', orderId);
    });
    socket.on('order:status', (payload: { orderId: string; status: string }) => {
      if (payload.orderId === orderId) {
        load();
      }
    });

    const poll = setInterval(load, 5000);

    return () => {
      active = false;
      clearInterval(poll);
      socket.disconnect();
    };
  }, [orderId]);

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-white p-5 text-center shadow-sm">
        <AlertCircle className="mx-auto h-8 w-8 text-rose-600" />
        <p className="mt-2 text-sm text-slate-700">{error}</p>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="flex flex-col items-center justify-center py-14 text-slate-500">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    );
  }

  const steps = ['QUEUED', 'PRINTING', 'PRINTED'];
  const currentIdx = steps.indexOf(order.status);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-emerald-200 bg-white p-5 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
          <CheckCircle2 className="h-9 w-9" />
        </div>
        <h2 className="mt-3 text-xl font-extrabold text-slate-900">
          {t.orderSuccessTitle}
        </h2>
        <p className="mt-1 text-sm text-slate-600">{t.orderSuccessSubtitle}</p>

        <div className="mt-4 inline-flex items-center gap-2 rounded-xl bg-blue-50 px-4 py-2 text-blue-800">
          <span className="text-xs font-semibold uppercase tracking-wide">
            {t.orderIdLabel}
          </span>
          <span className="text-lg font-black">#{order.shortCode}</span>
        </div>
      </div>

      {/* Live Print Status */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
            {t.liveStatusLabel}
          </span>
          <span className="inline-flex items-center gap-1 text-xs font-bold text-blue-600">
            <Printer className="h-3.5 w-3.5" />
            {order.status}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2">
          {[
            { key: 'QUEUED', label: t.statusQueued },
            { key: 'PRINTING', label: t.statusPrinting },
            { key: 'PRINTED', label: t.statusPrinted },
          ].map((s, idx) => {
            const done = currentIdx >= idx;
            return (
              <div
                key={s.key}
                className={`rounded-xl border px-2 py-2 text-center text-xs font-semibold ${
                  done
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-slate-200 bg-slate-50 text-slate-400'
                }`}
              >
                {s.label}
              </div>
            );
          })}
        </div>
      </div>

      {/* Invoice Summary */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
          {t.invoiceSummary}
        </h3>
        <dl className="mt-3 space-y-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-slate-500">{t.colorMode}</dt>
            <dd className="font-semibold text-slate-900">
              {order.settings.colorMode === 'BW' ? t.bw : t.color}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">{t.printStyle}</dt>
            <dd className="font-semibold text-slate-900">
              {order.settings.printStyle === 'SINGLE'
                ? t.singleSided
                : t.doubleSided}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">{t.orientation}</dt>
            <dd className="font-semibold text-slate-900">
              {order.settings.orientation}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">{t.paperSize}</dt>
            <dd className="font-semibold text-slate-900">
              {order.settings.paperSize}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">{t.photoCollage}</dt>
            <dd className="font-semibold text-slate-900">
              {order.settings.nup === 1
                ? t.original1
                : `${order.settings.nup} ${t.perSheet}`}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">{t.copies}</dt>
            <dd className="font-semibold text-slate-900">
              {order.settings.copies}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">{t.totalPagesLabel}</dt>
            <dd className="font-semibold text-slate-900">
              {order.pageCount} ({order.totalSheets} {t.sheets})
            </dd>
          </div>
          <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-extrabold text-slate-900">
            <dt>{t.totalPaidLabel}</dt>
            <dd>{formatPaiseToInr(order.amountPaid || order.amount)}</dd>
          </div>
        </dl>
      </div>

      <button
        type="button"
        onClick={onPrintAnother}
        className="flex min-h-13 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-md shadow-blue-600/20 active:bg-blue-700"
      >
        <RotateCcw className="h-4 w-4" />
        <span>{t.printAnother}</span>
      </button>
    </div>
  );
}
