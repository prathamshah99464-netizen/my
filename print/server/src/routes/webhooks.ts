import express from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import {
  processFailedPayment,
  processVerifiedPayment,
  verifyWebhookSignature,
} from '../services/payments.js';

export function createWebhookRouter(io?: SocketIOServer) {
  const router = express.Router();

  // POST /api/webhooks/razorpay
  // Must be mounted with express.raw({ type: 'application/json' })
  router.post('/razorpay', async (req, res, next) => {
    try {
      const signature = req.headers['x-razorpay-signature'];
      if (typeof signature !== 'string' || !signature) {
        res.status(400).json({ error: 'Missing x-razorpay-signature header' });
        return;
      }

      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(JSON.stringify(req.body));

      if (!verifyWebhookSignature(rawBody, signature)) {
        res.status(401).json({ error: 'Invalid webhook signature' });
        return;
      }

      const payload = JSON.parse(rawBody.toString('utf8'));
      const event = payload?.event as string | undefined;
      const paymentEntity = payload?.payload?.payment?.entity;

      if (!paymentEntity) {
        res.json({ received: true, ignored: true });
        return;
      }

      const razorpayOrderId = paymentEntity.order_id as string | undefined;
      const razorpayPaymentId = paymentEntity.id as string | undefined;

      if (!razorpayOrderId || !razorpayPaymentId) {
        res.json({ received: true, ignored: true });
        return;
      }

      if (event === 'payment.captured' || event === 'order.paid') {
        const amountPaidPaise = Number(paymentEntity.amount ?? 0);
        const paidAt = paymentEntity.created_at
          ? new Date(Number(paymentEntity.created_at) * 1000)
          : new Date();

        const result = await processVerifiedPayment({
          razorpayOrderId,
          razorpayPaymentId,
          amountPaidPaise,
          method: paymentEntity.method ?? null,
          upiVpa: paymentEntity.vpa ?? null,
          cardLast4: paymentEntity.card?.last4 ?? null,
          paidAt,
          rawPayload: payload,
          io,
        });

        res.json({ received: true, status: result.status });
        return;
      }

      if (event === 'payment.failed') {
        const reason =
          paymentEntity.error_description ||
          paymentEntity.error_reason ||
          'payment_failed';

        await processFailedPayment({
          razorpayOrderId,
          razorpayPaymentId,
          reason,
          rawPayload: payload,
          io,
        });

        res.json({ received: true, status: 'FAILED' });
        return;
      }

      res.json({ received: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
