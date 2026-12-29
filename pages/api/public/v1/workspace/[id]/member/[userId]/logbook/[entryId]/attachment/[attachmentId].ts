import fs from 'fs';
import fsPromises from 'fs/promises';

import { APIRequest, withKey } from '@/lib/withAuth';
import prisma from '@/utils/database';
import {
  apiKeyHasPermission,
  missingPermissionError,
  parseRobloxId,
} from '@/utils/logbook';
import { getLogbookAttachmentPath } from '@/utils/logbookAttachments';
import type { NextApiResponse } from 'next';
import { validate as isUuid } from 'uuid';

export const config = {
  api: {
    responseLimit: false,
  },
};

export default withKey(handler);

async function handler(req: APIRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method not allowed' });

  const workspaceId = Number.parseInt(req.query.id as string);
  if (!workspaceId) return res.status(400).json({ success: false, error: 'Missing workspace ID' });

  const userId = parseRobloxId(req.query.userId);
  if (!userId) return res.status(400).json({ success: false, error: 'Invalid user ID' });

  const { entryId, attachmentId } = req.query;
  if (typeof entryId !== 'string' || !isUuid(entryId))
    return res.status(400).json({ success: false, error: 'Invalid entry ID' });
  if (typeof attachmentId !== 'string' || !isUuid(attachmentId))
    return res.status(400).json({ success: false, error: 'Invalid attachment ID' });

  if (!(await apiKeyHasPermission(req, workspaceId, 'view_logbook')))
    return res.status(403).json({ success: false, error: missingPermissionError('view_logbook') });

  try {
    const entry = await prisma.userBook.findFirst({
      where: { id: entryId, workspaceGroupId: workspaceId, userId },
      select: { id: true },
    });
    if (!entry) return res.status(404).json({ success: false, error: 'Entry not found' });

    const attachment = await prisma.userBookAttachment.findFirst({
      where: { id: attachmentId, entryId: entry.id },
    });
    if (!attachment) return res.status(404).json({ success: false, error: 'Attachment not found' });

    let filePath: string;
    try {
      filePath = getLogbookAttachmentPath(attachment.filename);
    } catch {
      return res.status(404).json({ success: false, error: 'Attachment not found' });
    }

    const stat = await fsPromises.stat(filePath);
    if (!stat.isFile())
      return res.status(404).json({ success: false, error: 'Attachment not found' });

    res.setHeader('Content-Type', attachment.mime);
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(attachment.name)}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const stream = fs.createReadStream(filePath);
    stream.on('error', (error) => {
      console.error('[PUBLIC API] Attachment stream failed:', error);
      if (!res.headersSent) res.status(404).end();
      else res.destroy();
    });
    stream.pipe(res);
  } catch (error) {
    console.error('Error in public API:', error);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
}