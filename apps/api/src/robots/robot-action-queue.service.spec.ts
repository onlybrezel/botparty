import { NotFoundException } from '@nestjs/common';
import { RobotActionQueueService } from './robot-action-queue.service';

describe('RobotActionQueueService', () => {
  let service: RobotActionQueueService;
  let prisma: {
    robot: {
      findUnique: jest.Mock;
    };
  };
  let redis: {
    lrange: jest.Mock;
    del: jest.Mock;
    rpush: jest.Mock;
    ltrim: jest.Mock;
    expire: jest.Mock;
    multi: jest.Mock;
  };
  let transaction: { lrange: jest.Mock; del: jest.Mock; exec: jest.Mock };
  let live: { actionQueued: jest.Mock };
  let access: {
    getStreamPolicy: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      robot: {
        findUnique: jest.fn().mockResolvedValue({ id: 'robot-1', ownerId: 'owner-1' }),
      },
    };
    transaction = {
      lrange: jest.fn().mockReturnThis(),
      del: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([[null, []], [null, 0]]),
    };
    redis = {
      multi: jest.fn(() => transaction),
      lrange: jest.fn().mockResolvedValue([]),
      del: jest.fn().mockResolvedValue(1),
      rpush: jest.fn().mockResolvedValue(1),
      ltrim: jest.fn().mockResolvedValue('OK'),
      expire: jest.fn().mockResolvedValue(1),
    };
    access = {
      getStreamPolicy: jest.fn().mockResolvedValue({ targetBitrateKbps: 1200 }),
    };
    live = { actionQueued: jest.fn().mockResolvedValue(undefined) };
    service = new RobotActionQueueService(prisma, redis, access, live);
  });

  it('deduplicates queued actions by type', async () => {
    redis.lrange.mockResolvedValueOnce([
      JSON.stringify({ id: 'action-1', type: 'restart_video', createdAt: 1234 }),
    ]);

    const result = await service.enqueueActionForRobot('robot-1', { type: 'restart_video' });

    expect(result).toEqual({
      id: 'action-1',
      type: 'restart_video',
      createdAt: 1234,
      alreadyQueued: true,
    });
    expect(redis.rpush).not.toHaveBeenCalled();
    expect(live.actionQueued).toHaveBeenCalledWith('robot-1', 'restart_video');
  });

  it('queues new actions, trims history, and clears logs for log-stream actions', async () => {
    const result = await service.enqueueAction('robot-1', 'owner-1', { type: 'set_log_stream', durationSec: 30 });

    expect(result).toEqual(
      expect.objectContaining({
        type: 'set_log_stream',
        durationSec: 30,
        alreadyQueued: false,
      }),
    );
    expect(redis.del).toHaveBeenCalledWith('robot:logs:robot-1');
    expect(redis.rpush).toHaveBeenCalledWith(
      'robot:actions:robot-1',
      expect.stringContaining('set_log_stream'),
    );
    expect(redis.ltrim).toHaveBeenCalledWith('robot:actions:robot-1', -50, -1);
    expect(redis.expire).toHaveBeenCalledWith('robot:actions:robot-1', 900);
  });

  it('pushes an action after storing it and keeps it when the push fails', async () => {
    live.actionQueued.mockImplementation(async () => {
      expect(redis.rpush).toHaveBeenCalled();
      throw new Error('socket closed');
    });

    await expect(service.enqueueAction('robot-1', 'owner-1', { type: 'reset_safety' })).resolves.toEqual(
      expect.objectContaining({ type: 'reset_safety', alreadyQueued: false }),
    );
    expect(live.actionQueued).toHaveBeenCalledWith('robot-1', 'reset_safety');
  });

  it('returns pending actions and consumes them with current stream policy', async () => {
    redis.lrange.mockResolvedValueOnce([
      JSON.stringify({ id: 'action-1', type: 'restart_chat', createdAt: 1 }),
    ]);
    transaction.exec.mockResolvedValueOnce([
      [null, [JSON.stringify({ id: 'action-2', type: 'restart_control', createdAt: 2 })]],
      [null, 1],
    ]);

    const pending = await service.getPendingActions('robot-1', 'owner-1');
    const consumed = await service.consumeActionsByRobotId('robot-1');

    expect(pending).toEqual({
      robotId: 'robot-1',
      actions: [{ id: 'action-1', type: 'restart_chat', createdAt: 1 }],
    });
    expect(consumed).toEqual({
      robotId: 'robot-1',
      stream: { targetBitrateKbps: 1200 },
      actions: [{ id: 'action-2', type: 'restart_control', createdAt: 2 }],
    });
    expect(transaction.del).toHaveBeenCalledWith('robot:actions:robot-1');
    transaction.exec.mockResolvedValueOnce([[new Error('Redis is busy'), null]]);
    await expect(service.consumeActionsByRobotId('robot-1')).rejects.toThrow('Redis is busy');
  });

  it('enforces robot existence and owner access', async () => {
    prisma.robot.findUnique.mockResolvedValueOnce(null);
    await expect(service.enqueueActionForRobot('robot-404', { type: 'restart_video' })).rejects.toThrow(
      NotFoundException,
    );

    prisma.robot.findUnique.mockResolvedValueOnce({ id: 'robot-1', ownerId: 'owner-2' });
    await expect(service.getPendingActions('robot-1', 'owner-1')).rejects.toThrow(NotFoundException);
  });
});
