import { AuthenticatedRequest, withAuth } from '@/lib/withAuth';
import prisma from '@/utils/database';
import { logAudit } from '@/utils/logs';
import { NextApiResponse } from 'next';
import sanitizeHtml from 'sanitize-html';

async function handler(req: AuthenticatedRequest, res: NextApiResponse) {
  if (req.method !== 'PUT') {
    return res.status(405).json({
      success: false,
      error: 'Method not allowed',
    });
  }

  const userId = req.auth.userId;
  const groupId = parseInt(req.query.id as string);
  const postId = parseInt(req.query.postId as string);

  if (!userId || isNaN(groupId) || isNaN(postId)) {
    return res.status(400).json({
      success: false,
      error: 'Invalid request',
    });
  }

  let content = sanitizeHtml(String(req.body?.content || '').trim(), {
    allowedTags: [],
    allowedAttributes: {},
  });
  content = content.slice(0, 10000);

  if (!content) {
    return res.status(400).json({
      success: false,
      error: 'Missing content',
    });
  }

  const post = await prisma.wallPost.findUnique({
    where: { id: postId },
  });

  if (!post || post.workspaceGroupId !== groupId) {
    return res.status(404).json({
      success: false,
      error: 'Post not found',
    });
  }

  const user = await prisma.user.findUnique({
    where: {
      userid: BigInt(userId),
    },
    include: {
      roles: {
        where: { workspaceGroupId: groupId },
      },
      workspaceMemberships: {
        where: { workspaceGroupId: groupId },
      },
    },
  });

  const membership = user?.workspaceMemberships?.[0];

  const isAdmin = membership?.isAdmin || false;
  const isOwner = post.authorId === BigInt(userId);
  const hasPermission =
    user?.roles?.some((role) => role.permissions.includes('delete_wall_posts')) || false;
  const isInstanceOwner = user?.isOwner === true;

  if (!isOwner && !hasPermission && !isInstanceOwner && !isAdmin) {
    return res.status(403).json({
      success: false,
      error: 'Not authorized',
    });
  }

  const updatedPost = await prisma.wallPost.update({
    where: { id: postId },
    data: { content },
    include: {
      author: {
        select: { username: true, picture: true },
      },
      media: {
        select: { id: true, mimeType: true, width: true, height: true, size: true },
      },
    },
  });

  try {
    await logAudit(groupId, Number(userId), 'wall.post.update', `wallpost:${postId}`, {
      id: postId,
    });
  } catch {}

  return res.status(200).json({
    success: true,
    post: JSON.parse(
      JSON.stringify(updatedPost, (key, value) =>
        typeof value === 'bigint' ? value.toString() : value,
      ),
    ),
  });
}

export default withAuth(handler);