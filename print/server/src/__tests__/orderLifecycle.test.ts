import crypto from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { runSeed } from '../seed.js';
import {
  handleAgentJobStatusUpdate,
  hashAgentToken,
} from '../services/agentHub.js';

const app = createApp();

async function createSamplePdfBuffer(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  return Buffer.from(await doc.save());
}

describe('Phase 5: Order State Machine, Agent Security & QR Poster', () => {
  let printerId: string;
  let rawAgentToken: string;

  beforeAll(async () => {
    await runSeed();
    const printer = await prisma.printer.findUnique({
      where: { token: 'campus-printer' },
    });
    printerId = printer!.id;

    rawAgentToken = `agt_test_${crypto.randomBytes(12).toString('hex')}`;
    await prisma.agentToken.create({
      data: {
        printerId,
        tokenHash: hashAgentToken(rawAgentToken),
      },
    });
  });

  it('blocks agent from downloading PDF of unpaid UPLOADED order (403)', async () => {
    const pdfBuf = await createSamplePdfBuffer();
    const uploadRes = await request(app)
      .post('/api/orders')
      .field('printerToken', 'campus-printer')
      .attach('file', pdfBuf, 'unpaid.pdf');

    expect(uploadRes.status).toBe(201);
    const { orderId } = uploadRes.body;

    const dlRes = await request(app)
      .get(`/api/agent/orders/${orderId}/pdf`)
      .set('Authorization', `Bearer ${rawAgentToken}`);

    expect(dlRes.status).toBe(403);
  });

  it('transitions ADMIN_FREE order QUEUED -> PRINTING -> PRINTED and deletes file', async () => {
    const ownerAgent = request.agent(app);
    await ownerAgent.post('/api/admin/auth/login').send({
      email: 'owner@prathamshome.local',
      password: 'ChangeMeStrongPassword!123',
    });

    const pdfBuf = await createSamplePdfBuffer();
    const freeRes = await ownerAgent
      .post('/api/admin/print-free')
      .set('X-Requested-With', 'XMLHttpRequest')
      .field('printerId', printerId)
      .field('note', 'lifecycle test')
      .field(
        'settings',
        JSON.stringify({
          colorMode: 'BW',
          printStyle: 'SINGLE',
          paperSize: 'A4',
          orientation: 'AUTO',
          scaling: 'FIT',
          nup: 1,
          pageRange: 'ALL',
          copies: 1,
        })
      )
      .attach('file', pdfBuf, 'free-lifecycle.pdf');

    expect(freeRes.status).toBe(201);
    const { orderId } = freeRes.body;

    // Agent can download QUEUED PDF
    const dlRes = await request(app)
      .get(`/api/agent/orders/${orderId}/pdf`)
      .set('Authorization', `Bearer ${rawAgentToken}`);
    expect(dlRes.status).toBe(200);

    // Transition to PRINTING
    const printingRes = await handleAgentJobStatusUpdate({
      printerId,
      orderId,
      status: 'PRINTING',
    });
    expect(printingRes.ok).toBe(true);

    // Transition to PRINTED (deletes fileKey)
    const printedRes = await handleAgentJobStatusUpdate({
      printerId,
      orderId,
      status: 'PRINTED',
    });
    expect(printedRes.ok).toBe(true);

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    expect(order?.status).toBe('PRINTED');
    expect(order?.fileKey).toBeNull();
  });

  it('generates QR PNG and A4 Poster PDF for printer', async () => {
    const ownerAgent = request.agent(app);
    await ownerAgent.post('/api/admin/auth/login').send({
      email: 'owner@prathamshome.local',
      password: 'ChangeMeStrongPassword!123',
    });

    const qrRes = await ownerAgent.get(
      `/api/admin/printers/${printerId}/qr.png?baseUrl=https://print.example.com`
    );
    expect(qrRes.status).toBe(200);
    expect(qrRes.headers['content-type']).toContain('image/png');

    const posterRes = await ownerAgent.get(
      `/api/admin/printers/${printerId}/poster.pdf?baseUrl=https://print.example.com`
    );
    expect(posterRes.status).toBe(200);
    expect(posterRes.headers['content-type']).toContain('application/pdf');
  });
});
