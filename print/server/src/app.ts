import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import type { Server as SocketIOServer } from 'socket.io';
import { config } from './config.js';
import { createPublicRouter } from './routes/public.js';
import { createWebhookRouter } from './routes/webhooks.js';
import { createAgentRouter } from './routes/agent.js';
import { createAdminAuthRouter } from './routes/adminAuth.js';
import { createAdminRouter } from './routes/admin.js';

export function createApp(io?: SocketIOServer) {
  const app = express();

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (config.corsOrigins.includes(origin)) return callback(null, true);
        if (
          config.nodeEnv === 'development' &&
          /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|.+\.ngrok-free\.app|.+\.trycloudflare\.com|.+\.lhr\.life|.+\.localhost\.run)(:\d+)?$/.test(
            origin
          )
        ) {
          return callback(null, true);
        }
        return callback(new Error(`CORS blocked origin: ${origin}`));
      },
      credentials: true,
    })
  );

  // Webhook route MUST receive raw body for HMAC signature verification
  app.use(
    '/api/webhooks',
    express.raw({ type: 'application/json', limit: '1mb' }),
    createWebhookRouter(io)
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.use(
    '/api',
    rateLimit({
      windowMs: 60 * 1000,
      max: 120,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'prathams-home-server' });
  });

  app.use('/api', createPublicRouter(io));
  app.use('/api/agent', createAgentRouter(io));
  app.use('/api/admin/auth', createAdminAuthRouter());
  app.use('/api/admin', createAdminRouter(io));

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const message =
        err instanceof Error ? err.message : 'Internal server error';
      console.error('[ServerError]', message);
      res.status(500).json({ error: message });
    }
  );

  return app;
}
