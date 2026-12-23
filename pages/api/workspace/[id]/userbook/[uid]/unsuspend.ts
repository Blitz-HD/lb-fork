import { AuthenticatedRequest, withAuth } from '@/lib/withAuth';
import prisma from '@/utils/database';
import { logAudit } from '@/utils/logs';
import {
  invalidatePermissions,
  invalidateWorkspacePermissions,
} from '@/utils/permissionsManager';
import { invalidateUserWorkspaceCaches } from '@/utils/workspaceBans';
// Next.js API route support: https://nextjs.org/docs/api-routes/introduction
import type { NextApiResponse } from 'next';

type Data = {
  success: boolean;
  error?: string;
};

async function checkCanUnsuspend(req: AuthenticatedRequest, workspaceGroupId: number) {
  const user = await prisma.user.findFirst({
    where: { userid: BigInt(req.auth.userId) },
    include: {
      roles: { where: { workspaceGroupId } },
      workspaceMemberships: { where: { workspaceGroupId } },
    },
  });

  if (!user) return false;
  const membership = user.workspaceMemberships[0];
  if (membership?.isAdmin) return true;

  return user.roles.some((role) => role.permissions.includes('logbook_suspension'));
}

async function handler(req: AuthenticatedRequest, res: NextApiResponse<Data>) {
  if (req.method !== 'POST')
    return res.status(405).json({ success: false, error: 'Method not allowed' });

  const { uid, id } = req.query;
  if (!uid) return res.status(400).json({ success: false, error: 'Missing required fields' });

  const workspaceGroupId = parseInt(id as string);
  const userId = parseInt(uid as string);

  const canUnsuspend = await checkCanUnsuspend(req, workspaceGroupId);
  if (!canUnsuspend) {
    return res.status(403).json({ success: false, error: 'Insufficient permissions' });
  }

  if (BigInt(userId) === req.auth.userId) {
    return res.status(400).json({
      success: false,
      error: 'You cannot perform actions on yourself.',
    });
  }

  const membership = await prisma.workspaceMember.findUnique({
    where: {
      workspaceGroupId_userId: {
        workspaceGroupId,
        userId: BigInt(userId),
      },
    },
  });

  if (!membership) {
    return res.status(404).json({ success: false, error: 'This user is not a workspace member.' });
  }

  if (!membership.suspendedUntil) {
    return res.status(400).json({ success: false, error: 'This user is not suspended.' });
  }

  await prisma.workspaceMember.update({
    where: {
      workspaceGroupId_userId: {
        workspaceGroupId,
        userId: BigInt(userId),
      },
    },
    data: {
      suspendedUntil: null,
      suspensionReason: null,
    },
  });

  await Promise.all([
    invalidateWorkspacePermissions(workspaceGroupId),
    invalidatePermissions(userId, workspaceGroupId),
    invalidateUserWorkspaceCaches(userId),
  ]);

  try {
    await logAudit(workspaceGroupId, req.auth.userId || null, 'userbook.unsuspend', `user:${uid}`, {
      userId: uid,
      adminId: req.auth.userId,
    });
  } catch (e) {}

  res.status(200).json({ success: true });
}

export default withAuth(handler);