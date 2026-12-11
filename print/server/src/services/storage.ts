import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

export async function ensureUploadDir(): Promise<void> {
  await fs.mkdir(config.uploadDir, { recursive: true });
}

export async function savePdfFile(pdfBuffer: Buffer): Promise<string> {
  await ensureUploadDir();
  const fileKey = `${crypto.randomUUID()}.pdf`;
  const fullPath = path.join(config.uploadDir, fileKey);
  await fs.writeFile(fullPath, pdfBuffer);
  return fileKey;
}

export function resolveSafeFilePath(fileKey: string): string {
  const sanitized = path.basename(fileKey);
  return path.join(config.uploadDir, sanitized);
}

export async function readPdfFile(fileKey: string): Promise<Buffer> {
  const fullPath = resolveSafeFilePath(fileKey);
  return fs.readFile(fullPath);
}

export async function deleteStoredFile(fileKey: string | null | undefined): Promise<void> {
  if (!fileKey) return;
  try {
    await fs.unlink(resolveSafeFilePath(fileKey));
  } catch {
    // File may already be deleted
  }
}
