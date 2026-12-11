import crypto from 'node:crypto';
import request from 'supertest';
import { PDFDocument } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { runSeed } from '../seed.js';

const app = createApp();

async function createSamplePdfBuffer(pages = 2): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    doc.addPage([595, 842]);
  }
  const bytes = await doc.save();
  return Buffer.from(bytes);
}

function signWebhook(body: object): string {
  return crypto
    .createHmac('sha256', config.razorpayWebhookSecret)
    .update(JSON.stringify(body))
    .digest('hex');
}

describe('Phase 2: Orders, Razorpay & Webhook Ledger', () => {
  beforeAll(async () => {
    await runSeed();
  });

  it('rejects fake PDF with invalid magic bytes', async () => {
    const res = await request(app)
      .post('/api/orders')
      .field('printerToken', 'campus-printer')
      .attach('file', Buffer.from('NOT A REAL PDF FILE'), 'fake.pdf');

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Unsupported');
  });

  it('uploads PDF, counts pages, recomputes price server-side, and processes idempotent webhook', async () => {
    const pdfBuf = await createSamplePdfBuffer(3);

    // 1. Upload
    const uploadRes = await request(app)
      .post('/api/orders')
      .field('printerToken', 'campus-printer')
      .attach('file', pdfBuf, 'notes.pdf');

    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.pageCount).toBe(3);
    const { orderId } = uploadRes.body;

    // 2. Update settings (Color, 2 copies = 3 * 2 * 500 = 3000 paise)
    const settingsRes = await request(app)
      .post(`/api/orders/${orderId}/settings`)
      .send({
        colorMode: 'COLOR',
        printStyle: 'SINGLE',
        paperSize: 'A4',
        orientation: 'AUTO',
        scaling: 'FIT',
        nup: 1,
        pageRange: 'ALL',
        copies: 2,
      });

    expect(settingsRes.status).toBe(200);
    expect(settingsRes.body.amount).toBe(3000);

    // 3. Create payment order (ignores any client price)
    const payOrderRes = await request(app)
      .post('/api/payments/create-order')
      .send({ orderId, clientAmount: 1 });

    expect(payOrderRes.status).toBe(200);
    expect(payOrderRes.body.amount).toBe(3000);
    const { razorpayOrderId } = payOrderRes.body;

    // 4. Send verified webhook
    const paymentId = `pay_test_${crypto.randomBytes(4).toString('hex')}`;
    const webhookBody = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: razorpayOrderId,
            amount: 3000,
            method: 'upi',
            vpa: 'test@upi',
            created_at: Math.floor(Date.now() / 1000),
          },
        },
      },
    };

    const sig = signWebhook(webhookBody);

    const wh1 = await request(app)
      .post('/api/webhooks/razorpay')
      .set('x-razorpay-signature', sig)
      .send(webhookBody);
    expect(wh1.status).toBe(200);
    expect(wh1.body.status).toBe('SUCCESS');

    // 5. Duplicate webhook must be idempotent
    const wh2 = await request(app)
      .post('/api/webhooks/razorpay')
      .set('x-razorpay-signature', sig)
      .send(webhookBody);
    expect(wh2.status).toBe(200);
    expect(wh2.body.status).toBe('ALREADY_PROCESSED');

    const txns = await prisma.transaction.findMany({
      where: { orderId, status: 'SUCCESS' },
    });
    expect(txns).toHaveLength(1);

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    expect(order?.status).toBe('QUEUED');
  });

  it('blocks printing on AMOUNT_MISMATCH', async () => {
    const pdfBuf = await createSamplePdfBuffer(2);
    const uploadRes = await request(app)
      .post('/api/orders')
      .field('printerToken', 'campus-printer')
      .attach('file', pdfBuf, 'mismatch.pdf');

    const { orderId } = uploadRes.body;
    const payOrderRes = await request(app)
      .post('/api/payments/create-order')
      .send({ orderId });

    const { razorpayOrderId } = payOrderRes.body;
    const paymentId = `pay_mis_${crypto.randomBytes(4).toString('hex')}`;

    const webhookBody = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: razorpayOrderId,
            amount: 50, // Tampered / mismatched! Expected 200 paise
            method: 'upi',
          },
        },
      },
    };

    const wh = await request(app)
      .post('/api/webhooks/razorpay')
      .set('x-razorpay-signature', signWebhook(webhookBody))
      .send(webhookBody);

    expect(wh.status).toBe(200);
    expect(wh.body.status).toBe('AMOUNT_MISMATCH');

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    expect(order?.status).toBe('PAYMENT_PENDING');
  });

  it('never queues failed payment for printing', async () => {
    const pdfBuf = await createSamplePdfBuffer(1);
    const uploadRes = await request(app)
      .post('/api/orders')
      .field('printerToken', 'campus-printer')
      .attach('file', pdfBuf, 'fail.pdf');

    const { orderId } = uploadRes.body;
    const payOrderRes = await request(app)
      .post('/api/payments/create-order')
      .send({ orderId });

    const { razorpayOrderId } = payOrderRes.body;
    const webhookBody = {
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: `pay_fail_${crypto.randomBytes(4).toString('hex')}`,
            order_id: razorpayOrderId,
            error_description: 'UPI payment declined',
          },
        },
      },
    };

    const wh = await request(app)
      .post('/api/webhooks/razorpay')
      .set('x-razorpay-signature', signWebhook(webhookBody))
      .send(webhookBody);

    expect(wh.status).toBe(200);
    expect(wh.body.status).toBe('FAILED');

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    expect(order?.status).toBe('FAILED');
  });
});
