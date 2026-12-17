import { withKey } from '@/lib/withAuth';
import prisma from '@/utils/database';
import type { NextApiRequest, NextApiResponse } from 'next';

// POST /api/public/v1/workspace/[id]/sessions
//
// Bot-facing endpoint to create a session.
//
// You do NOT need a sessionTypeId up front: just pass one of Orbit's three
// built-in categories in `type` ('shift' | 'training' | 'other') and this
// endpoint finds (or, the first time, auto-creates) the matching SessionType
// for your workspace.
//
// Body:
//   type       (required) - 'shift' | 'training' | 'other'
//   date       (required) - ISO datetime string for when the session happens
//   name       (optional) - session title, defaults to the type name (e.g. "Training")
//   duration   (optional) - minutes, defaults to 30
//   hostUserId (optional) - Roblox user id to set as the session owner/host
//   placeId    (optional) - Roblox place id; only used the first time a
//                           SessionType for this `type` is auto-created
//   sessionTypeId (optional) - force a specific, already-existing SessionType
//                              instead of the auto-resolved one
//   notes      (optional) - free-text note attached to the session (e.g. the
//                           "Additional Notes" field from a request form).
//                           Requires hostUserId, since a note needs an author.
const VALID_TYPES = ['shift', 'training', 'other'] as const;
type SessionCategory = (typeof VALID_TYPES)[number];

const DEFAULT_TYPE_NAME: Record<SessionCategory, string> = {
  shift: 'Shift',
  training: 'Training',
  other: 'Other',
};

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST')
    return res.status(405).json({ success: false, error: 'Method not allowed' });

  const workspaceId = Number.parseInt(req.query.id as string);
  if (!workspaceId) return res.status(400).json({ success: false, error: 'Missing workspace ID' });

  const { type, date, name, duration, hostUserId, placeId, sessionTypeId, notes } =
    req.body ?? {};

  if (!type || !VALID_TYPES.includes(type)) {
    return res.status(400).json({
      success: false,
      error: `Missing or invalid type. Must be one of: ${VALID_TYPES.join(', ')}`,
    });
  }

  if (!date) {
    return res.status(400).json({ success: false, error: 'Missing date' });
  }

  const sessionDate = new Date(date);
  if (isNaN(sessionDate.getTime())) {
    return res.status(400).json({ success: false, error: 'Invalid date format' });
  }

  if (notes !== undefined && notes !== null && !hostUserId) {
    return res.status(400).json({
      success: false,
      error: 'hostUserId is required when notes is provided (a note needs an author)',
    });
  }

  try {
    let sessionType;

    if (sessionTypeId) {
      sessionType = await prisma.sessionType.findFirst({
        where: { id: sessionTypeId, workspaceGroupId: workspaceId },
      });

      if (!sessionType) {
        return res
          .status(404)
          .json({ success: false, error: 'Session type not found in this workspace' });
      }
    } else {
      const typeName = DEFAULT_TYPE_NAME[type as SessionCategory];

      sessionType = await prisma.sessionType.findFirst({
        where: {
          workspaceGroupId: workspaceId,
          name: typeName,
        },
      });

      if (!sessionType) {
        sessionType = await prisma.sessionType.create({
          data: {
            name: typeName,
            workspaceGroupId: workspaceId,
            allowUnscheduled: true,
            gameId: placeId ? BigInt(placeId) : null,
            statues: [],
            slots: [],
          },
        });
      }
    }

    let ownerId: bigint | undefined;

    if (hostUserId !== undefined && hostUserId !== null) {
      let parsedHostId: bigint;
      try {
        parsedHostId = BigInt(hostUserId);
      } catch {
        return res.status(400).json({ success: false, error: 'Invalid hostUserId' });
      }

      const workspaceMember = await prisma.workspaceMember.findFirst({
        where: {
          workspaceGroupId: workspaceId,
          userId: parsedHostId,
        },
      });

      if (!workspaceMember) {
        return res.status(400).json({ success: false, error: 'Host not found in workspace' });
      }

      ownerId = parsedHostId;
    }

    const session = await prisma.session.create({
      data: {
        date: sessionDate,
        sessionTypeId: sessionType.id,
        name: name || sessionType.name,
        type,
        duration: duration ? Number(duration) : 30,
        ownerId: ownerId ?? null,
      },
      include: {
        owner: { select: { userid: true, username: true, picture: true } },
        sessionType: {
          select: { id: true, name: true, gameId: true, slots: true },
        },
        users: {
          include: {
            user: { select: { userid: true, username: true, picture: true } },
          },
        },
      },
    });

    let createdNote = null;

    if (notes && typeof notes === 'string' && notes.trim().length > 0 && ownerId) {
      createdNote = await prisma.sessionNote.create({
        data: {
          sessionId: session.id,
          authorId: ownerId,
          content: notes,
        },
      });
    }

    const formattedSession = {
      id: session.id,
      name: session.name,
      date: session.date,
      startedAt: session.startedAt,
      ended: session.ended,
      cancelled: session.cancelled,
      notes: createdNote
        ? [
            {
              id: createdNote.id,
              authorId: createdNote.authorId,
              content: createdNote.content,
              createdAt: createdNote.createdAt,
            },
          ]
        : [],
      type: {
        id: session.sessionType.id,
        name: session.sessionType.name,
        category: session.type,
        gameId: session.sessionType.gameId ? Number(session.sessionType.gameId) : null,
        slots: session.sessionType.slots,
      },
      host: session.owner
        ? {
            userId: Number(session.owner.userid),
            username: session.owner.username,
            thumbnail: session.owner.picture,
          }
        : null,
      participants: session.users.map((u) => ({
        userId: Number(u.user.userid),
        username: u.user.username,
        thumbnail: u.user.picture,
        slot: u.slot,
        role: u.roleID,
      })),
      status: 'scheduled',
    };

    return res.status(201).json({
      success: true,
      session: formattedSession,
    });
  } catch (error) {
    console.error('Error creating session via public API:', error);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export default withKey(handler);