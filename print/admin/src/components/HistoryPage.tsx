import { useEffect, useState } from 'react';
import { Download, RotateCcw, Search, XCircle, Eye } from 'lucide-react';
import { formatPaiseToInr, formatUtcToIst } from '@pratham/shared';
import { adminFetch } from '../api';

interface HistoryItem {
  id: string;
  shortCode: string;
  createdAt: string;
  source: string;
  fileName: string;
  pageCount: number;
  totalSheets: number;
  settingsJson: {
    colorMode?: string;
    printStyle?: string;
    paperSize?: string;
    copies?: number;
  };
  amountPaid: number;
  status: string;
  failureReason: string | null;
  note: string | null;
  statusTimeline: Array<{ status: string; at: string; note?: string }>;
  printer: { id: string; name: string };
  printedByAdmin: { name: string } | null;
  transactions: Array<{ id: string; transactionId: string; status: string }>;
}

interface HistoryResponse {
  items: HistoryItem[];
  total: number;
  summary: {
    totalJobs: number;
    totalPagesPrinted: number;
    bwCount: number;
    colorCount: number;
    failedCount: number;
    freePages: number;
    paidPages: number;
  };
}

export function HistoryPage() {
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [q, setQ] = useState('');
  const [source, setSource] = useState('');
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<HistoryItem | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (source) params.set('source', source);
    if (status) params.set('status', status);
    const res = await adminFetch<HistoryResponse>(
      `/api/admin/history?${params.toString()}`
    );
    setData(res);
  };

  useEffect(() => {
    load();
  }, [source, status]);

  const handleReprint = async (orderId: string) => {
    setMsg(null);
    try {
      await adminFetch(`/api/admin/history/${orderId}/reprint`, {
        method: 'POST',
      });
      setMsg('Reprint queued!');
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Reprint failed');
    }
  };

  const handleCancel = async (orderId: string) => {
    setMsg(null);
    try {
      await adminFetch(`/api/admin/history/${orderId}/cancel`, {
        method: 'POST',
      });
      setMsg('Order cancelled.');
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Cancel failed');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900">
            Printer History
          </h2>
          <p className="text-xs text-slate-500">
            Metadata only — document files are deleted after printing (IST times)
          </p>
        </div>
        <a
          href="/api/admin/history/export.csv"
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Export CSV</span>
        </a>
      </div>

      {data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] font-semibold text-slate-500">Total Jobs</p>
            <p className="text-lg font-black">{data.summary.totalJobs}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] font-semibold text-slate-500">
              Sheets (Paid / Free)
            </p>
            <p className="text-lg font-black">
              {data.summary.paidPages} / {data.summary.freePages}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] font-semibold text-slate-500">
              B&W / Color
            </p>
            <p className="text-lg font-black">
              {data.summary.bwCount} / {data.summary.colorCount}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] font-semibold text-slate-500">Failed</p>
            <p className="text-lg font-black text-rose-600">
              {data.summary.failedCount}
            </p>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <div className="flex flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="Search Order #, filename, or Txn ID..."
            className="h-10 w-full text-sm focus:outline-none"
          />
        </div>
        <select
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
        >
          <option value="">All Sources</option>
          <option value="CUSTOMER">Customer</option>
          <option value="ADMIN_FREE">Admin Free</option>
        </select>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
        >
          <option value="">All Statuses</option>
          {['QUEUED', 'PRINTING', 'PRINTED', 'FAILED', 'CANCELLED', 'REFUNDED'].map(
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
          Search
        </button>
      </div>

      {msg && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800">
          {msg}
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2.5">Order</th>
              <th className="px-3 py-2.5">Date & Time (IST)</th>
              <th className="px-3 py-2.5">Source / By</th>
              <th className="px-3 py-2.5">File</th>
              <th className="px-3 py-2.5">Specs</th>
              <th className="px-3 py-2.5">Paid</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data?.items.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50">
                <td className="px-3 py-2.5 font-bold">#{item.shortCode}</td>
                <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                  {formatUtcToIst(item.createdAt)}
                </td>
                <td className="px-3 py-2.5">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      item.source === 'ADMIN_FREE'
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {item.source === 'ADMIN_FREE'
                      ? `Free (${item.printedByAdmin?.name ?? 'Admin'})`
                      : 'Customer'}
                  </span>
                </td>
                <td className="max-w-44 truncate px-3 py-2.5 font-medium">
                  {item.fileName}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                  {item.totalSheets}sh · {item.settingsJson?.colorMode} ·{' '}
                  {item.settingsJson?.paperSize}
                </td>
                <td className="px-3 py-2.5 font-bold">
                  {formatPaiseToInr(item.amountPaid)}
                </td>
                <td className="px-3 py-2.5">
                  <span className="font-bold text-slate-800">{item.status}</span>
                  {item.failureReason && (
                    <p className="text-[10px] text-rose-600">
                      {item.failureReason}
                    </p>
                  )}
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelected(item)}
                      title="Details"
                      className="rounded border border-slate-200 p-1 hover:bg-slate-100"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReprint(item.id)}
                      title="Reprint"
                      className="rounded border border-slate-200 p-1 hover:bg-slate-100"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                    {item.status === 'QUEUED' && (
                      <button
                        type="button"
                        onClick={() => handleCancel(item.id)}
                        title="Cancel"
                        className="rounded border border-rose-200 p-1 text-rose-600 hover:bg-rose-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Detail Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-extrabold">
                Order #{selected.shortCode}
              </h3>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-xs font-bold text-slate-500"
              >
                Close
              </button>
            </div>
            <div className="mt-3 space-y-2 text-xs">
              <p>
                <strong>File:</strong> {selected.fileName} ({selected.pageCount}p)
              </p>
              <p>
                <strong>Printer:</strong> {selected.printer.name}
              </p>
              {selected.note && (
                <p>
                  <strong>Admin Note:</strong> {selected.note}
                </p>
              )}
              {selected.transactions[0] && (
                <p>
                  <strong>Txn Ref:</strong>{' '}
                  {selected.transactions[0].transactionId}
                </p>
              )}
              <div className="pt-2">
                <p className="font-bold text-slate-700">Timeline (IST):</p>
                <ul className="mt-1 space-y-1">
                  {selected.statusTimeline?.map((t, i) => (
                    <li key={i} className="text-slate-600">
                      <span className="font-semibold">{t.status}</span> —{' '}
                      {formatUtcToIst(t.at)}
                      {t.note ? ` (${t.note})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
