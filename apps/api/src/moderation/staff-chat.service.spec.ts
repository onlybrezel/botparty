import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { validate } from 'class-validator';
import { RemoveChatDto } from './moderation.dto';
import { StaffChatService } from './staff-chat.service';

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const MOD = { sub: 'mod-1', role: 'MOD' };
const AT = new Date('2026-12-01T10:00:00.000Z');

function setup(authorRole = 'USER') {
  const user = { id: USER_ID, username: 'eve', displayName: null, role: authorRole };
  const prisma = {
    chatMessage: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue({
        robotId: 'robot-1', clientMessageId: 'client-1', createdAt: AT, user, robot: { name: 'Rover' },
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 3 }),
    },
    robot: { findUnique: jest.fn().mockResolvedValue({ name: 'Rover' }) },
    user: { findUnique: jest.fn().mockResolvedValue(user) },
  };
  const live = { chatRemoved: jest.fn(), messageRemoved: jest.fn() };
  const log = { record: jest.fn().mockResolvedValue(undefined) };
  return { prisma, live, log, service: new StaffChatService(prisma, live, log) };
}

describe('StaffChatService', () => {
  it('never lists the chat of private robots, whatever is asked for', async () => {
    const { service, prisma } = setup();
    await service.list({ robotId: 'robot-1', q: '50%', before: AT.toISOString() });
    expect(prisma.chatMessage.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        isSystem: false,
        robot: { visibility: { not: 'PRIVATE' } },
        robotId: 'robot-1',
        content: { contains: '50\\%', mode: 'insensitive' },
        createdAt: { lt: AT },
      },
    }));
  });

  it('pages through messages of the same moment', async () => {
    const { service, prisma } = setup();
    const id = (index: number) => `550e8400-e29b-41d4-a716-${String(index).padStart(12, '0')}`;
    prisma.chatMessage.findMany.mockResolvedValue(Array.from({ length: 51 }, (_, index) => ({
      id: id(index), content: 'hi', createdAt: AT, deletedAt: index === 0 ? AT : null,
      user: { id: USER_ID, username: 'eve', displayName: null },
      robot: { id: 'robot-1', name: 'Rover', slug: 'rover', owner: { username: 'olga' } },
    })));
    const page = await service.list({});
    expect(page.messages).toHaveLength(50);
    expect(page.messages[0]).toEqual({
      id: id(0), content: 'hi', createdAt: AT.toISOString(), removed: true,
      user: { id: USER_ID, username: 'eve', displayName: null },
      robot: { id: 'robot-1', name: 'Rover', slug: 'rover', ownerUsername: 'olga' },
    });

    await service.list({ before: page.nextBefore ?? '' });
    expect(prisma.chatMessage.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: [{ createdAt: { lt: AT } }, { createdAt: AT, id: { lt: id(49) } }],
      }),
    }));
    await expect(service.list({ before: 'yesterday' })).rejects.toMatchObject({ status: 400 });
  });

  it('removes one message, tells the room and logs it without the text', async () => {
    const { service, live, log } = setup();
    await expect(service.removeMessage('message-1', MOD)).resolves.toEqual({ removed: 1 });
    expect(live.messageRemoved).toHaveBeenCalledWith('robot-1', {
      id: 'message-1', userId: USER_ID, clientMessageId: 'client-1', timestamp: AT.getTime(),
    });
    expect(log.record).toHaveBeenCalledWith({
      actorId: 'mod-1', action: 'remove_message', targetType: 'message', targetId: 'message-1', target: 'eve on Rover',
    });
  });

  it('keeps moderators away from what admins wrote', async () => {
    const { service, prisma, live } = setup('ADMIN');
    await expect(service.removeMessage('message-1', MOD)).rejects.toThrow(ForbiddenException);
    await expect(service.removeAll({ userId: USER_ID }, MOD)).rejects.toThrow(ForbiddenException);
    expect(prisma.chatMessage.updateMany).not.toHaveBeenCalled();
    expect(live.chatRemoved).not.toHaveBeenCalled();
    await expect(service.removeAll({ userId: USER_ID }, { sub: 'admin-2', role: 'ADMIN' })).resolves.toEqual({ removed: 3 });
  });

  it('answers 404 for an unknown message', async () => {
    const { service, prisma } = setup();
    prisma.chatMessage.findUnique.mockResolvedValue(null);
    await expect(service.removeMessage('gone', MOD)).rejects.toThrow(NotFoundException);
  });

  it('removes all messages in one room, tells it and logs who did it', async () => {
    const { service, prisma, live, log } = setup();
    await expect(service.removeAll({ userId: USER_ID, robotId: 'robot-1' }, MOD)).resolves.toEqual({ removed: 3 });
    expect(prisma.chatMessage.updateMany).toHaveBeenCalledWith({
      where: { userId: USER_ID, robotId: 'robot-1', deletedAt: null },
      data: { deletedAt: expect.any(Date), deletedById: 'mod-1' },
    });
    expect(live.chatRemoved).toHaveBeenCalledWith(USER_ID, 'robot-1');
    expect(log.record).toHaveBeenCalledWith({
      actorId: 'mod-1', action: 'remove_chat', targetType: 'user', targetId: USER_ID, target: 'eve on Rover', detail: '3 messages',
    });
  });

  it('removes them everywhere without a robot', async () => {
    const { service, prisma, live } = setup();
    await service.removeAll({ userId: USER_ID }, MOD);
    expect(prisma.chatMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: USER_ID, deletedAt: null } }),
    );
    expect(live.chatRemoved).toHaveBeenCalledWith(USER_ID, undefined);
  });

  it('only tells the rooms about guests, whose messages are not stored', async () => {
    const { service, prisma, live, log } = setup();
    await expect(service.removeAll({ userId: 'guest:abcdef' }, MOD)).resolves.toEqual({ removed: 0 });
    expect(prisma.chatMessage.updateMany).not.toHaveBeenCalled();
    expect(live.chatRemoved).toHaveBeenCalledWith('guest:abcdef', undefined);
    expect(log.record).toHaveBeenCalledWith(expect.not.objectContaining({ targetId: expect.anything() }));
  });

  it.each([[USER_ID, 0], ['guest:abcdef', 0], ['alice', 1], ['', 1]])('checks the ID %p', async (userId, errors) => {
    expect(await validate(Object.assign(new RemoveChatDto(), { userId }))).toHaveLength(errors);
  });
});
