import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import type { Server as SocketIOServer } from 'socket.io';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { appendTimeline } from './orders.js';
import { emitPrintJobToAgent } from './agentHub.js';

let razorpayClient: Razorpay | null = null;

function getRazorpayClient(): Razorpay | null {
  if (config.isRazorpaySimulated) return null;
  if (!razorpayClient) {
    razorpayClient = new Razorpay({
      key_id: config.razorpayKeyId,
      key_secret: config.razorpayKeySecret,
    });
  }
  return razorpayClient;
}

export async function createGatewayOrder(
  amountPaise: number,
  receipt: string
): Promise<{ razorpayOrderId: string; simulated: boolean }> {
  const client = getRazorpayClient();
  if (!client) {
    return {
      razorpayOrderId: `order_sim_${crypto.randomBytes(8).toString('hex')}`,
      simulated: true,
    };
  }

  const rzpOrder = await client.orders.create({
    amount: amountPaise,
    currency: 'INR',
    receipt,
  });

  return {
    razorpayOrderId: rzpOrder.id,
    simulated: false,
  };
}

export function verifyRazorpaySignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): boolean {
  const expected = crypto
    .createHmac('sha256', config.razorpayKeySecret)
    .update(`${params.razorpayOrderId}|${params.razorpayPaymentId}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(params.razorpaySignature, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function verifyWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string
): boolean {
  const expected = crypto
    .createHmac('sha256', config.razorpayWebhookSecret)
    .update(rawBody)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(signatureHeader, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export interface VerifiedPaymentInput {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  amountPaidPaise: number;
  method?: string | null;
  upiVpa?: string | null;
  cardLast4?: string | null;
  paidAt?: Date;
  rawPayload?: unknown;
  io?: SocketIOServer;
}

export async function processVerifiedPayment(input: VerifiedPaymentInput): Promise<{
  status: 'SUCCESS' | 'ALREADY_PROCESSED' | 'AMOUNT_MISMATCH' | 'NOT_FOUND';
  orderId?: string;
}> {
  // 1. Idempotency check: if this transactionId is already recorded as SUCCESS, do nothing
  const existingByTxnId = await prisma.transaction.findUnique({
    where: { transactionId: input.razorpayPaymentId },
  });
  if (existingByTxnId && existingByTxnId.status === 'SUCCESS') {
    return { status: 'ALREADY_PROCESSED', orderId: existingByTxnId.orderId };
  }

  // 2. Find the INITIATED transaction for this razorpayOrderId
  const initiatedTxn = await prisma.transaction.findFirst({
    where: { razorpayOrderId: input.razorpayOrderId },
    include: { order: true },
    orderBy: { createdAt: 'desc' },
  });

  if (!initiatedTxn) {
    return { status: 'NOT_FOUND' };
  }

  const order = initiatedTxn.order;

  // 3. Verify exact amount match (server-computed integer paise)
  if (input.amountPaidPaise !== order.amount) {
    await prisma.transaction.update({
      where: { id: initiatedTxn.id },
      data: {
        transactionId: input.razorpayPaymentId,
        amountPaid: input.amountPaidPaise,
        status: 'AMOUNT_MISMATCH',
        method: input.method ?? null,
        upiVpa: input.upiVpa ?? null,
        cardLast4: input.cardLast4 ?? null,
        failureReason: `Expected ${order.amount} paise, got ${input.amountPaidPaise} paise`,
        rawWebhookPayload: (input.rawPayload ?? undefined) as never,
      },
    });
    return { status: 'AMOUNT_MISMATCH', orderId: order.id };
  }

  // 4. Atomically mark Transaction SUCCESS and Order PAID -> QUEUED
  const paidAt = input.paidAt ?? new Date();
  let timeline = appendTimeline(order.statusTimeline, 'PAID', `Txn ${input.razorpayPaymentId}`);
  timeline = appendTimeline(timeline, 'QUEUED', 'Queued for printing');

  await prisma.$transaction([
    prisma.transaction.update({
      where: { id: initiatedTxn.id },
      data: {
        transactionId: input.razorpayPaymentId,
        amountPaid: input.amountPaidPaise,
        status: 'SUCCESS',
        method: input.method ?? null,
        upiVpa: input.upiVpa ?? null,
        cardLast4: input.cardLast4 ?? null,
        paidAt,
        rawWebhookPayload: (input.rawPayload ?? undefined) as never,
      },
    }),
    prisma.order.update({
      where: { id: order.id },
      data: {
        amountPaid: input.amountPaidPaise,
        status: 'QUEUED',
        statusTimeline: timeline as never,
      },
    }),
  ]);

  input.io?.to(`order:${order.id}`).emit('order:status', {
    orderId: order.id,
    status: 'QUEUED',
    statusTimeline: timeline,
  });

  await emitPrintJobToAgent(input.io, order);

  return { status: 'SUCCESS', orderId: order.id };
}

export async function processFailedPayment(input: {
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  reason: string;
  rawPayload?: unknown;
  io?: SocketIOServer;
}): Promise<{ orderId?: string }> {
  const txn = await prisma.transaction.findFirst({
    where: { razorpayOrderId: input.razorpayOrderId },
    include: { order: true },
    orderBy: { createdAt: 'desc' },
  });

  if (!txn) return {};
  if (txn.status === 'SUCCESS') return { orderId: txn.orderId };

  const order = txn.order;
  const timeline = appendTimeline(order.statusTimeline, 'FAILED', input.reason);

  await prisma.$transaction([
    prisma.transaction.update({
      where: { id: txn.id },
      data: {
        ...(input.razorpayPaymentId ? { transactionId: input.razorpayPaymentId } : {}),
        status: 'FAILED',
        failureReason: input.reason,
        rawWebhookPayload: (input.rawPayload ?? undefined) as never,
      },
    }),
    prisma.order.update({
      where: { id: order.id },
      data: {
        status: 'FAILED',
        failureReason: input.reason,
        statusTimeline: timeline as never,
      },
    }),
  ]);

  input.io?.to(`order:${order.id}`).emit('order:status', {
    orderId: order.id,
    status: 'FAILED',
    failureReason: input.reason,
    statusTimeline: timeline,
  });

  return { orderId: order.id };
}
