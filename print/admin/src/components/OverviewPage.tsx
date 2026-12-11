import { useEffect, useState } from 'react';
import {
  Activity,
  IndianRupee,
  Printer,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { formatPaiseToInr, formatUtcToIst } from '@pratham/shared';
import { adminFetch } from '../api';

interface ReportSummary {
  range: string;
  totalRevenuePaise: number;
  paidOrdersCount: number;
  freeOrdersCount: number;
  failedOrdersCount: number;
  totalSheets: number;
  chart: Array<{ date: string; revenuePaise: number }>;
}

interface PrinterRow {
  id: string;
  name: string;
  token: string;
  status: string;
  lastHeartbeat: string | null;
  agentVersion: string | null;
  _count: { orders: number };
}

export function OverviewPage() {
  const [range, setRange] = useState<'today' | 'week' | 'month'>('week');
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [printers, setPrinters] = useState<PrinterRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const [rep, pr] = await Promise.all([
        adminFetch<ReportSummary>(`/api/admin/reports/summary?range=${range}`),
        adminFetch<{ printers: PrinterRow[] }>('/api/admin/printers'),
      ]);
      setSummary(rep);
      setPrinters(pr.printers);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [range]);

  const maxChart = Math.max(
    1,
    ...(summary?.chart.map((c) => c.revenuePaise) ?? [1])
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900">
            Dashboard & Revenue
          </h2>
          <p className="text-xs text-slate-500">
            Paid revenue only (Admin Free prints are excluded from revenue)
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(['today', 'week', 'month'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold capitalize ${
                range === r
                  ? 'bg-blue-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-700'
              }`}
            >
              {r}
            </button>
          ))}
          <button
            type="button"
            onClick={load}
            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {summary && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                <IndianRupee className="h-4 w-4 text-emerald-600" />
                <span>Paid Revenue</span>
              </div>
              <p className="mt-2 text-2xl font-black text-slate-900">
                {formatPaiseToInr(summary.totalRevenuePaise)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {summary.paidOrdersCount} paid orders
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                <Printer className="h-4 w-4 text-blue-600" />
                <span>Total Sheets</span>
              </div>
              <p className="mt-2 text-2xl font-black text-slate-900">
                {summary.totalSheets}
              </p>
              <p className="mt-1 text-xs text-slate-500">Paid + Free combined</p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                <Activity className="h-4 w-4 text-indigo-600" />
                <span>Admin Free Prints</span>
              </div>
              <p className="mt-2 text-2xl font-black text-slate-900">
                {summary.freeOrdersCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">₹0.00 revenue</p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                <span>Failed Jobs</span>
              </div>
              <p className="mt-2 text-2xl font-black text-slate-900">
                {summary.failedOrdersCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">Needs attention</p>
            </div>
          </div>

          {/* Revenue Bar Chart */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-bold text-slate-900">
              Daily Paid Revenue ({range})
            </h3>
            {summary.chart.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">
                No paid transactions in this period yet.
              </p>
            ) : (
              <div className="mt-4 flex h-40 items-end gap-3 overflow-x-auto pb-2">
                {summary.chart.map((bar) => {
                  const pct = Math.max(
                    8,
                    Math.round((bar.revenuePaise / maxChart) * 100)
                  );
                  return (
                    <div
                      key={bar.date}
                      className="flex min-w-14 flex-1 flex-col items-center justify-end"
                    >
                      <span className="mb-1 text-[10px] font-bold text-slate-700">
                        {formatPaiseToInr(bar.revenuePaise)}
                      </span>
                      <div
                        className="w-8 rounded-t-lg bg-blue-600"
                        style={{ height: `${pct}%` }}
                      />
                      <span className="mt-1.5 text-[10px] text-slate-500">
                        {bar.date.slice(5)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* Printer Health Panel */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-bold text-slate-900">
          Printer Health & Live Queue
        </h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {printers.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between rounded-xl border border-slate-200 p-3.5"
            >
              <div>
                <p className="text-sm font-bold text-slate-900">{p.name}</p>
                <p className="text-xs text-slate-500">
                  Queue: {p._count.orders} · Agent v{p.agentVersion ?? '—'}
                </p>
                <p className="text-[11px] text-slate-400">
                  Heartbeat:{' '}
                  {p.lastHeartbeat ? formatUtcToIst(p.lastHeartbeat) : 'Never'}
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                  p.status === 'ONLINE'
                    ? 'bg-emerald-50 text-emerald-700'
                    : p.status === 'OUT_OF_PAPER'
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-rose-50 text-rose-700'
                }`}
              >
                {p.status}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
