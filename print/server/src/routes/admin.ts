import crypto from 'node:crypto';
import os from 'node:os';
import bcrypt from 'bcryptjs';
import express from 'express';
import multer from 'multer';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import Razorpay from 'razorpay';
import type { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import {
  calculatePrintPrice,
  DEFAULT_PRICING_RULES,
  formatPaiseToInr,
  formatUtcToIst,
  type PricingRules,
} from '@pratham/shared';
import { config } from '../config.js';
import { prisma } from '../db.js';
import {
  requireAdminAuth,
  requireRole,
  type AuthenticatedAdminRequest,
} from '../middleware/adminAuth.js';
import { emitPrintJobToAgent } from '../services/agentHub.js';
import { writeAuditLog } from '../services/audit.js';
import {
  convertToPdfAndCountPages,
  sniffAllowedFileType,
} from '../services/document.js';
import {
  appendTimeline,
  generateUniqueShortCode,
  PrintSettingsSchema,
} from '../services/orders.js';
import { deleteStoredFile, savePdfFile } from '../services/storage.js';

function getPricingRules(p: unknown): PricingRules {
  if (!p || typeof p !== 'object') return DEFAULT_PRICING_RULES;
  const r = p as Record<string, number>;
  return {
    bwPerSidePaise: r.bwPerSidePaise ?? DEFAULT_PRICING_RULES.bwPerSidePaise,
    colorPerSidePaise:
      r.colorPerSidePaise ?? DEFAULT_PRICING_RULES.colorPerSidePaise,
    duplexDiscountBps:
      r.duplexDiscountBps ?? DEFAULT_PRICING_RULES.duplexDiscountBps,
    a3MultiplierBps: r.a3MultiplierBps ?? DEFAULT_PRICING_RULES.a3MultiplierBps,
    minOrderPaise: r.minOrderPaise ?? DEFAULT_PRICING_RULES.minOrderPaise,
    serviceFeePaise: r.serviceFeePaise ?? DEFAULT_PRICING_RULES.serviceFeePaise,
    gstBps: r.gstBps ?? DEFAULT_PRICING_RULES.gstBps,
  };
}

function escapeCsv(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function createAdminRouter(io?: SocketIOServer) {
  const router = express.Router();

  // All /api/admin/* routes require authentication
  router.use(requireAdminAuth);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxFileSizeMb * 1024 * 1024 },
  });

  // =========================================================================
  // 1. ADMIN FREE PRINTING
  // =========================================================================
  router.post('/print-free', (req: AuthenticatedAdminRequest, res, next) => {
    upload.single('file')(req, res, async (uploadErr) => {
      if (uploadErr) {
        res.status(400).json({ error: uploadErr.message || 'Upload failed' });
        return;
      }

      try {
        const admin = req.admin!;
        const printerId = String(req.body?.printerId ?? '').trim();
        const note = String(req.body?.note ?? '').trim().slice(0, 200) || null;
        let settingsRaw: unknown;
        try {
          settingsRaw =
            typeof req.body?.settings === 'string'
              ? JSON.parse(req.body.settings)
              : req.body?.settings;
        } catch {
          res.status(400).json({ error: 'Invalid settings JSON' });
          return;
        }

        const settingsParsed = PrintSettingsSchema.safeParse(settingsRaw);
        if (!settingsParsed.success) {
          res.status(400).json({
            error: 'Invalid print settings',
            details: settingsParsed.error.flatten(),
          });
          return;
        }

        const printer = await prisma.printer.findUnique({
          where: { id: printerId },
          include: { pricingConfig: true },
        });
        if (!printer || !printer.isActive) {
          res.status(404).json({ error: 'Printer not found' });
          return;
        }

        if (!req.file) {
          res.status(400).json({ error: 'No file uploaded' });
          return;
        }

        const sniff = sniffAllowedFileType(
          req.file.buffer,
          req.file.originalname
        );
        if (!sniff.valid || !sniff.kind || !sniff.ext) {
          res.status(400).json({ error: sniff.error ?? 'Unsupported file' });
          return;
        }

        const { pdfBuffer, pageCount } = await convertToPdfAndCountPages(
          req.file.buffer,
          sniff.kind,
          sniff.ext
        );

        const rules = getPricingRules(printer.pricingConfig);
        const breakdown = calculatePrintPrice({
          documentPages: pageCount,
          settings: settingsParsed.data,
          rules,
        });

        // Enforce daily free page limit for STAFF if configured
        if (admin.role === 'STAFF' && admin.dailyFreePageLimit !== null) {
          const startOfDay = new Date();
          startOfDay.setHours(0, 0, 0, 0);
          const agg = await prisma.order.aggregate({
            where: {
              source: 'ADMIN_FREE',
              printedByAdminId: admin.id,
              createdAt: { gte: startOfDay },
            },
            _sum: { totalSheets: true },
          });
          const usedToday = agg._sum.totalSheets ?? 0;
          if (usedToday + breakdown.totalSheets > admin.dailyFreePageLimit) {
            res.status(403).json({
              error: `Daily free print limit (${admin.dailyFreePageLimit} sheets) exceeded. Used today: ${usedToday}.`,
            });
            return;
          }
        }

        const fileKey = await savePdfFile(pdfBuffer);
        const shortCode = await generateUniqueShortCode();
        let timeline = appendTimeline([], 'UPLOADED', `Admin free upload (${pageCount} pages)`);
        timeline = appendTimeline(timeline, 'QUEUED', note ?? 'Admin free print');

        const [order] = await prisma.$transaction(async (tx) => {
          const createdOrder = await tx.order.create({
            data: {
              shortCode,
              printerId: printer.id,
              source: 'ADMIN_FREE',
              printedByAdminId: admin.id,
              note,
              fileKey,
              fileName: req.file!.originalname,
              mimeType: 'application/pdf',
              fileSizeBytes: pdfBuffer.length,
              pageCount,
              totalSheets: breakdown.totalSheets,
              settingsJson: settingsParsed.data as never,
              amount: breakdown.totalPaise,
              amountPaid: 0,
              status: 'QUEUED',
              statusTimeline: timeline as never,
            },
          });

          await tx.transaction.create({
            data: {
              transactionId: `FREE-${shortCode}`,
              type: 'ADMIN_FREE',
              orderId: createdOrder.id,
              amountPaid: 0,
              currency: 'INR',
              status: 'SUCCESS',
              method: 'admin_free',
              paidAt: new Date(),
              printerId: printer.id,
              adminId: admin.id,
            },
          });

          return [createdOrder];
        });

        await emitPrintJobToAgent(io, order);

        await writeAuditLog({
          adminId: admin.id,
          action: 'ADMIN_FREE_PRINT',
          targetType: 'Order',
          targetId: order.id,
          details: {
            shortCode,
            printerId: printer.id,
            normalPricePaise: breakdown.totalPaise,
            note,
          },
          ipAddress: req.ip,
        });

        res.status(201).json({
          orderId: order.id,
          shortCode: order.shortCode,
          normalPricePaise: breakdown.totalPaise,
          amountPaid: 0,
          status: order.status,
          breakdown,
        });
      } catch (err) {
        next(err);
      }
    });
  });

  // =========================================================================
  // 2. PRINTER HISTORY
  // =========================================================================
  function buildHistoryWhere(query: Record<string, unknown>) {
    const where: Record<string, unknown> = {};
    if (query.printerId) where.printerId = String(query.printerId);
    if (query.source) where.source = String(query.source);
    if (query.status) where.status = String(query.status);
    if (query.adminId) where.printedByAdminId = String(query.adminId);

    if (query.from || query.to) {
      const createdAt: Record<string, Date> = {};
      if (query.from) createdAt.gte = new Date(String(query.from));
      if (query.to) {
        const end = new Date(String(query.to));
        end.setHours(23, 59, 59, 999);
        createdAt.lte = end;
      }
      where.createdAt = createdAt;
    }

    if (query.q) {
      const q = String(query.q).trim().replace(/^#/, '');
      where.OR = [
        { shortCode: { contains: q } },
        { fileName: { contains: q } },
        { transactions: { some: { transactionId: { contains: q } } } },
      ];
    }
    return where;
  }

  router.get('/history', async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page ?? 1));
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25)));
      const where = buildHistoryWhere(req.query as Record<string, unknown>);

      const [total, items, allMatching] = await Promise.all([
        prisma.order.count({ where }),
        prisma.order.findMany({
          where,
          include: {
            printer: { select: { id: true, name: true } },
            printedByAdmin: { select: { id: true, name: true, email: true } },
            transactions: {
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { id: true, transactionId: true, status: true, type: true },
            },
          },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.order.findMany({
          where,
          select: {
            source: true,
            status: true,
            totalSheets: true,
            settingsJson: true,
          },
        }),
      ]);

      // Optional colorMode filter in memory (JSON field in SQLite)
      const colorFilter = req.query.colorMode
        ? String(req.query.colorMode)
        : null;
      const filteredItems = colorFilter
        ? items.filter(
            (i) =>
              (i.settingsJson as { colorMode?: string })?.colorMode ===
              colorFilter
          )
        : items;

      let totalPagesPrinted = 0;
      let bwCount = 0;
      let colorCount = 0;
      let failedCount = 0;
      let freePages = 0;
      let paidPages = 0;

      for (const o of allMatching) {
        const cm = (o.settingsJson as { colorMode?: string })?.colorMode;
        if (cm === 'COLOR') colorCount += 1;
        else bwCount += 1;
        if (o.status === 'FAILED') failedCount += 1;
        if (o.status === 'PRINTED' || o.status === 'QUEUED' || o.status === 'PRINTING') {
          totalPagesPrinted += o.totalSheets;
          if (o.source === 'ADMIN_FREE') freePages += o.totalSheets;
          else paidPages += o.totalSheets;
        }
      }

      res.json({
        page,
        limit,
        total,
        items: filteredItems,
        summary: {
          totalJobs: allMatching.length,
          totalPagesPrinted,
          bwCount,
          colorCount,
          failedCount,
          freePages,
          paidPages,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/history/export.csv', async (req, res, next) => {
    try {
      const where = buildHistoryWhere(req.query as Record<string, unknown>);
      const orders = await prisma.order.findMany({
        where,
        include: {
          printer: { select: { name: true } },
          printedByAdmin: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 2000,
      });

      const header = [
        'Order ID',
        'Date & Time (IST)',
        'Printer',
        'Source',
        'Printed By',
        'File Name',
        'Pages',
        'Copies',
        'Total Sheets',
        'Color',
        'Style',
        'Paper',
        'Amount Paid (Rs)',
        'Status',
        'Failure Reason',
      ].join(',');

      const rows = orders.map((o) => {
        const s = (o.settingsJson ?? {}) as Record<string, unknown>;
        return [
          `#${o.shortCode}`,
          formatUtcToIst(o.createdAt),
          o.printer.name,
          o.source,
          o.printedByAdmin?.name ?? 'Customer',
          o.fileName,
          o.pageCount,
          s.copies ?? 1,
          o.totalSheets,
          s.colorMode ?? '',
          s.printStyle ?? '',
          s.paperSize ?? '',
          formatPaiseToInr(o.amountPaid, false),
          o.status,
          o.failureReason ?? '',
        ]
          .map(escapeCsv)
          .join(',');
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="printer-history.csv"'
      );
      res.send([header, ...rows].join('\n'));
    } catch (err) {
      next(err);
    }
  });

  router.get('/history/:orderId', async (req, res, next) => {
    try {
      const order = await prisma.order.findUnique({
        where: { id: String(req.params.orderId) },
        include: {
          printer: true,
          printedByAdmin: { select: { id: true, name: true, email: true } },
          transactions: { orderBy: { createdAt: 'desc' } },
        },
      });
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      res.json(order);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/history/:orderId/reprint',
    async (req: AuthenticatedAdminRequest, res, next) => {
      try {
        const order = await prisma.order.findUnique({
          where: { id: String(req.params.orderId) },
        });
        if (!order) {
          res.status(404).json({ error: 'Order not found' });
          return;
        }
        if (!order.fileKey) {
          res.status(409).json({
            error:
              'Document file was already deleted after printing (privacy policy). Please re-upload in Print (Free).',
          });
          return;
        }

        const timeline = appendTimeline(
          order.statusTimeline,
          'QUEUED',
          `Reprint triggered by ${req.admin!.name}`
        );

        const updated = await prisma.order.update({
          where: { id: order.id },
          data: {
            status: 'QUEUED',
            failureReason: null,
            statusTimeline: timeline as never,
          },
        });

        await emitPrintJobToAgent(io, updated);
        await writeAuditLog({
          adminId: req.admin!.id,
          action: 'ORDER_REPRINT',
          targetType: 'Order',
          targetId: order.id,
          ipAddress: req.ip,
        });

        res.json({ ok: true, order: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/history/:orderId/cancel',
    async (req: AuthenticatedAdminRequest, res, next) => {
      try {
        const order = await prisma.order.findUnique({
          where: { id: String(req.params.orderId) },
        });
        if (!order) {
          res.status(404).json({ error: 'Order not found' });
          return;
        }
        if (order.status !== 'QUEUED') {
          res
            .status(409)
            .json({ error: 'Only QUEUED orders can be cancelled' });
          return;
        }

        await deleteStoredFile(order.fileKey);
        const timeline = appendTimeline(
          order.statusTimeline,
          'CANCELLED',
          `Cancelled by ${req.admin!.name}`
        );

        const updated = await prisma.order.update({
          where: { id: order.id },
          data: {
            status: 'CANCELLED',
            fileKey: null,
            statusTimeline: timeline as never,
          },
        });

        await writeAuditLog({
          adminId: req.admin!.id,
          action: 'ORDER_CANCELLED',
          targetType: 'Order',
          targetId: order.id,
          ipAddress: req.ip,
        });

        res.json({ ok: true, order: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // 3. TRANSACTIONS LEDGER & REFUNDS
  // =========================================================================
  function buildTxnWhere(query: Record<string, unknown>) {
    const where: Record<string, unknown> = {};
    if (query.status) where.status = String(query.status);
    if (query.type) where.type = String(query.type);
    if (query.printerId) where.printerId = String(query.printerId);
    if (query.method) where.method = String(query.method);

    if (query.from || query.to) {
      const createdAt: Record<string, Date> = {};
      if (query.from) createdAt.gte = new Date(String(query.from));
      if (query.to) {
        const end = new Date(String(query.to));
        end.setHours(23, 59, 59, 999);
        createdAt.lte = end;
      }
      where.createdAt = createdAt;
    }

    if (query.q) {
      const q = String(query.q).trim().replace(/^#/, '');
      where.OR = [
        { transactionId: { contains: q } },
        { razorpayOrderId: { contains: q } },
        { order: { shortCode: { contains: q } } },
      ];
    }
    return where;
  }

  router.get('/transactions', async (req, res, next) => {
    try {
      const where = buildTxnWhere(req.query as Record<string, unknown>);
      const items = await prisma.transaction.findMany({
        where,
        include: {
          order: { select: { id: true, shortCode: true, fileName: true } },
          printer: { select: { id: true, name: true } },
          admin: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 250,
      });

      const now = new Date();
      const startToday = new Date(now);
      startToday.setHours(0, 0, 0, 0);
      const startWeek = new Date(startToday);
      startWeek.setDate(startWeek.getDate() - 7);
      const startMonth = new Date(startToday);
      startMonth.setDate(1);

      let todayPaise = 0;
      let weekPaise = 0;
      let monthPaise = 0;
      let successCount = 0;
      let refundedPaise = 0;
      let freeCount = 0;
      const dailyMap = new Map<string, { date: string; totalPaise: number; count: number }>();

      const allTxns = await prisma.transaction.findMany({
        select: {
          type: true,
          status: true,
          amountPaid: true,
          refundedAmount: true,
          paidAt: true,
          createdAt: true,
        },
      });

      for (const t of allTxns) {
        if (t.type === 'ADMIN_FREE' && t.status === 'SUCCESS') {
          freeCount += 1;
          continue; // NEVER count free prints in revenue!
        }
        if (t.status === 'REFUNDED' || t.status === 'PARTIALLY_REFUNDED') {
          refundedPaise += t.refundedAmount ?? t.amountPaid;
        }
        if (t.type === 'PAID' && t.status === 'SUCCESS') {
          successCount += 1;
          const dt = t.paidAt ?? t.createdAt;
          if (dt >= startToday) todayPaise += t.amountPaid;
          if (dt >= startWeek) weekPaise += t.amountPaid;
          if (dt >= startMonth) monthPaise += t.amountPaid;

          const istDay = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
          }).format(dt);
          const cur = dailyMap.get(istDay) ?? {
            date: istDay,
            totalPaise: 0,
            count: 0,
          };
          cur.totalPaise += t.amountPaid;
          cur.count += 1;
          dailyMap.set(istDay, cur);
        }
      }

      const dailySettlement = Array.from(dailyMap.values()).sort((a, b) =>
        b.date.localeCompare(a.date)
      );

      res.json({
        items,
        summary: {
          todayPaise,
          weekPaise,
          monthPaise,
          successCount,
          refundedPaise,
          freeCount,
        },
        dailySettlement,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/transactions/export.csv', async (req, res, next) => {
    try {
      const where = buildTxnWhere(req.query as Record<string, unknown>);
      const txns = await prisma.transaction.findMany({
        where,
        include: {
          order: { select: { shortCode: true } },
          printer: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 2000,
      });

      const header = [
        'Transaction ID',
        'Order ID',
        'Amount Paid (Rs)',
        'Date & Time (IST)',
        'Method',
        'Type',
        'Status',
        'Printer',
      ].join(',');

      const rows = txns.map((t) =>
        [
          t.transactionId,
          `#${t.order.shortCode}`,
          formatPaiseToInr(t.amountPaid, false),
          formatUtcToIst(t.paidAt ?? t.createdAt),
          t.method ?? '',
          t.type,
          t.status,
          t.printer.name,
        ]
          .map(escapeCsv)
          .join(',')
      );

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="transactions.csv"'
      );
      res.send([header, ...rows].join('\n'));
    } catch (err) {
      next(err);
    }
  });

  // OWNER ONLY: Refund a paid transaction
  router.post(
    '/transactions/:id/refund',
    requireRole('OWNER'),
    async (req: AuthenticatedAdminRequest, res, next) => {
      try {
        const txn = await prisma.transaction.findUnique({
          where: { id: String(req.params.id) },
          include: { order: true },
        });
        if (!txn) {
          res.status(404).json({ error: 'Transaction not found' });
          return;
        }
        if (txn.type !== 'PAID' || txn.status !== 'SUCCESS') {
          res.status(400).json({
            error: 'Only successful PAID transactions can be refunded',
          });
          return;
        }

        let refundId = `rfnd_sim_${crypto.randomBytes(6).toString('hex')}`;
        if (!config.isRazorpaySimulated) {
          const client = new Razorpay({
            key_id: config.razorpayKeyId,
            key_secret: config.razorpayKeySecret,
          });
          const rfnd = await client.payments.refund(txn.transactionId, {
            amount: txn.amountPaid,
          });
          refundId = rfnd.id;
        }

        const timeline = appendTimeline(
          txn.order.statusTimeline,
          'REFUNDED',
          `Refund ${refundId} by ${req.admin!.name}`
        );

        const [updatedTxn] = await prisma.$transaction([
          prisma.transaction.update({
            where: { id: txn.id },
            data: {
              status: 'REFUNDED',
              refundId,
              refundedAmount: txn.amountPaid,
              refundedAt: new Date(),
            },
          }),
          prisma.order.update({
            where: { id: txn.orderId },
            data: {
              status: 'REFUNDED',
              statusTimeline: timeline as never,
            },
          }),
        ]);

        await writeAuditLog({
          adminId: req.admin!.id,
          action: 'TRANSACTION_REFUNDED',
          targetType: 'Transaction',
          targetId: txn.id,
          details: { refundId, amountPaise: txn.amountPaid },
          ipAddress: req.ip,
        });

        res.json({ ok: true, transaction: updatedTxn });
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // 4. REPORTS SUMMARY
  // =========================================================================
  router.get('/reports/summary', async (req, res, next) => {
    try {
      const range = String(req.query.range ?? 'week');
      const since = new Date();
      since.setHours(0, 0, 0, 0);
      if (range === 'week') since.setDate(since.getDate() - 6);
      else if (range === 'month') since.setDate(since.getDate() - 29);

      const [paidTxns, orders] = await Promise.all([
        prisma.transaction.findMany({
          where: {
            type: 'PAID',
            status: 'SUCCESS',
            createdAt: { gte: since },
          },
          select: { amountPaid: true, paidAt: true, createdAt: true },
        }),
        prisma.order.findMany({
          where: { createdAt: { gte: since } },
          select: { source: true, status: true, totalSheets: true },
        }),
      ]);

      const chartMap = new Map<string, number>();
      let totalRevenuePaise = 0;
      for (const t of paidTxns) {
        totalRevenuePaise += t.amountPaid;
        const day = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Kolkata',
        }).format(t.paidAt ?? t.createdAt);
        chartMap.set(day, (chartMap.get(day) ?? 0) + t.amountPaid);
      }

      const chart = Array.from(chartMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, revenuePaise]) => ({ date, revenuePaise }));

      res.json({
        range,
        totalRevenuePaise,
        paidOrdersCount: paidTxns.length,
        freeOrdersCount: orders.filter((o) => o.source === 'ADMIN_FREE').length,
        failedOrdersCount: orders.filter((o) => o.status === 'FAILED').length,
        totalSheets: orders.reduce((sum, o) => sum + o.totalSheets, 0),
        chart,
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 5. PRINTERS, PAIRING CODE & QR POSTER PDF
  // =========================================================================
  router.get('/printers', async (_req, res, next) => {
    try {
      const printers = await prisma.printer.findMany({
        include: {
          pricingConfig: true,
          _count: {
            select: { orders: { where: { status: 'QUEUED' } } },
          },
        },
        orderBy: { createdAt: 'asc' },
      });
      res.json({ printers });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/printers',
    requireRole('OWNER'),
    async (req: AuthenticatedAdminRequest, res, next) => {
      try {
        const schema = z.object({
          name: z.string().min(2).max(60),
          token: z
            .string()
            .min(3)
            .max(40)
            .regex(/^[a-z0-9-]+$/),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid printer name or token (lowercase, digits, hyphens only)' });
          return;
        }

        const shop = await prisma.shop.findFirst();
        if (!shop) {
          res.status(500).json({ error: 'Shop not initialized' });
          return;
        }

        const printer = await prisma.printer.create({
          data: {
            shopId: shop.id,
            name: parsed.data.name,
            token: parsed.data.token,
            status: 'OFFLINE',
            pricingConfig: {
              create: { shopId: shop.id },
            },
          },
        });

        await writeAuditLog({
          adminId: req.admin!.id,
          action: 'PRINTER_CREATED',
          targetType: 'Printer',
          targetId: printer.id,
          details: parsed.data,
          ipAddress: req.ip,
        });

        res.status(201).json({ printer });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/printers/:id/pairing-code',
    requireRole('OWNER'),
    async (req: AuthenticatedAdminRequest, res, next) => {
      try {
        const printer = await prisma.printer.findUnique({
          where: { id: String(req.params.id) },
        });
        if (!printer) {
          res.status(404).json({ error: 'Printer not found' });
          return;
        }

        const pairingCode = `PH-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        await prisma.agentToken.create({
          data: {
            printerId: printer.id,
            tokenHash: `pending-${crypto.randomUUID()}`,
            pairingCode,
            pairingExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });

        await writeAuditLog({
          adminId: req.admin!.id,
          action: 'AGENT_PAIRING_CODE_GENERATED',
          targetType: 'Printer',
          targetId: printer.id,
          ipAddress: req.ip,
        });

        res.json({ pairingCode, expiresInHours: 24 });
      } catch (err) {
        next(err);
      }
    }
  );

function getLanAppUrl(fallback: string): string {
  if (!fallback.includes('localhost') && !fallback.includes('127.0.0.1')) {
    return fallback;
  }
  const nets = os.networkInterfaces();
  for (const iface of Object.values(nets)) {
    for (const net of iface ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        return fallback.replace(/localhost|127\.0\.0\.1/, net.address);
      }
    }
  }
  return fallback;
}

function resolveQrBaseUrl(rawBaseUrl: unknown): string {
  if (typeof rawBaseUrl === 'string' && /^https?:\/\/.+/.test(rawBaseUrl.trim())) {
    return rawBaseUrl.trim().replace(/\/+$/, '');
  }
  return getLanAppUrl(config.appDomain).replace(/\/+$/, '');
}

  router.get('/printers/:id/qr.png', async (req, res, next) => {
    try {
      const printer = await prisma.printer.findUnique({
        where: { id: String(req.params.id) },
      });
      if (!printer) {
        res.status(404).json({ error: 'Printer not found' });
        return;
      }

      const baseUrl = resolveQrBaseUrl(req.query.baseUrl);
      const qrUrl = `${baseUrl}/p/${printer.token}`;
      const qrPngBuffer = await QRCode.toBuffer(qrUrl, {
        width: 400,
        margin: 2,
      });

      res.setHeader('Content-Type', 'image/png');
      res.send(qrPngBuffer);
    } catch (err) {
      next(err);
    }
  });

  router.get('/printers/:id/poster.pdf', async (req, res, next) => {
    try {
      const printer = await prisma.printer.findUnique({
        where: { id: String(req.params.id) },
        include: { shop: true },
      });
      if (!printer) {
        res.status(404).json({ error: 'Printer not found' });
        return;
      }

      const baseUrl = resolveQrBaseUrl(req.query.baseUrl);
      const qrUrl = `${baseUrl}/p/${printer.token}`;
      const qrPngBuffer = await QRCode.toBuffer(qrUrl, {
        width: 500,
        margin: 2,
      });

      const doc = await PDFDocument.create();
      const page = doc.addPage([595.28, 841.89]); // A4
      const bold = await doc.embedFont(StandardFonts.HelveticaBold);
      const regular = await doc.embedFont(StandardFonts.Helvetica);

      // Blue header banner
      page.drawRectangle({
        x: 0,
        y: 710,
        width: 595.28,
        height: 132,
        color: rgb(0.145, 0.388, 0.922),
      });

      page.drawText(printer.shop.name, {
        x: 48,
        y: 790,
        size: 20,
        font: bold,
        color: rgb(1, 1, 1),
      });
      page.drawText('Scan QR to Print', {
        x: 48,
        y: 745,
        size: 32,
        font: bold,
        color: rgb(1, 1, 1),
      });

      page.drawText(`Printer: ${printer.name}`, {
        x: 48,
        y: 665,
        size: 18,
        font: bold,
        color: rgb(0.06, 0.09, 0.16),
      });

      const qrImage = await doc.embedPng(qrPngBuffer);
      page.drawImage(qrImage, {
        x: (595.28 - 280) / 2,
        y: 350,
        width: 280,
        height: 280,
      });

      page.drawText(qrUrl, {
        x: 48,
        y: 320,
        size: 10,
        font: regular,
        color: rgb(0.4, 0.45, 0.55),
      });

      const steps = [
        '1. Scan this QR code with your phone camera (no app needed)',
        '2. Upload your PDF, Word, PPT, Excel, or Photo & pick settings',
        '3. Pay via UPI / Card — your document prints automatically!',
      ];
      let y = 250;
      for (const s of steps) {
        page.drawText(s, {
          x: 48,
          y,
          size: 13,
          font: regular,
          color: rgb(0.12, 0.16, 0.23),
        });
        y -= 30;
      }

      const pdfBytes = await doc.save();
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="poster-${printer.token}.pdf"`
      );
      res.send(Buffer.from(pdfBytes));
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 6. SETTINGS (OWNER ONLY FOR UPDATES)
  // =========================================================================
  router.get('/settings', async (_req, res, next) => {
    try {
      const shop = await prisma.shop.findFirst({
        include: { pricingConfigs: true },
      });
      res.json({ shop });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/settings',
    requireRole('OWNER'),
    async (req: AuthenticatedAdminRequest, res, next) => {
      try {
        const schema = z.object({
          isOpen: z.boolean().optional(),
          maxFileSizeMb: z.number().int().min(1).max(100).optional(),
          maxCopies: z.number().int().min(1).max(500).optional(),
          bwPerSidePaise: z.number().int().min(0).optional(),
          colorPerSidePaise: z.number().int().min(0).optional(),
          duplexDiscountBps: z.number().int().min(0).max(9000).optional(),
          a3MultiplierBps: z.number().int().min(10000).max(50000).optional(),
          minOrderPaise: z.number().int().min(0).optional(),
          serviceFeePaise: z.number().int().min(0).optional(),
          gstBps: z.number().int().min(0).max(5000).optional(),
        });

        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid settings payload' });
          return;
        }

        const shop = await prisma.shop.findFirst();
        if (!shop) {
          res.status(404).json({ error: 'Shop not found' });
          return;
        }

        const {
          isOpen,
          maxFileSizeMb,
          maxCopies,
          bwPerSidePaise,
          colorPerSidePaise,
          duplexDiscountBps,
          a3MultiplierBps,
          minOrderPaise,
          serviceFeePaise,
          gstBps,
        } = parsed.data;

        await prisma.shop.update({
          where: { id: shop.id },
          data: {
            ...(isOpen !== undefined ? { isOpen } : {}),
            ...(maxFileSizeMb !== undefined ? { maxFileSizeMb } : {}),
            ...(maxCopies !== undefined ? { maxCopies } : {}),
          },
        });

        await prisma.pricingConfig.updateMany({
          where: { shopId: shop.id },
          data: {
            ...(bwPerSidePaise !== undefined ? { bwPerSidePaise } : {}),
            ...(colorPerSidePaise !== undefined ? { colorPerSidePaise } : {}),
            ...(duplexDiscountBps !== undefined ? { duplexDiscountBps } : {}),
            ...(a3MultiplierBps !== undefined ? { a3MultiplierBps } : {}),
            ...(minOrderPaise !== undefined ? { minOrderPaise } : {}),
            ...(serviceFeePaise !== undefined ? { serviceFeePaise } : {}),
            ...(gstBps !== undefined ? { gstBps } : {}),
          },
        });

        await writeAuditLog({
          adminId: req.admin!.id,
          action: 'SETTINGS_UPDATED',
          targetType: 'Shop',
          targetId: shop.id,
          details: parsed.data,
          ipAddress: req.ip,
        });

        const updatedShop = await prisma.shop.findUnique({
          where: { id: shop.id },
          include: { pricingConfigs: true },
        });
        res.json({ shop: updatedShop });
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // 7. ADMIN USERS (OWNER ONLY)
  // =========================================================================
  router.get(
    '/users',
    requireRole('OWNER'),
    async (_req, res, next) => {
      try {
        const users = await prisma.adminUser.findMany({
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            isActive: true,
            dailyFreePageLimit: true,
            lockedUntil: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        });
        res.json({ users });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/users',
    requireRole('OWNER'),
    async (req: AuthenticatedAdminRequest, res, next) => {
      try {
        const schema = z.object({
          email: z.string().email(),
          name: z.string().min(2).max(60),
          password: z.string().min(8).max(128),
          role: z.enum(['OWNER', 'STAFF']).default('STAFF'),
          dailyFreePageLimit: z.number().int().min(0).nullable().optional(),
        });

        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid user payload' });
          return;
        }

        const passwordHash = await bcrypt.hash(parsed.data.password, 10);
        const user = await prisma.adminUser.create({
          data: {
            email: parsed.data.email.trim().toLowerCase(),
            name: parsed.data.name.trim(),
            passwordHash,
            role: parsed.data.role,
            dailyFreePageLimit: parsed.data.dailyFreePageLimit ?? null,
          },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            isActive: true,
            dailyFreePageLimit: true,
          },
        });

        await writeAuditLog({
          adminId: req.admin!.id,
          action: 'ADMIN_USER_CREATED',
          targetType: 'AdminUser',
          targetId: user.id,
          details: { email: user.email, role: user.role },
          ipAddress: req.ip,
        });

        res.status(201).json({ user });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/users/:id',
    requireRole('OWNER'),
    async (req: AuthenticatedAdminRequest, res, next) => {
      try {
        const schema = z.object({
          isActive: z.boolean().optional(),
          dailyFreePageLimit: z.number().int().min(0).nullable().optional(),
          newPassword: z.string().min(8).max(128).optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid user update' });
          return;
        }

        const passwordHash = parsed.data.newPassword
          ? await bcrypt.hash(parsed.data.newPassword, 10)
          : undefined;

        const user = await prisma.adminUser.update({
          where: { id: String(req.params.id) },
          data: {
            ...(parsed.data.isActive !== undefined
              ? { isActive: parsed.data.isActive }
              : {}),
            ...(parsed.data.dailyFreePageLimit !== undefined
              ? { dailyFreePageLimit: parsed.data.dailyFreePageLimit }
              : {}),
            ...(passwordHash ? { passwordHash, failedLoginCount: 0, lockedUntil: null } : {}),
          },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            isActive: true,
            dailyFreePageLimit: true,
          },
        });

        await writeAuditLog({
          adminId: req.admin!.id,
          action: 'ADMIN_USER_UPDATED',
          targetType: 'AdminUser',
          targetId: user.id,
          details: { isActive: user.isActive, passwordReset: Boolean(passwordHash) },
          ipAddress: req.ip,
        });

        res.json({ user });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
