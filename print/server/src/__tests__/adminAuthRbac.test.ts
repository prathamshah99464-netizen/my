import { PDFDocument } from 'pdf-lib';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { runSeed } from '../seed.js';

const app = createApp();

async function createSamplePdfBuffer(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  return Buffer.from(await doc.save());
}

describe('Phase 4: Admin Auth, RBAC, Lockout & Free Printing', () => {
  beforeAll(async () => {
    await runSeed();
    // Ensure staff & owner accounts are unlocked before test run
    await prisma.adminUser.updateMany({
      data: { failedLoginCount: 0, lockedUntil: null, isActive: true },
    });
  });

  it('returns 401 for unauthenticated requests to /api/admin/*', async () => {
    const res1 = await request(app).get('/api/admin/history');
    expect(res1.status).toBe(401);

    const res2 = await request(app).get('/api/admin/transactions');
    expect(res2.status).toBe(401);

    const res3 = await request(app)
      .post('/api/admin/print-free')
      .set('X-Requested-With', 'XMLHttpRequest');
    expect(res3.status).toBe(401);
  });

  it('enforces STAFF vs OWNER RBAC (403 on refund, settings, users)', async () => {
    const staffAgent = request.agent(app);
    const loginRes = await staffAgent
      .post('/api/admin/auth/login')
      .send({ email: 'staff@prathamshome.local', password: 'StaffPass!123' });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.role).toBe('STAFF');

    // STAFF CAN view history and transactions
    const histRes = await staffAgent.get('/api/admin/history');
    expect(histRes.status).toBe(200);

    // STAFF CANNOT change pricing/settings (403)
    const settingsRes = await staffAgent
      .patch('/api/admin/settings')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ bwPerSidePaise: 50 });
    expect(settingsRes.status).toBe(403);

    // STAFF CANNOT manage users (403)
    const usersRes = await staffAgent.get('/api/admin/users');
    expect(usersRes.status).toBe(403);

    // STAFF CANNOT refund transactions (403)
    const refundRes = await staffAgent
      .post('/api/admin/transactions/some-id/refund')
      .set('X-Requested-With', 'XMLHttpRequest');
    expect(refundRes.status).toBe(403);
  });

  it('locks out account after 5 repeated failed login attempts', async () => {
    const testEmail = 'lockout-test@prathamshome.local';
    const existing = await prisma.adminUser.findUnique({
      where: { email: testEmail },
    });
    if (!existing) {
      await prisma.adminUser.create({
        data: {
          email: testEmail,
          name: 'Lockout User',
          passwordHash: '$2a$10$invalidhashplaceholder000000000000000000000000000',
          role: 'STAFF',
        },
      });
    } else {
      await prisma.adminUser.update({
        where: { email: testEmail },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
    }

    for (let i = 0; i < 5; i++) {
      const r = await request(app)
        .post('/api/admin/auth/login')
        .send({ email: testEmail, password: 'wrong-password' });
      expect(r.status).toBe(401);
    }

    const lockedRes = await request(app)
      .post('/api/admin/auth/login')
      .send({ email: testEmail, password: 'wrong-password' });
    expect(lockedRes.status).toBe(429);
  });

  it('creates ADMIN_FREE order + ₹0 Transaction and excludes it from paid revenue', async () => {
    const ownerAgent = request.agent(app);
    const loginRes = await ownerAgent.post('/api/admin/auth/login').send({
      email: 'owner@prathamshome.local',
      password: 'ChangeMeStrongPassword!123',
    });
    expect(loginRes.status).toBe(200);

    const beforeRep = await ownerAgent.get('/api/admin/reports/summary?range=today');
    const beforeRev = beforeRep.body.totalRevenuePaise;

    const printer = await prisma.printer.findFirst({
      where: { token: 'campus-printer' },
    });
    const pdfBuf = await createSamplePdfBuffer();

    const freeRes = await ownerAgent
      .post('/api/admin/print-free')
      .set('X-Requested-With', 'XMLHttpRequest')
      .field('printerId', printer!.id)
      .field('note', 'college notice')
      .field(
        'settings',
        JSON.stringify({
          colorMode: 'COLOR',
          printStyle: 'SINGLE',
          paperSize: 'A4',
          orientation: 'AUTO',
          scaling: 'FIT',
          nup: 1,
          pageRange: 'ALL',
          copies: 1,
        })
      )
      .attach('file', pdfBuf, 'notice.pdf');

    expect(freeRes.status).toBe(201);
    expect(freeRes.body.amountPaid).toBe(0);
    expect(freeRes.body.normalPricePaise).toBe(500);
    expect(freeRes.body.status).toBe('QUEUED');

    const txn = await prisma.transaction.findUnique({
      where: { transactionId: `FREE-${freeRes.body.shortCode}` },
    });
    expect(txn).not.toBeNull();
    expect(txn?.type).toBe('ADMIN_FREE');
    expect(txn?.amountPaid).toBe(0);

    const afterRep = await ownerAgent.get('/api/admin/reports/summary?range=today');
    expect(afterRep.body.totalRevenuePaise).toBe(beforeRev);
  });
});
