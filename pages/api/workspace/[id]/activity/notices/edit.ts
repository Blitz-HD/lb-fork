import { AuthenticatedRequest } from '@/lib/withAuth';
import prisma from '@/utils/database';
import { sendNoticeEditedStaffingWebhook } from '@/utils/discord/notices';
import { withPermissionCheck } from '@/utils/permissionsManager';
import type { NextApiResponse } from 'next';

type Data = {
  success: boolean;
  error?: string;
  notice?: unknown;
};

export default withPermissionCheck(handler, ['manage_notices', 'approve_notices']);

export async function handler(req: AuthenticatedRequest, res: NextApiResponse<Data>) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }
  if (!req.auth.userId) {
    return res.status(401).json({ success: false, error: 'Not logged in' });
  }

  const { id, startTime, endTime, reason, type, newRequirement } = req.body;
  if (!id || typeof startTime !== 'number' || typeof endTime !== 'number' || !reason?.trim()) {
    return res.status(400).json({ success: false, error: 'Missing or invalid data' });
  }
  if (startTime > endTime) {
    return res.status(400).json({ success: false, error: 'End date must be on or after start date' });
  }

  const workspaceGroupId = parseInt(req.query.id as string, 10);

  try {
    const existing = await prisma.inactivityNotice.findFirst({
      where: {
        id: String(id),
        workspaceGroupId,
      },
    });

    if (!existing) {
      return res.status(404).json({ success: false, error: 'Notice not found' });
    }

    const existingAny = existing as typeof existing & {
      type?: string | null;
      newRequirement?: string | null;
    };

    const nextType =
      type === 'reduced_activity' || type === 'loa'
        ? type
        : existingAny.type === 'reduced_activity'
          ? 'reduced_activity'
          : 'loa';

    const trimmedNewRequirement =
      typeof newRequirement === 'string'
        ? newRequirement.trim()
        : (existingAny.newRequirement ?? '').trim();

    if (nextType === 'reduced_activity' && !trimmedNewRequirement) {
      return res.status(400).json({ success: false, error: 'New requirement cannot be empty' });
    }

    const updated = await prisma.inactivityNotice.update({
      where: { id: existing.id },
      data: {
        startTime: new Date(startTime),
        endTime: new Date(endTime),
        reason: reason.trim(),
        type: nextType,
        newRequirement: nextType === 'reduced_activity' ? trimmedNewRequirement : null,
      } as any,
    });

    await sendNoticeEditedStaffingWebhook({
      userId: existing.userId,
      editedByUserId: BigInt(req.auth.userId),
      workspaceGroupId,
      oldStartTime: existing.startTime,
      oldEndTime: existing.endTime,
      newStartTime: updated.startTime,
      newEndTime: updated.endTime,
      reason: updated.reason,
    });

    return res.status(200).json({
      success: true,
      notice: JSON.parse(
        JSON.stringify(updated, (_k, value) =>
          typeof value === 'bigint' ? value.toString() : value,
        ),
      ),
    });
  } catch (error) {
    console.error('Notice edit error:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Something went wrong',
    });
  }
}