import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  Tray,
} from 'electron';
import { io, type Socket } from 'socket.io-client';
import type { PrintSettings } from '@pratham/shared';
import { ConfigStore, type QueuedJob } from './configStore';
import { transformPdfForPrint } from './pdfTransform';
import {
  createTestPrintPdf,
  listAvailablePrinters,
  printPdfSilently,
} from './printerService';

// 16x16 blue tray icon (base64 PNG)
const TRAY_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWklEQVR42mNgGAWMDEwMDAz/Gf7/Z0ACjIyMDCgajIyMDDgN+M/AwMDAgK4Bp4EMDAwMDIwMDAwMuA1kYGBgYGBkYGBgwG0gAwMDAwMjAwMDA24DGRgYGIAAAM3SDgQ9rS2/AAAAAElFTkSuQmCC';

let tray: Tray | null = null;
let mainWindow: BrowserWindow | null = null;
let socket: Socket | null = null;
let store: ConfigStore;
let isProcessing = false;
let connectionStatus: 'CONNECTED' | 'DISCONNECTED' | 'UNPAIRED' = 'UNPAIRED';
let activeJobStatus: {
  orderId: string;
  shortCode: string;
  source: string;
  fileName: string;
  settingsSummary: string;
  stage: string;
} | null = null;
let recentLogs: Array<{
  at: string;
  shortCode: string;
  fileName: string;
  source: string;
  status: string;
  note?: string;
}> = [];

function getVirtualOutputDir() {
  return path.join(app.getPath('userData'), 'printed-output');
}

function getUiState() {
  const cfg = store.loadConfig();
  return {
    config: {
      ...cfg,
      agentToken: cfg.agentToken ? '***configured***' : null,
    },
    isPaired: Boolean(cfg.agentToken),
    connectionStatus,
    queueLength: store.loadQueue().length,
    activeJob: activeJobStatus,
    recentLogs: recentLogs.slice(0, 12),
    virtualOutputDir: getVirtualOutputDir(),
  };
}

function broadcastState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('agent:state-changed', getUiState());
  }
  updateTrayMenu();
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = new BrowserWindow({
      width: 440,
      height: 620,
      resizable: false,
      title: "Pratham's Home — Print Agent",
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    mainWindow.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
    mainWindow.on('close', (e) => {
      e.preventDefault();
      mainWindow?.hide();
    });
  }
  mainWindow.show();
  mainWindow.focus();
}

