import cache from '@/utils/cache';
import { fetchworkspace } from '@/utils/configEngine';
import prisma from '@/utils/database';
import { logAudit } from '@/utils/logs';
import { invalidateWorkspacePermissions, withPermissionCheck } from '@/utils/permissionsManager';
import type { NextApiRequest, NextApiResponse } from 'next';
import * as noblox from 'noblox.js';

type Data = {
  success: boolean;
  error?: string;
};

const KNOWN_PERMISSIONS = new Set([
  'admin',
  'view_wall',
  'post_on_wall',
  'post_wall_comments',
  'add_wall_photos',
  'delete_wall_posts',
  'edit_sticky_post',
  'sessions_shift_see',
  'sessions_shift_assign',
  'sessions_shift_claim',
  'sessions_shift_host',
  'sessions_shift_unscheduled',
  'sessions_shift_scheduled',
  'sessions_shift_manage',
  'sessions_shift_notes',
  'sessions_shift_cancel',
  'sessions_training_see',
  'sessions_training_assign',
  'sessions_training_claim',
  'sessions_training_host',
  'sessions_training_unscheduled',
  'sessions_training_scheduled',
  'sessions_training_manage',
  'sessions_training_notes',
  'sessions_training_cancel',
  'sessions_event_see',
  'sessions_event_assign',
  'sessions_event_claim',
  'sessions_event_host',
  'sessions_event_unscheduled',
  'sessions_event_scheduled',
  'sessions_event_manage',
  'sessions_event_notes',
  'sessions_event_cancel',
  'sessions_other_see',
  'sessions_other_assign',
  'sessions_other_claim',
  'sessions_other_host',
  'sessions_other_unscheduled',
  'sessions_other_scheduled',
  'sessions_other_manage',
  'sessions_other_notes',
  'sessions_other_cancel',
  'view_members',
  'use_views',
  'create_views',
  'edit_views',
  'delete_views',
  'create_docs',
  'edit_docs',
  'delete_docs',
  'create_policies',
  'edit_policies',
  'delete_policies',
  'view_compliance',
  'create_notices',
  'approve_notices',
  'manage_notices',
  'submit_resignation',
  'approve_resignations',
  'manage_resignations',
  'create_quotas',
  'delete_quotas',
  'view_member_profiles',
  'edit_member_details',
  'record_notices',
  'activity_adjustments',
  'view_logbook',
  'logbook_redact',
  'logbook_delete',
  'logbook_note',
  'logbook_warning',
  'logbook_promotion',
  'logbook_demotion',
  'logbook_termination',
  'logbook_blacklist',
  'logbook_strike',
  'logbook_suspension',
  'rank_users',
  'recommend_promotions',
  'manage_recommendations',
  'create_alliances',
  'delete_alliances',
  'represent_alliance',
  'edit_alliance_details',
  'add_alliance_notes',
  'edit_alliance_notes',
  'delete_alliance_notes',
  'add_alliance_visits',
  'edit_alliance_visits',
  'delete_alliance_visits',
  'use_mail',
  'reset_activity',
  'view_audit_logs',
  'manage_apikeys',
  'manage_features',
  'workspace_customisation',
]);

export default withPermissionCheck(handler, 'admin');

export async function handler(req: NextApiRequest, res: NextApiResponse<Data>) {
  if (req.method !== 'POST') {
    return res.status(405).json({
      success: false,
      error: 'Method not allowed',
    });
  }

  const workspaceId = parseInt(req.query.id as string);
  const roleId = req.query.roleid;

  if (typeof roleId !== 'string' || !roleId) {
    return res.status(400).json({ success: false, error: 'Invalid role ID' });
  }
  if (Number.isNaN(workspaceId)) {
    return res.status(400).json({ success: false, error: 'Invalid workspace ID' });
  }

  if (req.body.name !== undefined && typeof req.body.name !== 'string') {
    return res.status(400).json({ success: false, error: 'Invalid role name' });
  }
  if (req.body.permissions !== undefined) {
    if (
      !Array.isArray(req.body.permissions) ||
      req.body.permissions.some((p: unknown) => typeof p !== 'string')
    ) {
      return res.status(400).json({ success: false, error: 'Invalid permissions' });
    }
    const invalid = req.body.permissions.filter((p: string) => !KNOWN_PERMISSIONS.has(p));
    if (invalid.length > 0) {
      return res
        .status(400)
        .json({ success: false, error: `Unknown permissions: ${invalid.join(', ')}` });
    }
  }
  if (req.body.groupRoles !== undefined) {
    if (
      !Array.isArray(req.body.groupRoles) ||
      req.body.groupRoles.some((r: unknown) => typeof r !== 'string' && typeof r !== 'number')
    ) {
      return res.status(400).json({ success: false, error: 'Invalid groupRoles' });
    }
  }

  const role = await prisma.role.findFirst({
    where: {
      id: roleId,
      workspaceGroupId: workspaceId,
    },
  });

  if (!role) {
    return res.status(404).json({
      success: false,
      error: 'Role not found',
    });
  }

  const groupRoles = req.body.groupRoles || [];

  if (groupRoles.length > 0) {
    const workspace = await fetchworkspace(workspaceId);

    if (!workspace) {
      return res.status(404).json({
        success: false,
        error: 'Workspace not found',
      });
    }

    const robloxRoles = await noblox.getRoles(workspace.groupId);
    const guestRole = robloxRoles.find((r) => r.rank === 0);

    if (
      guestRole &&
      groupRoles
        .map(BigInt)
        .map(String)
        .includes(String(BigInt(guestRole.id)))
    ) {
      return res.status(400).json({
        success: false,
        error: 'Guest rank cannot be assigned to roles',
      });
    }

    const conflictingRoles = await prisma.role.findMany({
      where: {
        workspaceGroupId: workspaceId,
        id: {
          not: roleId,
        },
        groupRoles: {
          hasSome: groupRoles.map((id: string | number) => BigInt(id)),
        },
      },
    });

    if (conflictingRoles.length > 0) {
      return res.status(400).json({
        success: false,
        error: 'Each rank can only be assigned to one role.',
      });
    }
  }

  await prisma.role.updateMany({
    where: {
      id: roleId,
      workspaceGroupId: workspaceId,
    },
    data: {
      name: req.body.name ?? role.name,
      permissions: req.body.permissions ?? role.permissions,
      groupRoles: (req.body.groupRoles ?? role.groupRoles) as any,
      color: req.body.color === undefined ? role.color : req.body.color || null,
    },
  });

  invalidateWorkspacePermissions(workspaceId);

  let after;

  try {
    after = await prisma.role.findFirst({
      where: {
        id: roleId,
        workspaceGroupId: workspaceId,
      },
    });

    await logAudit(
      workspaceId,
      (req as any).auth?.userId || null,
      'settings.roles.update',
      `role:${roleId}`,
      {
        roleName: after?.name || role.name,
        workspaceGroupId: workspaceId,
        before: role,
        after,
      },
    );
  } catch {}

  const roleCacheKey = `workspace:${workspaceId}:roles`;

  await cache.del(roleCacheKey);

  const updatedRoles = await prisma.role.findMany({
    where: {
      workspaceGroupId: workspaceId,
    },
    orderBy: {
      position: 'asc',
    },
  });

  await cache.set(roleCacheKey, updatedRoles, 300);

  return res.status(200).json({
    success: true,
  });
}