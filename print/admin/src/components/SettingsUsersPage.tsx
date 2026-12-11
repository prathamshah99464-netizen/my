import { useEffect, useState } from 'react';
import { Save, UserPlus } from 'lucide-react';
import { adminFetch } from '../api';

interface ShopSettings {
  id: string;
  isOpen: boolean;
  maxFileSizeMb: number;
  maxCopies: number;
  pricingConfigs: Array<{
    bwPerSidePaise: number;
    colorPerSidePaise: number;
    duplexDiscountBps: number;
    a3MultiplierBps: number;
    minOrderPaise: number;
    serviceFeePaise: number;
    gstBps: number;
  }>;
}

interface StaffUser {
  id: string;
  email: string;
  name: string;
  role: string;
  isActive: boolean;
  dailyFreePageLimit: number | null;
}

export function SettingsUsersPage() {
  const [shop, setShop] = useState<ShopSettings | null>(null);
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newLimit, setNewLimit] = useState('50');

  const load = async () => {
    const [s, u] = await Promise.all([
      adminFetch<{ shop: ShopSettings }>('/api/admin/settings'),
      adminFetch<{ users: StaffUser[] }>('/api/admin/users'),
    ]);
    setShop(s.shop);
    setUsers(u.users);
  };

  useEffect(() => {
    load();
  }, []);

  const pricing = shop?.pricingConfigs[0];

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shop || !pricing) return;
    await adminFetch('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        isOpen: shop.isOpen,
        maxFileSizeMb: shop.maxFileSizeMb,
        maxCopies: shop.maxCopies,
        bwPerSidePaise: pricing.bwPerSidePaise,
        colorPerSidePaise: pricing.colorPerSidePaise,
        duplexDiscountBps: pricing.duplexDiscountBps,
      }),
    });
    setMsg('Settings saved!');
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    await adminFetch('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        email: newEmail,
        name: newName,
        password: newPassword,
        role: 'STAFF',
        dailyFreePageLimit: newLimit ? Number(newLimit) : null,
      }),
    });
    setNewEmail('');
    setNewName('');
    setNewPassword('');
    setMsg('Staff account created!');
    load();
  };

  const toggleUserActive = async (u: StaffUser) => {
    await adminFetch(`/api/admin/users/${u.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !u.isActive }),
    });
    load();
  };

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-extrabold text-slate-900">
        Shop Settings & Staff Management (Owner Only)
      </h2>

      {msg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
          {msg}
        </div>
      )}

      {shop && pricing && (
        <form
          onSubmit={handleSaveSettings}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              Pricing & Shop Status
            </h3>
            <label className="flex items-center gap-2 text-xs font-bold">
              <input
                type="checkbox"
                checked={shop.isOpen}
                onChange={(e) => setShop({ ...shop, isOpen: e.target.checked })}
              />
              <span>Shop Open for Orders</span>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                B&W Rate (paise/side)
              </label>
              <input
                type="number"
                value={pricing.bwPerSidePaise}
                onChange={(e) =>
                  setShop({
                    ...shop,
                    pricingConfigs: [
                      { ...pricing, bwPerSidePaise: Number(e.target.value) },
                    ],
                  })
                }
                className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                Color Rate (paise/side)
              </label>
              <input
                type="number"
                value={pricing.colorPerSidePaise}
                onChange={(e) =>
                  setShop({
                    ...shop,
                    pricingConfigs: [
                      { ...pricing, colorPerSidePaise: Number(e.target.value) },
                    ],
                  })
                }
                className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                Max File Size (MB)
              </label>
              <input
                type="number"
                value={shop.maxFileSizeMb}
                onChange={(e) =>
                  setShop({ ...shop, maxFileSizeMb: Number(e.target.value) })
                }
                className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white"
          >
            <Save className="h-4 w-4" />
            <span>Save Settings</span>
          </button>
        </form>
      )}

      {/* Staff Accounts */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-bold text-slate-900">Admin & Staff Users</h3>
        <div className="mt-3 divide-y divide-slate-100">
          {users.map((u) => (
            <div
              key={u.id}
              className="flex items-center justify-between py-2.5 text-xs"
            >
              <div>
                <p className="font-bold text-slate-900">
                  {u.name} ({u.role})
                </p>
                <p className="text-slate-500">
                  {u.email} · Free limit:{' '}
                  {u.dailyFreePageLimit ?? 'Unlimited'} sheets/day
                </p>
              </div>
              {u.role !== 'OWNER' && (
                <button
                  type="button"
                  onClick={() => toggleUserActive(u)}
                  className={`rounded-lg px-2.5 py-1 font-bold ${
                    u.isActive
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  {u.isActive ? 'Active (Disable)' : 'Disabled (Enable)'}
                </button>
              )}
            </div>
          ))}
        </div>

        <form
          onSubmit={handleCreateUser}
          className="mt-4 grid gap-2 border-t border-slate-100 pt-4 sm:grid-cols-5"
        >
          <input
            type="text"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Staff Name"
            className="h-9 rounded-xl border border-slate-300 px-2.5 text-xs"
          />
          <input
            type="email"
            required
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder="Email"
            className="h-9 rounded-xl border border-slate-300 px-2.5 text-xs"
          />
          <input
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Password (8+ chars)"
            className="h-9 rounded-xl border border-slate-300 px-2.5 text-xs"
          />
          <input
            type="number"
            value={newLimit}
            onChange={(e) => setNewLimit(e.target.value)}
            placeholder="Daily free limit"
            className="h-9 rounded-xl border border-slate-300 px-2.5 text-xs"
          />
          <button
            type="submit"
            className="inline-flex h-9 items-center justify-center gap-1 rounded-xl bg-slate-900 px-3 text-xs font-bold text-white"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>Add Staff</span>
          </button>
        </form>
      </div>
    </div>
  );
}
