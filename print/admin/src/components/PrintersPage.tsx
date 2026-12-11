import { useEffect, useState } from 'react';
import { FileDown, KeyRound, Plus, Printer } from 'lucide-react';
import { formatUtcToIst, type AdminRole } from '@pratham/shared';
import { adminFetch } from '../api';

interface PrinterItem {
  id: string;
  name: string;
  token: string;
  status: string;
  lastHeartbeat: string | null;
  agentVersion: string | null;
}

export function PrintersPage({ role }: { role: AdminRole }) {
  const [printers, setPrinters] = useState<PrinterItem[]>([]);
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [qrBaseUrl, setQrBaseUrl] = useState('');
  const [pairingInfo, setPairingInfo] = useState<{
    printerName: string;
    code: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const res = await adminFetch<{ printers: PrinterItem[] }>('/api/admin/printers');
    setPrinters(res.printers);
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await adminFetch('/api/admin/printers', {
        method: 'POST',
        body: JSON.stringify({ name, token }),
      });
      setName('');
      setToken('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create printer');
    }
  };

  const handleGeneratePairing = async (p: PrinterItem) => {
    const res = await adminFetch<{ pairingCode: string }>(
      `/api/admin/printers/${p.id}/pairing-code`,
      { method: 'POST' }
    );
    setPairingInfo({ printerName: p.name, code: res.pairingCode });
  };

  const handleDownloadPoster = async (p: PrinterItem) => {
    setError(null);
    try {
      const qs = qrBaseUrl.trim()
        ? `?baseUrl=${encodeURIComponent(qrBaseUrl.trim())}`
        : '';
      const res = await fetch(`/api/admin/printers/${p.id}/poster.pdf${qs}`, {
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Failed to generate poster PDF');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `poster-${p.token}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Poster download failed');
    }
  };

  const baseQuery = qrBaseUrl.trim()
    ? `?baseUrl=${encodeURIComponent(qrBaseUrl.trim())}`
    : '';

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-extrabold text-slate-900">
          Printers, QR Posters & Agent Pairing
        </h2>
        <p className="text-xs text-slate-500">
          Scan the QR code from your phone (auto-uses your LAN IP in dev, or
          enter your ngrok / Cloudflare / production domain below).
        </p>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <label className="block text-xs font-bold text-slate-700">
          Customer App Base URL for QR Code (optional override)
        </label>
        <input
          type="url"
          value={qrBaseUrl}
          onChange={(e) => setQrBaseUrl(e.target.value)}
          placeholder="Auto-detected LAN IP (e.g. http://192.168.1.10:5173 or https://your-tunnel.trycloudflare.com)"
          className="mt-1.5 h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
        />
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
          {error}
        </div>
      )}

      {pairingInfo && (
        <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
          <p className="font-bold">
            One-Time Pairing Code for {pairingInfo.printerName}:
          </p>
          <p className="mt-1 font-mono text-2xl font-black tracking-wider text-blue-700">
            {pairingInfo.code}
          </p>
          <p className="mt-1 text-xs text-blue-700">
            Enter this in the Windows Print Agent within 24 hours.
          </p>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {printers.map((p) => (
          <div
            key={p.id}
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                  <Printer className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{p.name}</h3>
                  <p className="font-mono text-[11px] text-slate-500">
                    /p/{p.token}
                  </p>
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  p.status === 'ONLINE'
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-rose-50 text-rose-700'
                }`}
              >
                {p.status}
              </span>
            </div>

            <div className="mt-3 flex items-center gap-4">
              <img
                src={`/api/admin/printers/${p.id}/qr.png${baseQuery}`}
                alt={`QR for ${p.name}`}
                className="h-24 w-24 rounded-xl border border-slate-200 bg-white p-1"
              />
              <div className="text-[11px] text-slate-500">
                <p>
                  Last heartbeat:{' '}
                  {p.lastHeartbeat ? formatUtcToIst(p.lastHeartbeat) : 'Never'}
                </p>
                <p className="mt-1">
                  Scan with phone camera to test{' '}
                  <span className="font-mono font-semibold">/p/{p.token}</span>
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleDownloadPoster(p)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700"
              >
                <FileDown className="h-3.5 w-3.5" />
                <span>Download QR Poster PDF</span>
              </button>

              {role === 'OWNER' && (
                <button
                  type="button"
                  onClick={() => handleGeneratePairing(p)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>New Pairing Code</span>
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {role === 'OWNER' && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-slate-200 bg-white p-4"
        >
          <h3 className="text-sm font-bold text-slate-900">Add New Printer</h3>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Printer Name (e.g. Library Printer)"
              className="h-10 flex-1 rounded-xl border border-slate-300 px-3 text-sm"
            />
            <input
              type="text"
              required
              value={token}
              onChange={(e) => setToken(e.target.value.toLowerCase())}
              placeholder="QR token (e.g. library-1)"
              className="h-10 flex-1 rounded-xl border border-slate-300 px-3 text-sm"
            />
            <button
              type="submit"
              className="inline-flex h-10 items-center gap-1 rounded-xl bg-slate-900 px-4 text-xs font-bold text-white"
            >
              <Plus className="h-4 w-4" />
              <span>Add Printer</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
