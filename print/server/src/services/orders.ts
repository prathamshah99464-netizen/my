import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../db.js';
import { deleteStoredFile } from './storage.js';

export const PrintSettingsSchema = z.object({
  colorMode: z.enum(['BW', 'COLOR']),
  printStyle: z.enum(['SINGLE', 'DOUBLE']),
  paperSize: z.enum(['A4', 'A3', 'LETTER']),
  orientation: z.enum(['AUTO', 'PORTRAIT', 'LANDSCAPE']),
  scaling: z.enum(['FIT', 'ACTUAL', 'FILL']),
  nup: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(4),
    z.literal(6),
    z.literal(9),
  ]),
  pageRange: z.string().max(100),
  copies: z.number().int().min(1).max(100),
});

export interface TimelineEntry {
  status: string;
  at: string;
  note?: string;
}

export function appendTimeline(
  existing: unknown,
  status: string,
  note?: string
): TimelineEntry[] {
  const list = Array.isArray(existing) ? [...(existing as TimelineEntry[])] : [];
  list.push({
    status,
    at: new Date().toISOString(),
    ...(note ? { note } : {}),
  });
  return list;
}

export async function generateUniqueShortCode(): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = String(crypto.randomInt(1000, 9999));
    const existing = await prisma.order.findUnique({
      where: { shortCode: code },
      select: { id: true },
    });
    if (!existing) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

/**
 * Expires unpaid customer orders older than 30 minutes and deletes their uploaded files.
 */
export async function expireOldUnpaidOrders(): Promise<number> {
  const now = new Date();
  const expiredOrders = await prisma.order.findMany({
    where: {
      source: 'CUSTOMER',
      status: { in: ['CREATED', 'UPLOADED', 'PAYMENT_PENDING'] },
      expiresAt: { lt: now },
    },
    select: { id: true, fileKey: true, statusTimeline: true },
  });

  for (const order of expiredOrders) {
    await deleteStoredFile(order.fileKey);
    await prisma.order.update({
      where: { id: order.id },
      data: {
        status: 'EXPIRED',
        fileKey: null,
        statusTimeline: appendTimeline(
          order.statusTimeline,
          'EXPIRED',
          'Unpaid order expired after 30 minutes'
        ) as never,
      },
    });
  }

  return expiredOrders.length;
}
