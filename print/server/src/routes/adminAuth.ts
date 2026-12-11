import bcrypt from 'bcryptjs';
import express from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { AdminRole } from '@pratham/shared';
import { config } from '../config.js';
import { prisma } from '../db.js';
import {
  clearAuthCookies,
  REFRESH_COOKIE_NAME,
  requireAdminAuth,
  setAuthCookies,
  signAdminTokens,
  type AdminTokenPayload,
  type AuthenticatedAdminRequest,
} from '../middleware/adminAuth.js';
import { writeAuditLog } from '../services/audit.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

export function createAdminAuthRouter() {
  const router = express.Router();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts. Please try again later.' },
  });

  // POST /api/admin/auth/login
  router.post('/login', loginLimiter, async (req, res, next) => {
    try {
      const schema = z.object({
        email: z.string().email(),
        password: z.string().min(1),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid email or password' });
        return;
      }

      const email = parsed.data.email.trim().toLowerCase();
      const user = await prisma.adminUser.findUnique({ where: { email } });

      if (!user || !user.isActive) {
        await writeAuditLog({
          action: 'ADMIN_LOGIN_FAILED',
          details: { email, reason: 'not_found_or_disabled' },
          ipAddress: req.ip,
        });
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      if (user.lockedUntil && user.lockedUntil > new Date()) {
        await writeAuditLog({
          adminId: user.id,
          action: 'ADMIN_LOGIN_BLOCKED_LOCKOUT',
          ipAddress: req.ip,
        });
        res.status(429).json({
          error: 'Account temporarily locked due to failed attempts. Try again later.',
        });
        return;
      }

      const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
      if (!valid) {
        const nextFailed = user.failedLoginCount + 1;
        const shouldLock = nextFailed >= MAX_FAILED_ATTEMPTS;

        await prisma.adminUser.update({
          where: { id: user.id },
          data: {
            failedLoginCount: nextFailed,
            lockedUntil: shouldLock
              ? new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000)
              : null,
          },
        });

        await writeAuditLog({
          adminId: user.id,
          action: 'ADMIN_LOGIN_FAILED',
          details: { failedLoginCount: nextFailed, locked: shouldLock },
          ipAddress: req.ip,
        });

        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      // Reset failed login counter on success
      await prisma.adminUser.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null },
      });

      const { accessToken, refreshToken } = signAdminTokens(
        user.id,
        user.role as AdminRole
      );
      setAuthCookies(res, accessToken, refreshToken);

      await writeAuditLog({
        adminId: user.id,
        action: 'ADMIN_LOGIN_SUCCESS',
        ipAddress: req.ip,
      });

      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          dailyFreePageLimit: user.dailyFreePageLimit,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/admin/auth/refresh
  router.post('/refresh', async (req, res) => {
    const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    if (!refreshToken) {
      res.status(401).json({ error: 'Missing refresh token' });
      return;
    }

    try {
      const decoded = jwt.verify(
        refreshToken,
        config.jwtRefreshSecret
      ) as AdminTokenPayload;

      if (decoded.type !== 'refresh') {
        res.status(401).json({ error: 'Invalid refresh token' });
        return;
      }

      const user = await prisma.adminUser.findUnique({
        where: { id: decoded.sub },
      });

      if (!user || !user.isActive) {
        clearAuthCookies(res);
        res.status(401).json({ error: 'Account unavailable' });
        return;
      }

      const tokens = signAdminTokens(user.id, user.role as AdminRole);
      setAuthCookies(res, tokens.accessToken, tokens.refreshToken);

      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          dailyFreePageLimit: user.dailyFreePageLimit,
        },
      });
    } catch {
      clearAuthCookies(res);
      res.status(401).json({ error: 'Invalid or expired refresh token' });
    }
  });

  // POST /api/admin/auth/logout
  router.post('/logout', (req, res) => {
    clearAuthCookies(res);
    res.json({ ok: true });
  });

  // GET /api/admin/auth/me
  router.get('/me', requireAdminAuth, (req: AuthenticatedAdminRequest, res) => {
    res.json({ user: req.admin });
  });

  return router;
}
