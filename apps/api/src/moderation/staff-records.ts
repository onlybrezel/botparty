import type { PersonRef, RestrictionEntry, RobotRef } from '@botparty/shared';
import type { Prisma } from '@botparty/prisma';

const PERSON_SELECT = { id: true, username: true, displayName: true } as const;

export const ROBOT_REF_SELECT = {
  id: true,
  name: true,
  slug: true,
  owner: { select: { username: true } },
} as const;

export function toRobotRef(robot: {
  id: string;
  name: string;
  slug: string;
  owner: { username: string };
}): RobotRef {
  return { id: robot.id, name: robot.name, slug: robot.slug, ownerUsername: robot.owner.username };
}

export const RESTRICTION_SELECT = {
  id: true,
  action: true,
  reason: true,
  createdAt: true,
  expiresAt: true,
  isActive: true,
  user: { select: PERSON_SELECT },
  robot: { select: ROBOT_REF_SELECT },
  moderator: { select: PERSON_SELECT },
} satisfies Prisma.RobotModerationEntrySelect;

type RestrictionRow = Prisma.RobotModerationEntryGetPayload<{ select: typeof RESTRICTION_SELECT }>;

/** Bans and timeouts, newest first, the ones still in force before the others. */
export function restrictionQuery(where: { userId: string } | { robotId: string }) {
  return {
    where: { ...where, action: { in: ['BAN' as const, 'TIMEOUT' as const] } },
    orderBy: [{ isActive: 'desc' as const }, { createdAt: 'desc' as const }],
    take: 50,
    select: RESTRICTION_SELECT,
  };
}

export function toRestriction(row: RestrictionRow): RestrictionEntry {
  const moderator: PersonRef | null = row.moderator;
  return {
    id: row.id,
    action: row.action === 'BAN' ? 'BAN' : 'TIMEOUT',
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    active: row.isActive && (!row.expiresAt || row.expiresAt.getTime() > Date.now()),
    user: row.user,
    robot: toRobotRef(row.robot),
    moderator,
  };
}
