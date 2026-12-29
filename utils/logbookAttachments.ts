import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';

const attachmentsRoot =
  process.env.MEDIA_ROOT
    ? path.join(process.env.MEDIA_ROOT, 'logbook')
    : path.join(process.cwd(), 'data', 'media', 'logbook');

function getAttachmentDirectory(id: string): string {
  return path.join(attachmentsRoot, id.slice(0, 2));
}

function getAttachmentPath(filename: string): string {
  return path.join(attachmentsRoot, filename.slice(0, 2), filename);
}

function isFilenameSafe(filename: string): boolean {
  return /^[0-9a-f-]+(\.[a-z0-9]{1,8})?$/i.test(filename);
}

export type StoredLogbookAttachment = {
  name: string;
  mime: string;
  size: number;
  filename: string;
};

const MIME_EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export async function saveLogbookAttachment(
  buffer: Buffer,
  originalName: string,
  mime: string,
): Promise<StoredLogbookAttachment> {
  const id = crypto.randomUUID();
  const ext = MIME_EXTENSIONS[mime] ?? 'bin';
  const filename = `${id}.${ext}`;

  await fs.mkdir(getAttachmentDirectory(filename), { recursive: true, mode: 0o750 });
  await fs.writeFile(getAttachmentPath(filename), buffer, { mode: 0o644 });

  return {
    name: originalName,
    mime,
    size: buffer.length,
    filename,
  };
}

export function getLogbookAttachmentPath(filename: string): string {
  if (!isFilenameSafe(filename)) throw new Error('Invalid attachment filename');
  return getAttachmentPath(filename);
}

export async function deleteLogbookAttachmentFile(filename: string): Promise<void> {
  try {
    await fs.rm(getAttachmentPath(filename), { force: true });
  } catch {
    // best-effort cleanup; the DB row is the source of truth
  }
}