function updateTrayMenu() {
  if (!tray) return;
  const cfg = store.loadConfig();
  const statusLabel = !cfg.agentToken
    ? 'Not Paired'
    : connectionStatus === 'CONNECTED'
      ? `Connected — ${cfg.printerName ?? 'Printer'}`
      : 'Disconnected (retrying...)';

  const menu = Menu.buildFromTemplate([
    { label: `Pratham's Home Print Agent`, enabled: false },
    { label: statusLabel, enabled: false },
    { type: 'separator' },
    { label: 'Open Status & Settings', click: () => showWindow() },
    {
      label: cfg.paused ? 'Resume Queue' : 'Pause Queue',
      click: () => {
        const next = { ...cfg, paused: !cfg.paused };
        store.saveConfig(next);
        broadcastState();
        if (!next.paused) processNextJob();
      },
    },
    {
      label: 'Send Test Print',
      click: async () => {
        await runTestPrint();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit Print Agent',
      click: () => {
        mainWindow?.destroy();
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
  tray.setToolTip(`Pratham's Home Print Agent (${statusLabel})`);
}

async function reportJobStatus(
  orderId: string,
  status: 'PRINTING' | 'PRINTED' | 'FAILED',
  failureReason?: string
) {
  const cfg = store.loadConfig();
  if (socket && socket.connected) {
    socket.emit('agent:job_status', { orderId, status, failureReason });
    return;
  }
  if (!cfg.agentToken) return;
  try {
    await fetch(`${cfg.serverUrl}/api/agent/orders/${orderId}/status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.agentToken}`,
      },
      body: JSON.stringify({ status, failureReason }),
    });
  } catch {
    // Will retry on reconnect
  }
}

function enqueueJob(job: Omit<QueuedJob, 'attempts'>) {
  const queue = store.loadQueue();
  if (queue.some((j) => j.orderId === job.orderId)) return;
  queue.push({ ...job, attempts: 0 });
  store.saveQueue(queue);
  broadcastState();
  processNextJob();
}

async function processNextJob() {
  if (isProcessing) return;
  const cfg = store.loadConfig();
  if (!cfg.agentToken || cfg.paused) return;

  const queue = store.loadQueue();
  const job = queue[0];
  if (!job) return;

  isProcessing = true;
  const settings = job.settings as PrintSettings;
  const settingsSummary = `${settings.colorMode} · ${settings.printStyle} · ${settings.paperSize} · ${settings.nup}-up · ×${settings.copies}`;

  activeJobStatus = {
    orderId: job.orderId,
    shortCode: job.shortCode,
    source: job.source,
    fileName: job.fileName,
    settingsSummary,
    stage: 'Downloading PDF...',
  };
  showWindow();
  broadcastState();

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pratham-agent-'));
  const rawPdfPath = path.join(tempDir, `raw-${job.shortCode}.pdf`);
  const finalPdfPath = path.join(tempDir, `print-${job.shortCode}.pdf`);

  try {
    await reportJobStatus(job.orderId, 'PRINTING');

    const res = await fetch(`${cfg.serverUrl}${job.pdfUrl}`, {
      headers: { Authorization: `Bearer ${cfg.agentToken}` },
    });
    if (!res.ok) {
      throw new Error(`Download failed (${res.status})`);
    }
    const rawBuffer = Buffer.from(await res.arrayBuffer());
    await fs.writeFile(rawPdfPath, rawBuffer);

    activeJobStatus.stage = 'Preparing layout & scaling...';
    broadcastState();

    const transformedBuffer = await transformPdfForPrint(rawBuffer, settings);
    await fs.writeFile(finalPdfPath, transformedBuffer);

    activeJobStatus.stage = 'Printing silently...';
    broadcastState();

    const result = await printPdfSilently({
      pdfPath: finalPdfPath,
      printerName: cfg.selectedWindowsPrinter,
      settings,
      shortCode: job.shortCode,
      virtualOutputDir: getVirtualOutputDir(),
    });

    await reportJobStatus(job.orderId, 'PRINTED');

    activeJobStatus.stage = 'Printed';
    recentLogs.unshift({
      at: new Date().toLocaleTimeString(),
      shortCode: job.shortCode,
      fileName: job.fileName,
      source: job.source,
      status: 'PRINTED',
      note: result.virtualOutputPath
        ? `Saved to ${path.basename(result.virtualOutputPath)}`
        : undefined,
    });

    // Remove from local queue
    const remaining = store.loadQueue().filter((j) => j.orderId !== job.orderId);
    store.saveQueue(remaining);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Print failed';
    job.attempts += 1;
    if (job.attempts >= 3) {
      await reportJobStatus(job.orderId, 'FAILED', reason);
      recentLogs.unshift({
        at: new Date().toLocaleTimeString(),
        shortCode: job.shortCode,
        fileName: job.fileName,
        source: job.source,
        status: 'FAILED',
        note: reason,
      });
      const remaining = store
        .loadQueue()
        .filter((j) => j.orderId !== job.orderId);
      store.saveQueue(remaining);
    } else {
      const updated = store
        .loadQueue()
        .map((j) => (j.orderId === job.orderId ? job : j));
      store.saveQueue(updated);
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    isProcessing = false;
    broadcastState();
    setTimeout(() => {
      processNextJob();
    }, 500);
  }
}

async function runTestPrint(): Promise<{ ok: boolean; message: string }> {
  const cfg = store.loadConfig();
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pratham-test-'));
  const pdfPath = path.join(tempDir, 'test-print.pdf');
  try {
    await createTestPrintPdf(pdfPath);
    const res = await printPdfSilently({
      pdfPath,
      printerName: cfg.selectedWindowsPrinter,
      settings: {
        colorMode: 'BW',
        printStyle: 'SINGLE',
        paperSize: 'A4',
        orientation: 'PORTRAIT',
        scaling: 'FIT',
        nup: 1,
        pageRange: 'ALL',
        copies: 1,
      },
      shortCode: 'TEST',
      virtualOutputDir: getVirtualOutputDir(),
    });
    return {
      ok: true,
      message: res.virtualOutputPath
        ? `Test PDF saved: ${res.virtualOutputPath}`
        : `Test print sent to ${cfg.selectedWindowsPrinter}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Test print failed',
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

function connectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }

  const cfg = store.loadConfig();
  if (!cfg.agentToken) {
    connectionStatus = 'UNPAIRED';
    broadcastState();
    return;
  }

  socket = io(`${cfg.serverUrl}/agent`, {
    auth: { token: cfg.agentToken, agentVersion: '1.0.0' },
    reconnection: true,
    reconnectionDelay: 3000,
  });

  socket.on('connect', () => {
    connectionStatus = 'CONNECTED';
    broadcastState();
    processNextJob();
  });

  socket.on('disconnect', () => {
    connectionStatus = 'DISCONNECTED';
    broadcastState();
  });

  socket.on('agent:new_job', (job: Omit<QueuedJob, 'attempts'>) => {
    enqueueJob(job);
  });
}

app.whenReady().then(() => {
  store = new ConfigStore(app.getPath('userData'));
  const cfg = store.loadConfig();

  app.setLoginItemSettings({
    openAtLogin: cfg.autoStart,
  });

  const icon = nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
  tray = new Tray(icon);
  tray.on('double-click', () => showWindow());
  updateTrayMenu();

  // Heartbeat every 15s + HTTP polling fallback when socket is down
  setInterval(async () => {
    const current = store.loadConfig();
    if (!current.agentToken) return;

    if (socket?.connected) {
      socket.emit('agent:heartbeat', {
        status: 'ONLINE',
        agentVersion: '1.0.0',
      });
    } else {
      try {
        const res = await fetch(`${current.serverUrl}/api/agent/jobs/pending`, {
          headers: { Authorization: `Bearer ${current.agentToken}` },
        });
        if (res.ok) {
          const data = (await res.json()) as {
            jobs: Array<Omit<QueuedJob, 'attempts'>>;
          };
          for (const job of data.jobs) {
            enqueueJob(job);
          }
        }
      } catch {
        // Offline
      }
    }
  }, 15000);

  ipcMain.handle('agent:get-state', () => getUiState());
  ipcMain.handle('agent:list-printers', () => listAvailablePrinters());
  ipcMain.handle(
    'agent:pair',
    async (_e, payload: { serverUrl: string; pairingCode: string }) => {
      const url = payload.serverUrl.trim().replace(/\/+$/, '');
      const res = await fetch(`${url}/api/agent/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: payload.pairingCode.trim(),
          agentVersion: '1.0.0',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Pairing failed');
      }
      const next = {
        ...store.loadConfig(),
        serverUrl: url,
        agentToken: json.agentToken,
        printerId: json.printerId,
        printerName: json.printerName,
        shopName: json.shopName,
      };
      store.saveConfig(next);
      connectSocket();
      return getUiState();
    }
  );
  ipcMain.handle(
    'agent:save-settings',
    (
      _e,
      payload: {
        selectedWindowsPrinter: string;
        autoStart: boolean;
        paused: boolean;
      }
    ) => {
      const next = { ...store.loadConfig(), ...payload };
      store.saveConfig(next);
      app.setLoginItemSettings({ openAtLogin: next.autoStart });
      broadcastState();
      if (!next.paused) processNextJob();
      return getUiState();
    }
  );
  ipcMain.handle('agent:test-print', () => runTestPrint());
  ipcMain.handle('agent:unpair', () => {
    const next = {
      ...store.loadConfig(),
      agentToken: null,
      printerId: null,
      printerName: null,
    };
    store.saveConfig(next);
    connectSocket();
    return getUiState();
  });
  ipcMain.handle('agent:open-output-folder', async () => {
    const dir = getVirtualOutputDir();
    await fs.mkdir(dir, { recursive: true });
    await shell.openPath(dir);
  });

  connectSocket();
  showWindow();
});

app.on('window-all-closed', () => {
  // Keep running in system tray
});
