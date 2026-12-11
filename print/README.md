# Pratham's Home — QR-Based Self-Service Print System

A complete, production-ready self-service print shop platform:
1. **Customer Web App (`/web`)**: Mobile-first QR flow (no login, no app install, English + Hindi).
2. **Admin Web App (`/admin`)**: Separate secure login (`/admin/login`), `OWNER` & `STAFF` roles, free printing, printer history, transaction ledger, reports, and A4 QR poster generator.
3. **Backend API (`/server`)**: Node.js + Express + TypeScript + Prisma + Socket.IO + Razorpay + Magic-byte file validation + PDF conversion.
4. **Windows Print Agent (`/agent`)**: Electron system tray app that pairs via one-time code, receives paid/approved jobs over WebSocket, applies page-range/n-up/scaling, and prints silently.
5. **Shared (`/shared`)**: Integer-paise pricing engine (`calculatePrintPrice`, `parsePageRange`) & TypeScript types.

---

## 1. Local Setup

### Prerequisites
- **Node.js 20+**
- *(Optional, for Office `.doc/.docx/.pptx/.xlsx` native rendering)* **LibreOffice** (`soffice` in PATH). Without LibreOffice, `.docx`/`.pptx`/`.xlsx` still convert via pure-JS fallback, and images (`JPG`/`PNG`/`WebP`) convert via `sharp` + `pdf-lib`.

### Install & Initialize Database
```powershell
# 1. Install all workspace dependencies
npm.cmd install

# 2. Copy environment template and customize if needed
Copy-Item .env.example .env

# 3. Generate Prisma client, push schema, and seed demo data
npx.cmd prisma generate --schema=server/prisma/schema.prisma
npx.cmd prisma db push --schema=server/prisma/schema.prisma
npm.cmd run seed --workspace=server
```

### Seeded Dev Credentials
- **Customer QR URL**: `http://localhost:5173/p/campus-printer`
- **Admin Login**: `http://localhost:5174/admin/login`
  - **OWNER**: `owner@prathamshome.local` / `ChangeMeStrongPassword!123`
  - **STAFF**: `staff@prathamshome.local` / `StaffPass!123`
- **Print Agent Pairing Code**: `CAMPUS-2026`

---

## 2. Running Everything Locally

Open 4 terminals (or run in background):

```powershell
# Terminal 1: Backend API + Socket.IO (port 4000)
npm.cmd run dev:server

# Terminal 2: Customer Web App (port 5173)
npm.cmd run dev:web

# Terminal 3: Admin Portal (port 5174)
npm.cmd run dev:admin

# Terminal 4: Windows Print Agent (Electron Tray App)
npm.cmd run build --workspace=agent
npm.cmd run start --workspace=agent
```

---

## 3. Testing from a Real Phone

### Option A: Same Wi-Fi (LAN)
1. Find your PC's LAN IP (shown in Vite startup output, e.g. `http://192.168.1.10:5173`).
2. In **Admin -> Printers & QR**, the QR code automatically uses your LAN IP, or you can paste any URL in the override field and download the **QR Poster PDF**.
3. Scan the QR code with your phone camera!

### Option B: Expose Localhost with a Tunnel (ngrok or Cloudflare Tunnel)
```powershell
# Cloudflare Tunnel (no account required for quick tunnels)
cloudflared tunnel --url http://localhost:5173

# OR ngrok
ngrok http 5173
```
Copy the `https://...` tunnel URL into **Admin -> Printers & QR -> Customer App Base URL** to generate a scannable QR code that works over mobile data!

---

## 4. Razorpay Test Mode

By default (when `RAZORPAY_KEY_ID=rzp_test_xxxxxxxxxxxxx`), the app runs in **Simulated Razorpay Test Mode** so you can test UPI/Card success, failure, and cancel without keys.

To use **real Razorpay Test Mode**:
1. Create a Razorpay account and switch to **Test Mode**.
2. Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in `.env`.
3. Configure Razorpay Webhook URL to `https://<your-domain>/api/webhooks/razorpay` for `payment.captured` and `payment.failed` events.

---

## 5. Building the Windows Installer (Print Agent)

```powershell
npm.cmd run dist:win --workspace=agent
```
This builds the NSIS Windows installer in `agent/dist/` using `electron-builder`.

---

## 6. Running All Tests

```powershell
npm.cmd run test:shared
npm.cmd test --workspace=server
```

---

## 7. Production Deployment (VPS + PostgreSQL + Nginx + PM2 / Docker)

1. Switch `provider = "postgresql"` in `server/prisma/schema.prisma` and set `DATABASE_URL="postgresql://..."` in `.env`.
2. Set strong `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `COOKIE_SECURE=true`, and production `CORS_ORIGINS`.
3. Configure `STORAGE_DRIVER=s3` with your S3/R2 bucket credentials.
4. Build all packages:
   ```bash
   npm run build:shared
   npm run build --workspace=server
   npm run build:web
   npm run build --workspace=admin
   ```
5. Serve `/web/dist` and `/admin/dist` via Nginx over HTTPS, reverse-proxy `/api` and `/socket.io` to `http://127.0.0.1:4000` (managed by PM2 or `docker compose up -d`).
