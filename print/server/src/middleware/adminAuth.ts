import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { AdminRole } from '@pratham/shared';
import { config } from '../config.js';
import { prisma } from '../db.js';

export interface AdminTokenPayload {
  sub: string;
  role: AdminRole;
  type: 'access' | 'refresh';
}

export interface AuthenticatedAdminRequest extends Request {
  admin?: {
    id: string;
    email: string;
    name: string;
    role: AdminRole;
    dailyFreePageLimit: number | null;
  };
}

export const ACCESS_COOKIE_NAME = 'ph_admin_access';
export const REFRESH_COOKIE_NAME = 'ph_admin_refresh';

export function signAdminTokens(adminId: string, role: AdminRole) {
  const accessToken = jwt.sign(
    { sub: adminId, role, type: 'access' } satisfies AdminTokenPayload,
    config.jwtAccessSecret,
    { expiresIn: '15m' }
  );
  const refreshToken = jwt.sign(
    { sub: adminId, role, type: 'refresh' } satisfies AdminTokenPayload,
    config.jwtRefreshSecret,
    { expiresIn: '7d' }
  );
  return { accessToken, refreshToken };
}

export function setAuthCookies(
  res: Response,
  accessToken: string,
  refreshToken: string
) {
  const base = {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax' as const,
    path: '/',
  };
  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    ...base,
    maxAge: 15 * 60 * 1000,
  });
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...base,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE_NAME, { path: '/' });
  res.clearCookie(REFRESH_COOKIE_NAME, { path: '/' });
}

export async function requireAdminAuth(
  req: AuthenticatedAdminRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  // CSRF defense for cookie-authenticated mutating requests
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const requestedWith = req.headers['x-requested-with'];
    if (requestedWith !== 'XMLHttpRequest') {
      res.status(403).json({ error: 'Missing CSRF protection header' });
      return;
    }
  }

  const token = req.cookies?.[ACCESS_COOKIE_NAME];
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    const decoded = jwt.verify(
      token,
      config.jwtAccessSecret
    ) as AdminTokenPayload;

    if (decoded.type !== 'access') {
      res.status(401).json({ error: 'Invalid token type' });
      return;
    }

    const user = await prisma.adminUser.findUnique({
      where: { id: decoded.sub },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        dailyFreePageLimit: true,
      },
    });

    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Account disabled or not found' });
      return;
    }

    req.admin = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role as AdminRole,
      dailyFreePageLimit: user.dailyFreePageLimit,
    };

    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session' });
  }
}

export function requireRole(role: AdminRole) {
  return (
    req: AuthenticatedAdminRequest,
    res: Response,
    next: NextFunction
  ): void => {
    if (!req.admin) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.admin.role !== role) {
      res.status(403).json({ error: `Forbidden: requires ${role} role` });
      return;
    }
    next();
  };
}
