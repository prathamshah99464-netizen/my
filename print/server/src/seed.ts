import bcrypt from 'bcryptjs';
import { prisma } from './db.js';

export async function runSeed() {
  const shop = await prisma.shop.upsert({
    where: { id: 'default-shop' },
    update: {},
    create: {
      id: 'default-shop',
      name: "Pratham's Home",
      isOpen: true,
      maxFileSizeMb: 25,
      maxCopies: 50,
      supportedPaperSizes: ['A4', 'A3', 'LETTER'],
    },
  });

  const printer = await prisma.printer.upsert({
    where: { token: 'campus-printer' },
    update: {},
    create: {
      id: 'default-campus-printer',
      shopId: shop.id,
      token: 'campus-printer',
      name: 'Campus Printer',
      status: 'ONLINE',
      lastHeartbeat: new Date(),
      agentVersion: '1.0.0',
      isActive: true,
    },
  });

  await prisma.pricingConfig.upsert({
    where: { printerId: printer.id },
    update: {},
    create: {
      shopId: shop.id,
      printerId: printer.id,
      bwPerSidePaise: 100,
      colorPerSidePaise: 500,
      duplexDiscountBps: 1000,
      a3MultiplierBps: 20000,
      minOrderPaise: 0,
      serviceFeePaise: 0,
      gstBps: 0,
    },
  });

  const ownerEmail =
    process.env.SEED_OWNER_EMAIL ?? 'owner@prathamshome.local';
  const ownerName = process.env.SEED_OWNER_NAME ?? 'Pratham';
  const ownerPassword =
    process.env.SEED_OWNER_PASSWORD ?? 'ChangeMeStrongPassword!123';

  const ownerHash = await bcrypt.hash(ownerPassword, 10);

  await prisma.adminUser.upsert({
    where: { email: ownerEmail },
    update: {},
    create: {
      email: ownerEmail,
      name: ownerName,
      passwordHash: ownerHash,
      role: 'OWNER',
      isActive: true,
    },
  });

  const staffHash = await bcrypt.hash('StaffPass!123', 10);
  await prisma.adminUser.upsert({
    where: { email: 'staff@prathamshome.local' },
    update: {},
    create: {
      email: 'staff@prathamshome.local',
      name: 'Counter Staff',
      passwordHash: staffHash,
      role: 'STAFF',
      dailyFreePageLimit: 50,
      isActive: true,
    },
  });

  const existingPairing = await prisma.agentToken.findFirst({
    where: { printerId: printer.id, isRevoked: false },
  });

  if (!existingPairing) {
    await prisma.agentToken.create({
      data: {
        printerId: printer.id,
        tokenHash: `pending-${printer.id}`,
        pairingCode: 'CAMPUS-2026',
        pairingExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
  }

  console.log('Seeded shop, Campus Printer (token: campus-printer, pairingCode: CAMPUS-2026), OWNER & STAFF users.');
}

// Allow running directly via `tsx src/seed.ts`
if (
  process.argv[1] &&
  (process.argv[1].endsWith('seed.ts') || process.argv[1].endsWith('seed.js'))
) {
  runSeed()
    .then(() => prisma.$disconnect())
    .catch(async (err) => {
      console.error(err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
