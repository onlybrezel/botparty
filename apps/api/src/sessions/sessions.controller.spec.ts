import { SessionsController } from './sessions.controller';

describe('SessionsController', () => {
  let sessionsService: {
    findByUser: jest.Mock;
    findDetailForRequester: jest.Mock;
  };
  let controller: SessionsController;

  beforeEach(() => {
    sessionsService = {
      findByUser: jest.fn(),
      findDetailForRequester: jest.fn(),
    };
    controller = new SessionsController(sessionsService);
  });

  it('returns the authenticated user session history with numeric limits', async () => {
    sessionsService.findByUser.mockResolvedValue([{ id: 'session-1' }]);

    const sessions = await controller.getMySessions({ sub: 'user-1' }, '25');

    expect(sessionsService.findByUser).toHaveBeenCalledWith('user-1', 25);
    expect(sessions).toEqual([{ id: 'session-1' }]);
  });

  it('returns a requester-scoped session detail entry', async () => {
    sessionsService.findDetailForRequester.mockResolvedValue({ id: 'session-1', replayCandidates: [] });

    const session = await controller.getMySession({ sub: 'user-1' }, 'session-1');

    expect(sessionsService.findDetailForRequester).toHaveBeenCalledWith('session-1', 'user-1');
    expect(session).toEqual({ id: 'session-1', replayCandidates: [] });
  });

  it.each(['0', '-1', '201', '2.5', 'not-a-number'])(
    'rejects invalid session history limit %s',
    async (limit) => {
      await expect(controller.getMySessions({ sub: 'user-1' }, limit)).rejects.toMatchObject({
        status: 400,
      });
      expect(sessionsService.findByUser).not.toHaveBeenCalled();
    },
  );
});
