import { NotFoundException } from '@nestjs/common';
import { assertRobotOwner, isStaffRole } from './robot-access';

describe('robot-access helpers', () => {
  it('identifies staff roles consistently', () => {
    expect(isStaffRole('ADMIN')).toBe(true);
    expect(isStaffRole('MOD')).toBe(true);
    expect(isStaffRole('MODERATOR')).toBe(true);
    expect(isStaffRole('USER')).toBe(false);
    expect(isStaffRole(null)).toBe(false);
  });

  it('assertRobotOwner requires the robot to exist and belong to the requester', () => {
    expect(() => assertRobotOwner(null, 'user-1')).toThrow(NotFoundException);
    expect(() => assertRobotOwner({ id: 'robot-1', ownerId: 'owner-1' }, 'user-2')).toThrow(NotFoundException);
    expect(() => assertRobotOwner({ id: 'robot-1', ownerId: 'owner-1' }, 'owner-1')).not.toThrow();
  });
});
