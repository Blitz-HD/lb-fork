import { AuthenticatedRequest, withAuth } from '@/lib/withAuth';
import prisma from '@/utils/database';
import { logAudit } from '@/utils/logs';
import type { NextApiResponse } from 'next';

type Data = {
  success: boolean;
  error?: string;
  entry?: any;
};

const ENTRY_TYPE_PERMISSION: Record<string, string> = {
  note: 'logbook_note',
  warning: 'logbook_warning',
  promotion: 'logbook_promotion',
  demotion: 'logbook_demotion',
  termination: 'logbook_termination',
  rank_change: 'logbook_promotion',
};

async function hasEntryEditPermission(
  req: AuthenticatedRequest,
  workspaceGroupId: number,
  entryType: string,
): Promise<boolean> {
  const requiredPermission = ENTRY_TYPE_PERMISSION[entryType];
  if (!requiredPermission) return false;

  const user = await prisma.user.findFirst({
    where: { userid: BigInt(req.auth.userId) },
    include: {
      roles: { where: { workspaceGroupId } },
      workspaceMemberships: { where: { workspaceGroupId } },
    },
  });

  if (!user || !user.roles.length) return false;
  const membership = user.workspaceMemberships[0];
  if (membership?.isAdmin) return true;

  return user.roles[0].permissions.includes(requiredPermission);
}

export default withAuth(handler);

export async function handler(req: AuthenticatedRequest, res: NextApiResponse<Data>) {
  if (req.method !== 'POST' && req.method !== 'PATCH')
    return res.status(405).json({ success: false, error: 'Method not allowed' });

  const { id, uid, entryId } = req.query;
  if (!id || !uid || !entryId)
    return res.status(400).json({ success: false, error: 'Missing required fields' });

  const { text, expiresAt } = req.body as { text?: string; expiresAt?: string | null };
  if (typeof text !== 'string' || !text.trim())
    return res.status(400).json({ success: false, error: 'Note text cannot be empty' });

  const workspaceGroupId = parseInt(id as string);

  try {
    const entry = await prisma.userBook.findUnique({
      where: { id: entryId as string },
    });
    if (!entry) return res.status(404).json({ success: false, error: 'Entry not found' });
    if (entry.workspaceGroupId !== workspaceGroupId)
      return res.status(403).json({ success: false, error: "WorkspaceID doesn't match." });
    if (entry.userId.toString() !== String(uid))
      return res.status(400).json({ success: false, error: "UserID doesn't match." });

    const hasPermission = await hasEntryEditPermission(req, workspaceGroupId, entry.type);
    if (!hasPermission) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }

    let existingAttachments: any[] = [];
    let existingExpiresAt: string | null = null;
    let previousText = entry.reason;

    try {
      const parsed = JSON.parse(entry.reason);
      if (parsed && typeof parsed === 'object') {
        previousText = typeof parsed.text === 'string' ? parsed.text : entry.reason;
        existingAttachments = Array.isArray(parsed.attachments) ? parsed.attachments : [];
        existingExpiresAt = typeof parsed.expiresAt === 'string' ? parsed.expiresAt : null;
      }
    } catch (_) {}

    const nextExpiresAt =
      entry.type === 'warning'
        ? expiresAt === null
          ? null
          : typeof expiresAt === 'string' && !Number.isNaN(Date.parse(expiresAt))
            ? new Date(expiresAt).toISOString()
            : existingExpiresAt
        : null;

    const updated = await prisma.userBook.update({
      where: { id: entryId as string },
      data: {
        reason: JSON.stringify({
          text: text.trim(),
          attachments: existingAttachments,
          expiresAt: nextExpiresAt,
        }),
      },
      include: {
        admin: true,
      },
    });

    try {
      await logAudit(
        workspaceGroupId,
        req.auth.userId || null,
        'userbook.edit',
        `userbook:${updated.id}`,
        {
          entryId: updated.id,
          userId: uid,
          previousText,
          newText: text.trim(),
        },
      );
    } catch (e) {}

    const responseEntry: any = JSON.parse(
      JSON.stringify(updated, (k, v) => (typeof v === 'bigint' ? v.toString() : v)),
    );

    res.status(200).json({
      success: true,
      entry: responseEntry,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to update entry' });
  }
}