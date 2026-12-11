import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { createApp } from './app.js';
import { config } from './config.js';
import { setupAgentNamespace } from './services/agentHub.js';
import { expireOldUnpaidOrders } from './services/orders.js';
import { ensureUploadDir } from './services/storage.js';

async function main() {
  await ensureUploadDir();

  const httpServer = http.createServer();
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: config.corsOrigins,
      credentials: true,
    },
  });

  io.on('connection', (socket) => {
    socket.on('order:subscribe', (orderId: string) => {
      if (typeof orderId === 'string' && orderId.length > 0) {
        socket.join(`order:${orderId}`);
      }
    });
  });

  setupAgentNamespace(io);

  const app = createApp(io);
  httpServer.on('request', app);

  // Periodically expire unpaid customer orders older than 30 minutes
  setInterval(() => {
    expireOldUnpaidOrders().catch((err) => {
      console.error('[ExpiryCleanup]', err);
    });
  }, 5 * 60 * 1000);

  httpServer.listen(config.port, '0.0.0.0', () => {
    console.log(
      `Pratham's Home server listening on http://localhost:${config.port} (Razorpay simulated: ${config.isRazorpaySimulated})`
    );
  });
}

main().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
