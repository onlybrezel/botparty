import { ForbiddenException, NotFoundException } from '@nestjs/common';

/**
 * Returns true when the given role is staff-level (admin or moderator).
 * Centralizes the role check that was previously duplicated across services.
 */
export function isStaffRole(role: string | null | undefined): boolean {
  return role === 'ADMIN' || role === 'MOD' || role === 'MODERATOR';
}

/**
 * Conceals both missing and foreign robots behind the same response.
 */
export function assertRobotOwner(
  robot: { id: string; ownerId: string } | null | undefined,
  userId: string,
) {
  if (!robot) throw new NotFoundException('Robot not found');
  if (robot.ownerId !== userId) throw new NotFoundException('Robot not found');
}

/** Moderators cannot act against admins. */
export function assertMayModerate(actorRole: string, targetRole: string | null | undefined) {
  if (targetRole === 'ADMIN' && actorRole !== 'ADMIN') {
    throw new ForbiddenException('Only an admin can do this to another admin');
  }
}
