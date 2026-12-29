import fs from 'fs';
import fsPromises from 'fs/promises';

import { AuthenticatedRequest } from '@/lib/withAuth';
import prisma from '@/utils/database';
import { getLogbookAttachmentPath } from '@/utils/logbookAttachments';
import { withPermissionCheck } from '@/utils/permissionsManager';
import type { NextApiResponse } from 'next';

export const config = {
  api: {
    responseLimit: false,
  },
};

// withPermissionCheck aggregates permissions across ALL of the user's roles
// (plus department-level ones) and handles admin/suspension/ban checks —
// unlike a one-off `user.roles[0].permissions.includes(...)` check, which
// silently 403s for anyone whose `view_logbook` permission sits on a role
// other than the first one returned by Prisma.
async function handler(req: AuthenticatedRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).end();

  const { id, uid, entryId, attachmentId } = req.query;
  if (!id || !uid || !entryId || !attachmentId) return res.status(400).end();

  const workspaceGroupId = parseInt(id as string);
  if (!workspaceGroupId) return res.status(400).end();

  const entry = await prisma.userBook.findUnique({ where: { id: entryId as string } });
  if (!entry) return res.status(404).end();
  if (entry.workspaceGroupId !== workspaceGroupId) return res.status(404).end();
  if (entry.userId.toString() !== String(uid)) return res.status(404).end();

  const attachment = await prisma.userBookAttachment.findUnique({
    where: { id: attachmentId as string },
  });
  if (!attachment || attachment.entryId !== entry.id) return res.status(404).end();

  let filePath: string;
  try {
    filePath = getLogbookAttachmentPath(attachment.filename);
  } catch {
    return res.status(404).end();
  }

  try {
    const stat = await fsPromises.stat(filePath);
    if (!stat.isFile()) return res.status(404).end();

    res.setHeader('Content-Type', attachment.mime);
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(attachment.name)}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'; frame-src 'none'",
    );

    const stream = fs.createReadStream(filePath);
    stream.on('error', (error) => {
      console.error('[LOGBOOK ATTACHMENT] Stream failed:', error);
      if (!res.headersSent) res.status(404).end();
      else res.destroy();
    });
    stream.pipe(res);
  } catch {
    return res.status(404).end();
  }
}

export default withPermissionCheck(handler, 'view_logbook');