import fs from 'node:fs';
import path from 'node:path';

export interface AgentConfig {
  serverUrl: string;
  agentToken: string | null;
  printerId: string | null;
  printerName: string | null;
  shopName: string | null;
  selectedWindowsPrinter: string;
  autoStart: boolean;
  paused: boolean;
}

export interface QueuedJob {
  orderId: string;
  shortCode: string;
  source: string;
  fileName: string;
  pageCount: number;
  totalSheets: number;
  settings: unknown;
  pdfUrl: string;
  attempts: number;
}

const DEFAULT_CONFIG: AgentConfig = {
  serverUrl: 'http://localhost:4000',
  agentToken: null,
  printerId: null,
  printerName: null,
  shopName: null,
  selectedWindowsPrinter: '__VIRTUAL_PREVIEW__',
  autoStart: true,
  paused: false,
};

export class ConfigStore {
  private configPath: string;
  private queuePath: string;

  constructor(userDataDir: string) {
    fs.mkdirSync(userDataDir, { recursive: true });
    this.configPath = path.join(userDataDir, 'agent-config.json');
    this.queuePath = path.join(userDataDir, 'agent-queue.json');
  }

  loadConfig(): AgentConfig {
    try {
      const raw = fs.readFileSync(this.configPath, 'utf8');
      return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  saveConfig(next: AgentConfig): void {
    fs.writeFileSync(this.configPath, JSON.stringify(next, null, 2), 'utf8');
  }

  loadQueue(): QueuedJob[] {
    try {
      const raw = fs.readFileSync(this.queuePath, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  saveQueue(jobs: QueuedJob[]): void {
    fs.writeFileSync(this.queuePath, JSON.stringify(jobs, null, 2), 'utf8');
  }
}
