import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

dotenv.config({ path: path.join(rootDir, '.env') });

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 4000),
  appDomain: process.env.APP_DOMAIN ?? 'http://localhost:5173',
  adminDomain: process.env.ADMIN_DOMAIN ?? 'http://localhost:5174',
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:5174')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  uploadDir: path.resolve(rootDir, process.env.UPLOAD_DIR ?? './uploads'),
  maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB ?? 25),
  fileRetentionHours: Number(process.env.FILE_RETENTION_HOURS ?? 2),
  razorpayKeyId: process.env.RAZORPAY_KEY_ID ?? 'rzp_test_xxxxxxxxxxxxx',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET ?? 'dev_razorpay_secret_change_me',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? 'dev_webhook_secret_change_me',
  isRazorpaySimulated:
    !process.env.RAZORPAY_KEY_ID ||
    process.env.RAZORPAY_KEY_ID === 'rzp_test_xxxxxxxxxxxxx',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET ?? 'dev-refresh-secret',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
};
