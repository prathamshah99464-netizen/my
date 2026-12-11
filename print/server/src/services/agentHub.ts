import crypto from 'node:crypto';
import type { Server as SocketIOServer } from 'socket.io';
import { prisma } from '../db.js';
import { appendTimeline } from './orders.js';
import { deleteStoredFile } from './storage.js';

export function hashAgentToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export interface AgentJobPayload {
  orderId: string;
  shortCode: string;
  source: string;
  fileName: string;
  pageCount: number;
  totalSheets: number;
  settings: unknown;
  pdfUrl: string;
}

export function toAgentJobPayload(order: {
  id: string;
  shortCode: string;
  source: string;
  fileName: string;
  pageCount: number;
  totalSheets: number;
  settingsJson: unknown;
}): AgentJobPayload {
  return {
    orderId: order.id,
    shortCode: order.shortCode,
    source: order.source,
    fileName: order.fileName,
    pageCount: order.pageCount,
    totalSheets: order.totalSheets,
    settings: order.settingsJson,
    pdfUrl: `/api/agent/orders/${order.id}/pdf`,
  };
}

export async function emitPrintJobToAgent(
  io: SocketIOServer | undefined,
  order: {
    id: string;
    printerId: string;
    shortCode: string;
    source: string;
    fileName: string;
    pageCount: number;
    totalSheets: number;
    settingsJson: unknown;
  }
): Promise<void> {
  if (!io) return;
  const agentNs = io.of('/agent');
  agentNs
    .to(`printer:${order.printerId}`)
    .emit('agent:new_job', toAgentJobPayload(order));
}

export async function handleAgentJobStatusUpdate(params: {
  io?: SocketIOServer;
  printerId: string;
  orderId: string;
  status: 'PRINTING' | 'PRINTED' | 'FAILED';
  failureReason?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const order = await prisma.order.findUnique({
    where: { id: params.orderId },
  });

  if (!order || order.printerId !== params.printerId) {
    return { ok: false, error: 'Order not found for this printer' };
  }

  // Only allow valid transitions from QUEUED or PRINTING
  if (!['QUEUED', 'PRINTING'].includes(order.status)) {
    return { ok: false, error: `Invalid order state: ${order.status}` };
  }

  const timeline = appendTimeline(
    order.statusTimeline,
    params.status,
    params.failureReason
  );

  let nextFileKey = order.fileKey;
  if (params.status === 'PRINTED') {
    await deleteStoredFile(order.fileKey);
    nextFileKey = null;
  }

  await prisma.order.update({
    where: { id: order.id },
    data: {
      status: params.status,
      failureReason: params.failureReason ?? null,
      fileKey: nextFileKey,
      statusTimeline: timeline as never,
    },
  });

  // Notify customer Screen E in real time
  params.io?.to(`order:${order.id}`).emit('order:status', {
    orderId: order.id,
    status: params.status,
    failureReason: params.failureReason ?? null,
    statusTimeline: timeline,
  });

  return { ok: true };
}

export function setupAgentNamespace(io: SocketIOServer): void {
  const agentNs = io.of('/agent');

  agentNs.use(async (socket, next) => {
    try {
      const token =
        (socket.handshake.auth?.token as string | undefined) ||
        (socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '') ??
          '');

      if (!token) {
        return next(new Error('Missing agent token'));
      }

      const tokenHash = hashAgentToken(token);
      const agentToken = await prisma.agentToken.findUnique({
        where: { tokenHash },
        include: { printer: true },
      });

      if (!agentToken || agentToken.isRevoked || !agentToken.printer.isActive) {
        return next(new Error('Invalid or revoked agent token'));
      }

      socket.data.printerId = agentToken.printerId;
      socket.data.agentTokenId = agentToken.id;
      return next();
    } catch (err) {
      return next(err instanceof Error ? err : new Error('Auth error'));
    }
  });

  agentNs.on('connection', async (socket) => {
    const printerId = socket.data.printerId as string;
    const agentTokenId = socket.data.agentTokenId as string;
    const agentVersion = String(
      socket.handshake.auth?.agentVersion ?? '1.0.0'
    );

    socket.join(`printer:${printerId}`);

    await prisma.$transaction([
      prisma.printer.update({
        where: { id: printerId },
        data: {
          status: 'ONLINE',
          lastHeartbeat: new Date(),
          agentVersion,
        },
      }),
      prisma.agentToken.update({
        where: { id: agentTokenId },
        data: { lastUsedAt: new Date() },
      }),
    ]);

    // Send any pending QUEUED jobs immediately on connect
    const pendingOrders = await prisma.order.findMany({
      where: { printerId, status: 'QUEUED' },
      orderBy: { createdAt: 'asc' },
    });

    for (const order of pendingOrders) {
      socket.emit('agent:new_job', toAgentJobPayload(order));
    }

    socket.on(
      'agent:heartbeat',
      async (data: { status?: 'ONLINE' | 'OUT_OF_PAPER'; agentVersion?: string }) => {
        const nextStatus =
          data?.status === 'OUT_OF_PAPER' ? 'OUT_OF_PAPER' : 'ONLINE';
        await prisma.$transaction([
          prisma.printer.update({
            where: { id: printerId },
            data: {
              status: nextStatus,
              lastHeartbeat: new Date(),
              ...(data?.agentVersion ? { agentVersion: data.agentVersion } : {}),
            },
          }),
          prisma.agentToken.update({
            where: { id: agentTokenId },
            data: { lastUsedAt: new Date() },
          }),
        ]);
      }
    );

    socket.on(
      'agent:job_status',
      async (
        data: {
          orderId: string;
          status: 'PRINTING' | 'PRINTED' | 'FAILED';
          failureReason?: string;
        },
        ack?: (res: { ok: boolean; error?: string }) => void
      ) => {
        const res = await handleAgentJobStatusUpdate({
          io,
          printerId,
          orderId: data.orderId,
          status: data.status,
          failureReason: data.failureReason,
        });
        ack?.(res);
      }
    );

    socket.on('disconnect', async () => {
      // Only mark OFFLINE if no other sockets are connected for this printer
      const sockets = await agentNs.in(`printer:${printerId}`).fetchSockets();
      if (sockets.length === 0) {
        await prisma.printer.update({
          where: { id: printerId },
          data: { status: 'OFFLINE' },
        });
      }
    });
  });
}
