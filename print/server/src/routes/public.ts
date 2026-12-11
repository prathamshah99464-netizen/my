import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import type { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import {
  calculatePrintPrice,
  DEFAULT_PRINT_SETTINGS,
  DEFAULT_PRICING_RULES,
  type PaperSize,
  type PrinterInfo,
  type PrinterStatus,
  type PricingRules,
} from '@pratham/shared';
import { config } from '../config.js';
import { prisma } from '../db.js';
import {
  convertToPdfAndCountPages,
  sniffAllowedFileType,
} from '../services/document.js';
import {
  appendTimeline,
  generateUniqueShortCode,
  PrintSettingsSchema,
} from '../services/orders.js';
import {
  createGatewayOrder,
  processFailedPayment,
  processVerifiedPayment,
  verifyRazorpaySignature,
} from '../services/payments.js';
import { readPdfFile, savePdfFile } from '../services/storage.js';

function getPricingRules(printerPricing: unknown): PricingRules {
  if (!printerPricing || typeof printerPricing !== 'object') {
    return DEFAULT_PRICING_RULES;
  }
  const p = printerPricing as Record<string, number>;
  return {
    bwPerSidePaise: p.bwPerSidePaise ?? DEFAULT_PRICING_RULES.bwPerSidePaise,
    colorPerSidePaise: p.colorPerSidePaise ?? DEFAULT_PRICING_RULES.colorPerSidePaise,
    duplexDiscountBps: p.duplexDiscountBps ?? DEFAULT_PRICING_RULES.duplexDiscountBps,
    a3MultiplierBps: p.a3MultiplierBps ?? DEFAULT_PRICING_RULES.a3MultiplierBps,
    minOrderPaise: p.minOrderPaise ?? DEFAULT_PRICING_RULES.minOrderPaise,
    serviceFeePaise: p.serviceFeePaise ?? DEFAULT_PRICING_RULES.serviceFeePaise,
    gstBps: p.gstBps ?? DEFAULT_PRICING_RULES.gstBps,
  };
}

export function createPublicRouter(io?: SocketIOServer) {
  const router = express.Router();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxFileSizeMb * 1024 * 1024,
    },
  });

  // GET /api/printers/:token/status
  router.get('/printers/:token/status', async (req, res, next) => {
    try {
      const printer = await prisma.printer.findUnique({
        where: { token: req.params.token },
        include: { shop: true, pricingConfig: true },
      });

      if (!printer || !printer.isActive) {
        res.status(404).json({ error: 'Printer not found' });
        return;
      }

      const paperSizes = Array.isArray(printer.shop.supportedPaperSizes)
        ? (printer.shop.supportedPaperSizes as PaperSize[])
        : (['A4', 'A3', 'LETTER'] as PaperSize[]);

      const info: PrinterInfo = {
        id: printer.id,
        token: printer.token,
        name: printer.name,
        shopName: printer.shop.name,
        shopOpen: printer.shop.isOpen,
        status: printer.status as PrinterStatus,
        maxFileSizeMb: printer.shop.maxFileSizeMb,
        maxCopies: printer.shop.maxCopies,
        supportedPaperSizes: paperSizes,
        pricing: getPricingRules(printer.pricingConfig),
      };

      res.json(info);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/orders (create order + upload + convert + count pages)
  router.post('/orders', (req, res, next) => {
    upload.single('file')(req, res, async (uploadErr) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: `File exceeds maximum size limit of ${config.maxFileSizeMb} MB.`,
          });
          return;
        }
        res.status(400).json({ error: uploadErr.message || 'File upload failed' });
        return;
      }

      try {
        const printerToken = String(req.body?.printerToken ?? '').trim();
        if (!printerToken) {
          res.status(400).json({ error: 'printerToken is required' });
          return;
        }

        const printer = await prisma.printer.findUnique({
          where: { token: printerToken },
          include: { shop: true, pricingConfig: true },
        });

        if (!printer || !printer.isActive) {
          res.status(404).json({ error: 'Printer not found' });
          return;
        }

        if (!printer.shop.isOpen || printer.status !== 'ONLINE') {
          res.status(409).json({
            error: 'Printer is currently unavailable for ordering.',
          });
          return;
        }

        if (!req.file) {
          res.status(400).json({ error: 'No file uploaded' });
          return;
        }

        // Magic-byte sniffing
        const sniff = sniffAllowedFileType(req.file.buffer, req.file.originalname);
        if (!sniff.valid || !sniff.kind || !sniff.ext) {
          res.status(400).json({ error: sniff.error ?? 'Unsupported file type' });
          return;
        }

        // Convert to PDF if needed and count pages
        const { pdfBuffer, pageCount } = await convertToPdfAndCountPages(
          req.file.buffer,
          sniff.kind,
          sniff.ext
        );

        const fileKey = await savePdfFile(pdfBuffer);
        const shortCode = await generateUniqueShortCode();
        const rules = getPricingRules(printer.pricingConfig);
        const initialBreakdown = calculatePrintPrice({
          documentPages: pageCount,
          settings: DEFAULT_PRINT_SETTINGS,
          rules,
        });

        const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
        const timeline = appendTimeline([], 'UPLOADED', `Uploaded ${pageCount} pages`);

        const order = await prisma.order.create({
          data: {
            shortCode,
            printerId: printer.id,
            source: 'CUSTOMER',
            fileKey,
            fileName: req.file.originalname,
            mimeType: 'application/pdf',
            fileSizeBytes: pdfBuffer.length,
            pageCount,
            totalSheets: initialBreakdown.totalSheets,
            settingsJson: DEFAULT_PRINT_SETTINGS as never,
            amount: initialBreakdown.totalPaise,
            amountPaid: 0,
            status: 'UPLOADED',
            statusTimeline: timeline as never,
            expiresAt,
          },
        });

        res.status(201).json({
          orderId: order.id,
          shortCode: order.shortCode,
          fileName: order.fileName,
          fileSizeBytes: order.fileSizeBytes,
          pageCount: order.pageCount,
          amount: order.amount,
          breakdown: initialBreakdown,
          previewUrl: `/api/orders/${order.id}/preview.pdf`,
        });
      } catch (err) {
        next(err);
      }
    });
  });

  // GET /api/orders/:id/preview.pdf
  router.get('/orders/:id/preview.pdf', async (req, res, next) => {
    try {
      const order = await prisma.order.findUnique({
        where: { id: req.params.id },
        select: { fileKey: true, fileName: true, status: true },
      });

      if (!order || !order.fileKey || order.status === 'EXPIRED') {
        res.status(404).json({ error: 'Preview not available' });
        return;
      }

      const buffer = await readPdfFile(order.fileKey);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="preview.pdf"');
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/orders/:id/settings
  router.post('/orders/:id/settings', async (req, res, next) => {
    try {
      const parsed = PrintSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid print settings',
          details: parsed.error.flatten(),
        });
        return;
      }

      const order = await prisma.order.findUnique({
        where: { id: req.params.id },
        include: { printer: { include: { pricingConfig: true, shop: true } } },
      });

      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      if (!['UPLOADED', 'PAYMENT_PENDING', 'FAILED'].includes(order.status)) {
        res.status(409).json({
          error: `Cannot update settings when order is ${order.status}`,
        });
        return;
      }

      if (parsed.data.copies > order.printer.shop.maxCopies) {
        res.status(400).json({
          error: `Maximum copies allowed is ${order.printer.shop.maxCopies}`,
        });
        return;
      }

      const rules = getPricingRules(order.printer.pricingConfig);
      let breakdown;
      try {
        breakdown = calculatePrintPrice({
          documentPages: order.pageCount,
          settings: parsed.data,
          rules,
        });
      } catch (e) {
        res.status(400).json({
          error: e instanceof Error ? e.message : 'Invalid page range',
        });
        return;
      }

      const updated = await prisma.order.update({
        where: { id: order.id },
        data: {
          settingsJson: parsed.data as never,
          totalSheets: breakdown.totalSheets,
          amount: breakdown.totalPaise,
        },
      });

      res.json({
        orderId: updated.id,
        amount: updated.amount,
        totalSheets: updated.totalSheets,
        breakdown,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/payments/create-order
  router.post('/payments/create-order', async (req, res, next) => {
    try {
      const orderId = String(req.body?.orderId ?? '').trim();
      if (!orderId) {
        res.status(400).json({ error: 'orderId is required' });
        return;
      }

      const order = await prisma.order.findUnique({
        where: { id: orderId },
        include: { printer: { include: { pricingConfig: true, shop: true } } },
      });

      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      if (order.status === 'PAID' || order.status === 'QUEUED' || order.status === 'PRINTED') {
        res.status(409).json({ error: 'Order is already paid' });
        return;
      }

      if (order.status === 'EXPIRED') {
        res.status(410).json({ error: 'Order has expired. Please re-upload.' });
        return;
      }

      // Recompute price strictly on server
      const settingsParsed = PrintSettingsSchema.safeParse(order.settingsJson);
      if (!settingsParsed.success) {
        res.status(400).json({ error: 'Invalid order settings' });
        return;
      }

      const rules = getPricingRules(order.printer.pricingConfig);
      const breakdown = calculatePrintPrice({
        documentPages: order.pageCount,
        settings: settingsParsed.data,
        rules,
      });

      const amountPaise = breakdown.totalPaise;
      const { razorpayOrderId, simulated } = await createGatewayOrder(
        amountPaise,
        `order_${order.shortCode}`
      );

      const timeline = appendTimeline(
        order.statusTimeline,
        'PAYMENT_PENDING',
        `Gateway order ${razorpayOrderId}`
      );

      await prisma.$transaction([
        prisma.order.update({
          where: { id: order.id },
          data: {
            amount: amountPaise,
            totalSheets: breakdown.totalSheets,
            status: 'PAYMENT_PENDING',
            statusTimeline: timeline as never,
          },
        }),
        prisma.transaction.create({
          data: {
            transactionId: `INIT-${crypto.randomUUID()}`,
            type: 'PAID',
            razorpayOrderId,
            orderId: order.id,
            amountPaid: amountPaise,
            currency: 'INR',
            status: 'INITIATED',
            printerId: order.printerId,
          },
        }),
      ]);

      res.json({
        orderId: order.id,
        shortCode: order.shortCode,
        razorpayOrderId,
        keyId: config.razorpayKeyId,
        amount: amountPaise,
        currency: 'INR',
        simulated,
        printerName: order.printer.name,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/payments/verify
  router.post('/payments/verify', async (req, res, next) => {
    try {
      const schema = z.object({
        razorpay_order_id: z.string().min(1),
        razorpay_payment_id: z.string().min(1),
        razorpay_signature: z.string().min(1),
        method: z.string().optional(),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid payment verification payload' });
        return;
      }

      const isValid = verifyRazorpaySignature({
        razorpayOrderId: parsed.data.razorpay_order_id,
        razorpayPaymentId: parsed.data.razorpay_payment_id,
        razorpaySignature: parsed.data.razorpay_signature,
      });

      if (!isValid) {
        res.status(400).json({ error: 'Invalid Razorpay signature' });
        return;
      }

      const txn = await prisma.transaction.findFirst({
        where: { razorpayOrderId: parsed.data.razorpay_order_id },
        include: { order: true },
        orderBy: { createdAt: 'desc' },
      });

      if (!txn) {
        res.status(404).json({ error: 'Transaction not found' });
        return;
      }

      const result = await processVerifiedPayment({
        razorpayOrderId: parsed.data.razorpay_order_id,
        razorpayPaymentId: parsed.data.razorpay_payment_id,
        amountPaidPaise: txn.order.amount,
        method: parsed.data.method ?? 'upi',
        paidAt: new Date(),
        io,
      });

      res.json({
        verified: true,
        result: result.status,
        orderId: result.orderId,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/payments/simulate-dev (only when Razorpay keys are placeholders)
  router.post('/payments/simulate-dev', async (req, res, next) => {
    try {
      if (!config.isRazorpaySimulated) {
        res.status(403).json({ error: 'Simulator disabled when live/test Razorpay keys are set' });
        return;
      }

      const schema = z.object({
        razorpayOrderId: z.string().min(1),
        outcome: z.enum(['success', 'failed', 'cancelled']),
        method: z.enum(['upi', 'card', 'netbanking']).default('upi'),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid simulation request' });
        return;
      }

      if (parsed.data.outcome !== 'success') {
        const reason =
          parsed.data.outcome === 'cancelled'
            ? 'payment_cancelled'
            : 'payment_failed';
        const failRes = await processFailedPayment({
          razorpayOrderId: parsed.data.razorpayOrderId,
          reason,
          io,
        });
        res.json({ ok: false, reason, orderId: failRes.orderId });
        return;
      }

      const paymentId = `pay_sim_${crypto.randomBytes(6).toString('hex')}`;
      const signature = crypto
        .createHmac('sha256', config.razorpayKeySecret)
        .update(`${parsed.data.razorpayOrderId}|${paymentId}`)
        .digest('hex');

      const txn = await prisma.transaction.findFirst({
        where: { razorpayOrderId: parsed.data.razorpayOrderId },
        include: { order: true },
        orderBy: { createdAt: 'desc' },
      });

      if (!txn) {
        res.status(404).json({ error: 'Order transaction not found' });
        return;
      }

      const result = await processVerifiedPayment({
        razorpayOrderId: parsed.data.razorpayOrderId,
        razorpayPaymentId: paymentId,
        amountPaidPaise: txn.order.amount,
        method: parsed.data.method,
        upiVpa: parsed.data.method === 'upi' ? 'customer@okaxis' : null,
        cardLast4: parsed.data.method === 'card' ? '4242' : null,
        paidAt: new Date(),
        io,
      });

      res.json({
        ok: true,
        razorpayPaymentId: paymentId,
        razorpaySignature: signature,
        result: result.status,
        orderId: result.orderId,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/orders/:id/status
  router.get('/orders/:id/status', async (req, res, next) => {
    try {
      const order = await prisma.order.findUnique({
        where: { id: req.params.id },
        include: {
          printer: { select: { name: true, token: true } },
          transactions: {
            where: { status: { in: ['SUCCESS', 'FAILED', 'AMOUNT_MISMATCH', 'REFUNDED'] } },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      });

      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      const latestTxn = order.transactions[0] ?? null;

      res.json({
        orderId: order.id,
        shortCode: order.shortCode,
        printerName: order.printer.name,
        printerToken: order.printer.token,
        fileName: order.fileName,
        pageCount: order.pageCount,
        totalSheets: order.totalSheets,
        settings: order.settingsJson,
        amount: order.amount,
        amountPaid: order.amountPaid,
        status: order.status,
        failureReason: order.failureReason,
        statusTimeline: order.statusTimeline,
        createdAt: order.createdAt,
        transaction: latestTxn
          ? {
              transactionId: latestTxn.transactionId,
              status: latestTxn.status,
              method: latestTxn.method,
              paidAt: latestTxn.paidAt,
            }
          : null,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
