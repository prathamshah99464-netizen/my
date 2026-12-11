import crypto from 'node:crypto';
import express from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import { prisma } from '../db.js';
import {
  handleAgentJobStatusUpdate,
  hashAgentToken,
  toAgentJobPayload,
} from '../services/agentHub.js';
import { readPdfFile } from '../services/storage.js';

async function authenticateAgentRequest(
  req: express.Request,
  res: express.Response
): Promise<{ printerId: string; agentTokenId: string } | null> {
  const auth = req.headers.authorization;
  const token = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Missing agent bearer token' });
    return null;
  }

  const tokenHash = hashAgentToken(token);
  const record = await prisma.agentToken.findUnique({
    where: { tokenHash },
    include: { printer: true },
  });

  if (!record || record.isRevoked || !record.printer.isActive) {
    res.status(401).json({ error: 'Invalid or revoked agent token' });
    return null;
  }

  return { printerId: record.printerId, agentTokenId: record.id };
}

export function createAgentRouter(io?: SocketIOServer) {
  const router = express.Router();

  // POST /api/agent/pair
  router.post('/pair', async (req, res, next) => {
    try {
      const schema = z.object({
        pairingCode: z.string().min(4).max(32),
        agentVersion: z.string().optional(),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid pairing code format' });
        return;
      }

      const code = parsed.data.pairingCode.trim().toUpperCase();
      const tokenRecord = await prisma.agentToken.findUnique({
        where: { pairingCode: code },
        include: { printer: { include: { shop: true } } },
      });

      if (
        !tokenRecord ||
        tokenRecord.isRevoked ||
        !tokenRecord.pairingExpiresAt ||
        tokenRecord.pairingExpiresAt < new Date()
      ) {
        res.status(400).json({ error: 'Invalid or expired pairing code' });
        return;
      }

      const rawToken = `agt_${crypto.randomBytes(32).toString('hex')}`;
      const tokenHash = hashAgentToken(rawToken);

      await prisma.$transaction([
        prisma.agentToken.update({
          where: { id: tokenRecord.id },
          data: {
            tokenHash,
            pairingCode: null,
            pairingExpiresAt: null,
            lastUsedAt: new Date(),
          },
        }),
        prisma.printer.update({
          where: { id: tokenRecord.printerId },
          data: {
            agentVersion: parsed.data.agentVersion ?? '1.0.0',
          },
        }),
      ]);

      res.json({
        agentToken: rawToken,
        printerId: tokenRecord.printer.id,
        printerName: tokenRecord.printer.name,
        shopName: tokenRecord.printer.shop.name,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/agent/jobs/pending (HTTP polling fallback)
  router.get('/jobs/pending', async (req, res, next) => {
    try {
      const auth = await authenticateAgentRequest(req, res);
      if (!auth) return;

      const orders = await prisma.order.findMany({
        where: { printerId: auth.printerId, status: 'QUEUED' },
        orderBy: { createdAt: 'asc' },
      });

      res.json({ jobs: orders.map(toAgentJobPayload) });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/agent/orders/:id/pdf (securely download PDF for printing)
  router.get('/orders/:id/pdf', async (req, res, next) => {
    try {
      const auth = await authenticateAgentRequest(req, res);
      if (!auth) return;

      const order = await prisma.order.findUnique({
        where: { id: req.params.id },
      });

      if (!order || order.printerId !== auth.printerId) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      // Only allow download for paid/admin-approved QUEUED or PRINTING jobs
      if (!['QUEUED', 'PRINTING'].includes(order.status) || !order.fileKey) {
        res.status(403).json({
          error: `Order is not printable (status: ${order.status})`,
        });
        return;
      }

      const pdfBuffer = await readPdfFile(order.fileKey);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="order-${order.shortCode}.pdf"`
      );
      res.send(pdfBuffer);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/agent/orders/:id/status (HTTP fallback for status updates)
  router.post('/orders/:id/status', async (req, res, next) => {
    try {
      const auth = await authenticateAgentRequest(req, res);
      if (!auth) return;

      const schema = z.object({
        status: z.enum(['PRINTING', 'PRINTED', 'FAILED']),
        failureReason: z.string().optional(),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid status payload' });
        return;
      }

      const result = await handleAgentJobStatusUpdate({
        io,
        printerId: auth.printerId,
        orderId: req.params.id,
        status: parsed.data.status,
        failureReason: parsed.data.failureReason,
      });

      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
