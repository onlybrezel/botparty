import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Role } from '@botparty/shared';
import type { ActiveTurn } from '../gateway/gateway-types';
import { RobotRoomService } from './robot-room.service';

const OWNER = { sub: 'owner', username: 'owner', role: Role.USER };
const VIEWER = { sub: 'viewer', username: 'viewer', role: Role.USER };
const MOD = { sub: 'mod', username: 'mod', role: Role.MOD };
const ADMIN = { sub: 'admin', username: 'admin', role: Role.ADMIN };

function setup(line = ['driver', 'bob', 'boss'], roles: Record<string, string> = { boss: 'ADMIN' }) {
  const turn: ActiveTurn = {
    sessionId: 's', userId: 'driver', username: 'Driver', startedAt: 0, expiresAt: 1_800_000_000_000, commands: 0, peakViewers: 0,
  };
  const live = {
    turns: new Map([['robot-1', turn]]),
    removeFromLine: jest.fn().mockResolvedValue(undefined),
    stopRobot: jest.fn().mockResolvedValue(true),
    stoppedBy: jest.fn().mockResolvedValue(null),
    viewerCount: jest.fn().mockReturnValue(3),
  };
  const person = (id: string) => ({ id, username: id, displayName: null, role: roles[id] ?? 'USER' });
  const prisma = {
    robotModerationEntry: { findMany: jest.fn().mockResolvedValue([]) },
    session: { groupBy: jest.fn().mockResolvedValue([]) },
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => person(where.id)),
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] }; role?: string } }) =>
        where.id.in.map(person).filter(({ role }) => !where.role || role === where.role)),
    },
  };
  const robots = {
    findById: jest.fn().mockResolvedValue({ id: 'robot-1', name: 'Rover', ownerId: 'owner' }),
    enqueueAction: jest.fn().mockResolvedValue({}),
    enqueueActionByStaff: jest.fn().mockResolvedValue({}),
  };
  const queue = { getQueue: jest.fn().mockResolvedValue(line.map((userId) => ({ userId, user: person(userId) }))) };
  const log = { record: jest.fn().mockResolvedValue(undefined) };
  // The mocks return only what the service reads.
  const service = new RobotRoomService(prisma as never, robots as never, queue as never, live, log);
  return { service, live, prisma, robots, queue, log };
}

describe('RobotRoomService', () => {
  it('does not know the robot when someone else asks', async () => {
    const { service, live, robots } = setup();
    for (const action of ['end-turn', 'clear-line', 'stop', 'release-stop'] as const) {
      await expect(service.act('robot-1', action, VIEWER)).rejects.toThrow(NotFoundException);
    }
    await expect(service.activity('robot-1', VIEWER)).rejects.toThrow(NotFoundException);
    await expect(service.removeFromLine('robot-1', 'bob', VIEWER)).rejects.toThrow(NotFoundException);
    expect(live.removeFromLine).not.toHaveBeenCalled();
    expect(live.stopRobot).not.toHaveBeenCalled();
    expect(robots.enqueueActionByStaff).not.toHaveBeenCalled();
  });

  it('ends the turn of the driver and logs it only for staff', async () => {
    const { service, live, log } = setup();
    await expect(service.act('robot-1', 'end-turn', OWNER)).resolves.toEqual({ ok: true });
    expect(live.removeFromLine).toHaveBeenCalledWith('robot-1', 'driver');
    expect(log.record).not.toHaveBeenCalled();
    await service.act('robot-1', 'end-turn', MOD);
    expect(log.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'end_turn', target: 'driver on Rover' }));
  });

  it('does nothing when nobody drives', async () => {
    const { service, live, log } = setup();
    live.turns.clear();
    await expect(service.act('robot-1', 'end-turn', MOD)).resolves.toEqual({ ok: true });
    expect(live.removeFromLine).not.toHaveBeenCalled();
    expect(log.record).not.toHaveBeenCalled();
  });

  it('clears the line from the back and leaves the driver', async () => {
    const { service, live } = setup();
    await service.act('robot-1', 'clear-line', OWNER);
    expect(live.removeFromLine.mock.calls).toEqual([['robot-1', 'boss'], ['robot-1', 'bob']]);
  });

  it('does not let moderators act against admins', async () => {
    const { service, live } = setup(['driver', 'bob', 'boss'], { boss: 'ADMIN', driver: 'ADMIN' });
    await expect(service.act('robot-1', 'end-turn', MOD)).rejects.toThrow(ForbiddenException);
    await expect(service.removeFromLine('robot-1', 'boss', MOD)).rejects.toThrow(ForbiddenException);
    await service.act('robot-1', 'clear-line', MOD);
    expect(live.removeFromLine.mock.calls).toEqual([['robot-1', 'bob']]);
    await service.removeFromLine('robot-1', 'boss', ADMIN);
    expect(live.removeFromLine).toHaveBeenLastCalledWith('robot-1', 'boss');
  });

  it('stops and releases with the rights of the person', async () => {
    const { service, live, robots, log } = setup();
    await service.act('robot-1', 'stop', MOD);
    expect(live.stopRobot).toHaveBeenCalledWith('robot-1', 'mod', 'mod');
    expect(log.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'stop_robot', target: 'Rover' }));
    live.stopRobot.mockResolvedValue(false);
    await service.act('robot-1', 'stop', MOD);
    expect(log.record).toHaveBeenCalledTimes(1);

    await service.act('robot-1', 'release-stop', OWNER);
    expect(robots.enqueueAction).toHaveBeenCalledWith('robot-1', 'owner', { type: 'reset_safety' });
    await service.act('robot-1', 'release-stop', MOD);
    expect(robots.enqueueActionByStaff).toHaveBeenCalledWith('robot-1', 'mod', { type: 'reset_safety' });
  });

  it('shows the owner who drives, waits and drove', async () => {
    const { service, prisma } = setup();
    const lastAt = new Date('2026-12-01T10:00:00.000Z');
    prisma.session.groupBy
      .mockResolvedValueOnce([
        { userId: 'driver', _count: { _all: 2 }, _sum: { durationMs: 1000 } },
        { userId: 'bob', _count: { _all: 1 }, _sum: { durationMs: null } },
      ])
      .mockResolvedValueOnce([
        { userId: 'bob', _count: { _all: 5 }, _sum: { durationMs: 7000 }, _max: { startedAt: lastAt } },
      ]);
    await expect(service.activity('robot-1', OWNER)).resolves.toEqual({
      driver: { id: 'driver', username: 'driver' },
      turnEndsAt: new Date(1_800_000_000_000).toISOString(),
      stoppedBy: null,
      watching: 3,
      line: [
        { id: 'bob', username: 'bob', displayName: null, position: 1 },
        { id: 'boss', username: 'boss', displayName: null, position: 2 },
      ],
      week: { turns: 3, people: 2, driveMs: 1000 },
      recentDrivers: [expect.objectContaining({ id: 'bob', turns: 5, driveMs: 7000, lastAt: lastAt.toISOString() })],
      restrictions: [],
    });
  });
});
