import { withKey } from '@/lib/withAuth';
import prisma from '@/utils/database';
import type { NextApiRequest, NextApiResponse } from 'next';

// POST /api/public/v1/workspace/[id]/sessions/[sid]/attendees
// Logs a user as having attended a session, without touching any other
// existing participants (unlike PUT on /sessions/[sid], which replaces the
// whole participant list).
//
// Body:
//   userId   (required) - Roblox user id of the attendee
//   roleId   (optional) - which role/slot to log them under, defaults to
//                         "attendee". If this role doesn't exist yet on the
//                         session's SessionType, it's auto-created with a
//                         large capacity so logging never blocks on slots
//                         being full.
//   slot     (optional) - force a specific slot index for that role.
//                         If omitted, the next free slot index is picked
//                         automatically.
//
// This counts towards the "sessions attended" stat/quota the same way a
// normal slot-claim does, since that stat just reads sessionUser rows.

const DEFAULT_ROLE_ID = 'attendee';
const DEFAULT_ROLE_CAPACITY = 9999;

type SlotDef = { id: string; name: string; slots: number };

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST')
    return res.status(405).json({ success: false, error: 'Method not allowed' });

  const workspaceId = Number.parseInt(req.query.id as string);
  const sessionId = req.query.sid as string;

  if (!workspaceId) return res.status(400).json({ success: false, error: 'Missing workspace ID' });
  if (!sessionId) return res.status(400).json({ success: false, error: 'Missing session ID' });

  const { userId, roleId: rawRoleId, slot: rawSlot } = req.body ?? {};

  if (userId === undefined || userId === null) {
    return res.status(400).json({ success: false, error: 'Missing userId' });
  }

  let userIdBig: bigint;
  try {
    userIdBig = BigInt(userId);
  } catch {
    return res.status(400).json({ success: false, error: 'Invalid userId' });
  }

  const roleId = typeof rawRoleId === 'string' && rawRoleId.trim() ? rawRoleId.trim() : DEFAULT_ROLE_ID;

  try {
    const session = await prisma.session.findFirst({
      where: {
        id: sessionId,
        sessionType: {
          workspaceGroupId: workspaceId,
        },
      },
      include: {
        sessionType: true,
      },
    });

    if (!session) {
      return res.status(404).json({ success: false, error: 'Session not found' });
    }

    const workspaceMember = await prisma.workspaceMember.findFirst({
      where: {
        workspaceGroupId: workspaceId,
        userId: userIdBig,
      },
    });

    if (!workspaceMember) {
      return res.status(400).json({ success: false, error: 'User not found in workspace' });
    }

    // Make sure the role/slot the attendee is being logged under actually
    // exists on this SessionType. If not, create it (with lots of capacity)
    // so logging never fails because of "slot is full" style limits.
    const existingSlots = Array.isArray(session.sessionType.slots)
      ? (session.sessionType.slots as unknown as SlotDef[])
      : [];

    let slots = existingSlots;
    let slotDef = existingSlots.find((s) => s.id === roleId);

    if (!slotDef) {
      slotDef = {
        id: roleId,
        name: roleId.charAt(0).toUpperCase() + roleId.slice(1),
        slots: DEFAULT_ROLE_CAPACITY,
      };
      slots = [...existingSlots, slotDef];

      await prisma.sessionType.update({
        where: { id: session.sessionType.id },
        data: { slots: slots as any },
      });
    }

    // Already logged under this role? Don't create a duplicate entry.
    const alreadyLogged = await prisma.sessionUser.findFirst({
      where: {
        sessionid: sessionId,
        roleID: roleId,
        userid: userIdBig,
      },
    });

    if (alreadyLogged) {
      return res.status(200).json({
        success: true,
        message: 'User was already logged as an attendee for this role',
        attendee: {
          userId: Number(userIdBig),
          roleId,
          slot: alreadyLogged.slot,
        },
      });
    }

    let slotIndex: number;

    if (rawSlot !== undefined && rawSlot !== null) {
      slotIndex = Number.parseInt(rawSlot, 10);
      if (!Number.isFinite(slotIndex) || slotIndex < 0) {
        return res.status(400).json({ success: false, error: 'Invalid slot' });
      }

      const taken = await prisma.sessionUser.findFirst({
        where: { sessionid: sessionId, roleID: roleId, slot: slotIndex },
      });

      if (taken) {
        return res.status(409).json({ success: false, error: 'That slot is already taken' });
      }
    } else {
      const takenSlots = await prisma.sessionUser.findMany({
        where: { sessionid: sessionId, roleID: roleId },
        select: { slot: true },
      });

      const takenSet = new Set(takenSlots.map((s) => s.slot));
      slotIndex = 0;
      while (takenSet.has(slotIndex)) {
        slotIndex++;
      }

      if (slotIndex >= slotDef.slots) {
        return res.status(409).json({ success: false, error: 'No free slots left for this role' });
      }
    }

    await prisma.sessionUser.create({
      data: {
        userid: userIdBig,
        sessionid: sessionId,
        roleID: roleId,
        slot: slotIndex,
      },
    });

    return res.status(201).json({
      success: true,
      attendee: {
        userId: Number(userIdBig),
        roleId,
        slot: slotIndex,
      },
    });
  } catch (error) {
    console.error('Error logging attendee:', error);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export default withKey(handler);