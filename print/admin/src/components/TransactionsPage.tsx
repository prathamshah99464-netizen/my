import { useEffect, useState } from 'react';
import { Download, RefreshCw, Search, Undo2 } from 'lucide-react';
import { formatPaiseToInr, formatUtcToIst, type AdminRole } from '@pratham/shared';
import { adminFetch } from '../api';

interface TxnRow {
  id: string;
  transactionId: string;
  type: string;
  amountPaid: number;
  status: string;
  method: string | null;
  paidAt: string | null;
  createdAt: string;
  order: { id: string; shortCode: string; fileName: string };
  printer: { id: string; name: string };
}

interface TxnResponse {
  items: TxnRow[];
  summary: {
    todayPaise: number;
    weekPaise: number;
    monthPaise: number;
    successCount: number;
    refundedPaise: number;
    freeCount: number;
  };
  dailySettlement: Array<{ date: string; totalPaise: number; count: number }>;
}

export function TransactionsPage({ role }: { role: AdminRole }) {
  const [data, setData] = useState<TxnResponse | null>(null);
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (type) params.set('type', type);
    if (status) params.set('status', status);
    const res = await adminFetch<TxnResponse>(
      `/api/admin/transactions?${params.toString()}`
    );
    setData(res);
  };

  useEffect(() => {
    load();
  }, [type, status]);

  const handleRefund = async (txnId: string) => {
    setMsg(null);
    try {
      await adminFetch(`/api/admin/transactions/${txnId}/refund`, {
        method: 'POST',
      });
      setMsg('Refund processed successfully.');
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Refund failed');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900">
            Transaction Ledger
          </h2>
          <p className="text-xs text-slate-500">
            Append-only financial record (IST). Free prints have ₹0.00 paid.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href="/api/admin/transactions/export.csv"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </a>
          <button
            type="button"
            onClick={load}
            className="rounded-xl border border-slate-200 bg-white p-2"
          >
            <RefreshCw className="h-4 w-4 text-slate-600" />
          </button>
        </div>
      </div>

      {data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] text-slate-500">Today</p>
            <p className="text-base font-black">
              {formatPaiseToInr(data.summary.todayPaise)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] text-slate-500">This Week</p>
            <p className="text-base font-black">
              {formatPaiseToInr(data.summary.weekPaise)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] text-slate-500">This Month</p>
            <p className="text-base font-black">
              {formatPaiseToInr(data.summary.monthPaise)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] text-slate-500">Paid Success</p>
            <p className="text-base font-black">{data.summary.successCount}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] text-slate-500">Refunded</p>
            <p className="text-base font-black text-amber-700">
              {formatPaiseToInr(data.summary.refundedPaise)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] text-slate-500">Free Prints</p>
            <p className="text-base font-black text-indigo-700">
              {data.summary.freeCount}
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <div className="flex flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="Search Transaction ID or Order #..."
            className="h-10 w-full text-sm focus:outline-none"
          />
        </div>
        <select
          value={type}
          onChange={(e) => setType(e.target.value)}
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
        >
          <option value="">All Types</option>
          <option value="PAID">PAID</option>
          <option value="ADMIN_FREE">ADMIN_FREE</option>
        </select>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
        >
          <option value="">All Statuses</option>
          {['SUCCESS', 'INITIATED', 'FAILED', 'REFUNDED', 'AMOUNT_MISMATCH'].map(
            (s) => (
              <option key={s} value={s}>
                {s}
              </option>
            )
          )}
        </select>
        <button
          type="button"
          onClick={load}
          className="h-10 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white"
        >
          Filter
        </button>
      </div>

      {msg && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800">
          {msg}
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2.5">Transaction ID</th>
              <th className="px-3 py-2.5">Order</th>
              <th className="px-3 py-2.5">Amount</th>
              <th className="px-3 py-2.5">Date & Time (IST)</th>
              <th className="px-3 py-2.5">Method</th>
              <th className="px-3 py-2.5">Type</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Printer</th>
              {role === 'OWNER' && <th className="px-3 py-2.5">Refund</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data?.items.map((t) => (
              <tr key={t.id} className="hover:bg-slate-50">
                <td className="px-3 py-2.5 font-mono text-[11px]">
                  {t.transactionId}
                </td>
                <td className="px-3 py-2.5 font-bold">#{t.order.shortCode}</td>
                <td className="px-3 py-2.5 font-bold">
                  {formatPaiseToInr(t.amountPaid)}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                  {formatUtcToIst(t.paidAt ?? t.createdAt)}
                </td>
                <td className="px-3 py-2.5 uppercase">{t.method ?? '—'}</td>
                <td className="px-3 py-2.5">{t.type}</td>
                <td className="px-3 py-2.5 font-bold">{t.status}</td>
                <td className="px-3 py-2.5">{t.printer.name}</td>
                {role === 'OWNER' && (
                  <td className="px-3 py-2.5">
                    {t.type === 'PAID' && t.status === 'SUCCESS' && (
                      <button
                        type="button"
                        onClick={() => handleRefund(t.id)}
                        className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
                      >
                        <Undo2 className="h-3 w-3" />
                        <span>Refund</span>
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Daily Settlement */}
      {data && data.dailySettlement.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-bold text-slate-900">
            Daily Settlement Summary (Razorpay Payout Reconciliation)
          </h3>
          <div className="mt-2 grid gap-2 sm:grid-cols-4">
            {data.dailySettlement.slice(0, 8).map((d) => (
              <div
                key={d.date}
                className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs"
              >
                <span className="font-semibold text-slate-700">{d.date}</span>
                <span className="font-bold text-slate-900">
                  {formatPaiseToInr(d.totalPaise)} ({d.count})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
