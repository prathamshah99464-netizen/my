import { useEffect, useState } from 'react';
import {
  BarChart3,
  History,
  IndianRupee,
  LogOut,
  Printer,
  QrCode,
  Settings,
  Loader2,
} from 'lucide-react';
import { getMe, logoutAdmin, type AdminUser } from './api';
import { HistoryPage } from './components/HistoryPage';
import { LoginPage } from './components/LoginPage';
import { OverviewPage } from './components/OverviewPage';
import { PrintersPage } from './components/PrintersPage';
import { PrintFreePage } from './components/PrintFreePage';
import { SettingsUsersPage } from './components/SettingsUsersPage';
import { TransactionsPage } from './components/TransactionsPage';

type Tab =
  | 'overview'
  | 'print-free'
  | 'history'
  | 'transactions'
  | 'printers'
  | 'settings';

export function App() {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [tab, setTab] = useState<Tab>('overview');

  useEffect(() => {
    getMe()
      .then((u) => setUser(u))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onLogin={(u) => {
          setUser(u);
          window.history.replaceState(null, '', '/admin');
        }}
      />
    );
  }

  const navItems: Array<{
    id: Tab;
    label: string;
    icon: typeof BarChart3;
    ownerOnly?: boolean;
  }> = [
    { id: 'overview', label: 'Overview', icon: BarChart3 },
    { id: 'print-free', label: 'Print (Free)', icon: Printer },
    { id: 'history', label: 'Printer History', icon: History },
    { id: 'transactions', label: 'Transactions', icon: IndianRupee },
    { id: 'printers', label: 'Printers & QR', icon: QrCode },
    { id: 'settings', label: 'Settings & Staff', icon: Settings, ownerOnly: true },
  ];

  const handleLogout = async () => {
    await logoutAdmin();
    setUser(null);
    window.history.replaceState(null, '', '/admin/login');
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white">
              <Printer className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-extrabold text-slate-900">
                Pratham's Home Admin
              </h1>
              <p className="text-[11px] text-slate-500">
                {user.name} ·{' '}
                <span className="font-bold text-blue-600">{user.role}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Logout</span>
          </button>
        </div>

        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 pb-2">
          {navItems
            .filter((n) => !n.ownerOnly || user.role === 'OWNER')
            .map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {tab === 'overview' && <OverviewPage />}
        {tab === 'print-free' && <PrintFreePage />}
        {tab === 'history' && <HistoryPage />}
        {tab === 'transactions' && <TransactionsPage role={user.role} />}
        {tab === 'printers' && <PrintersPage role={user.role} />}
        {tab === 'settings' && user.role === 'OWNER' && <SettingsUsersPage />}
      </main>
    </div>
  );
}
export default App;
