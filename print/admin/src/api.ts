import type { AdminRole, PrintSettings } from '@pratham/shared';

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  dailyFreePageLimit: number | null;
}

export async function adminFetch<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && !url.includes('/api/admin/auth/')) {
    const refreshRes = await fetch('/api/admin/auth/refresh', {
      method: 'POST',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      credentials: 'include',
    });
    if (refreshRes.ok) {
      res = await fetch(url, {
        ...options,
        headers,
        credentials: 'include',
      });
    }
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || `Request failed (${res.status})`);
  }
  return json as T;
}

export async function loginAdmin(email: string, password: string): Promise<AdminUser> {
  const data = await adminFetch<{ user: AdminUser }>('/api/admin/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  return data.user;
}

export async function logoutAdmin(): Promise<void> {
  await adminFetch('/api/admin/auth/logout', { method: 'POST' });
}

export async function getMe(): Promise<AdminUser> {
  const data = await adminFetch<{ user: AdminUser }>('/api/admin/auth/me');
  return data.user;
}

export async function submitAdminFreePrint(params: {
  printerId: string;
  file: File;
  settings: PrintSettings;
  note: string;
}) {
  const fd = new FormData();
  fd.append('printerId', params.printerId);
  fd.append('file', params.file);
  fd.append('settings', JSON.stringify(params.settings));
  fd.append('note', params.note);

  return adminFetch<{
    orderId: string;
    shortCode: string;
    normalPricePaise: number;
    amountPaid: number;
    status: string;
  }>('/api/admin/print-free', {
    method: 'POST',
    body: fd,
  });
}
