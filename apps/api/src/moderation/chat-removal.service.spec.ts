import { validate } from 'class-validator';
import { ChatRemovalService } from './chat-removal.service';
import { RemoveChatDto } from './moderation.dto';

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';

function setup() {
  const prisma = {
    adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
    chatMessage: { updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
  };
  const live = { chatRemoved: jest.fn() };
  return { prisma, live, service: new ChatRemovalService(prisma, live) };
}

describe('ChatRemovalService', () => {
  it('removes the messages in one room, tells it and logs who did it', async () => {
    const { service, prisma, live } = setup();
    await expect(service.remove({ userId: USER_ID, robotId: 'robot-1' }, 'mod-1')).resolves.toEqual({ removed: 3 });
    expect(prisma.chatMessage.updateMany).toHaveBeenCalledWith({
      where: { userId: USER_ID, robotId: 'robot-1', deletedAt: null },
      data: { deletedAt: expect.any(Date), deletedById: 'mod-1' },
    });
    expect(live.chatRemoved).toHaveBeenCalledWith(USER_ID, 'robot-1');
    expect(prisma.adminAuditLog.create).toHaveBeenCalledWith({
      data: {
        actorId: 'mod-1', action: 'remove_chat', targetType: 'user', targetId: USER_ID,
        payload: { userId: USER_ID, robotId: 'robot-1', removed: 3 },
      },
    });
  });

  it('removes them everywhere without a robot', async () => {
    const { service, prisma, live } = setup();
    await service.remove({ userId: USER_ID }, 'mod-1');
    expect(prisma.chatMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: USER_ID, deletedAt: null } }),
    );
    expect(live.chatRemoved).toHaveBeenCalledWith(USER_ID, undefined);
  });

  it('only tells the rooms about guests, whose messages are not stored', async () => {
    const { service, prisma, live } = setup();
    await expect(service.remove({ userId: 'guest:abcdef' }, 'mod-1')).resolves.toEqual({ removed: 0 });
    expect(prisma.chatMessage.updateMany).not.toHaveBeenCalled();
    expect(live.chatRemoved).toHaveBeenCalledWith('guest:abcdef', undefined);
    expect(prisma.adminAuditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ targetId: null }) });
  });

  it.each([[USER_ID, 0], ['guest:abcdef', 0], ['alice', 1], ['', 1]])('checks the ID %p', async (userId, errors) => {
    expect(await validate(Object.assign(new RemoveChatDto(), { userId }))).toHaveLength(errors);
  });
});
