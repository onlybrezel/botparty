import { ControlButtonAccess, LIMITS, WS_EVENTS } from '@botparty/shared';
import { InsufficientFundsError } from '../wallet/wallet.service';
import { ControlHandler } from './control.handler';
import { createWsClient } from '../test/ws-client.fixture';


const ROBOT_ID = '550e8400-e29b-41d4-a716-446655440000';
const COMMAND_ID = 'd9428888-122b-11e1-b85c-61cd3cbb3210';
const BUTTON_ID = '3d594650-3436-4ba4-902f-1f83eac34c0c';

describe('ControlHandler', () => {
  function buildHandler() {
    const ctx = {
      getOpenRobotClient: jest.fn(),
      buildCommandMetadata: jest.fn().mockReturnValue({ source: 'viewer' }),
      consumeControlCooldown: jest.fn().mockReturnValue(true),
      isRoomModerator: jest.fn().mockReturnValue(false),
      getRestriction: jest.fn().mockResolvedValue(null),
      currentDriver: jest.fn<string | null, [string]>().mockReturnValue('user-1'),
      currentStop: jest.fn<{ by: string; at: number } | null, [string]>().mockReturnValue(null),
      commandSent: jest.fn(),
    };
    const robotsService = {
      findByIdCached: jest.fn().mockResolvedValue({
        id: ROBOT_ID,
        ownerId: 'owner-1',
        queueMode: 'FIRST_COME',
      }),
      getAccessPolicy: jest.fn().mockResolvedValue({ control: 'ALL' }),
    };
    const controlsService = {
      getEnabledButtonsForRobot: jest.fn().mockResolvedValue([
        {
          id: BUTTON_ID,
          command: 'forward',
          access: ControlButtonAccess.QUEUE_TURN,
          cooldownMs: 120,
          costCredits: 0,
        },
      ]),
    };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn(),
      transaction: { create: jest.fn(), findUnique: jest.fn() },
      adminAuditLog: { create: jest.fn() },
      billingIntent: { findFirst: jest.fn(), findUniqueOrThrow: jest.fn(), update: jest.fn() },
      billingWebhookEvent: { create: jest.fn() },
      payoutRequest: { create: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
      walletIdempotencyKey: { create: jest.fn(), update: jest.fn() },
      controlCommand: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
      },
      robot: {
        findUnique: jest.fn().mockResolvedValue({ ownerId: 'owner-1' }),
      },
    };
    const walletService = {
      runSerializable: jest.fn(),
      debitInTransaction: jest.fn().mockResolvedValue({ balanceAfter: 80 }),
      completeReservedControlInTransaction: jest.fn().mockResolvedValue(undefined),
      compensateReservedControlInTransaction: jest.fn().mockResolvedValue({ balanceAfter: 100 }),
      listStaleReservedControlIds: jest.fn().mockResolvedValue([]),
    };
    walletService.runSerializable.mockImplementation(<T>(callback: (transaction: typeof tx) => Promise<T>) => callback(tx));
    const features = {
      isEnabled: jest.fn().mockReturnValue(false),
    };

    return {
      handler: new ControlHandler(
        ctx,
        robotsService,
        controlsService,
        walletService,
        features,
      ),
      ctx,
      robotsService,
      controlsService,
      walletService,
      features,
      tx,
    };
  }

  function createClient(overrides: Record<string, unknown> = {}) {
    return createWsClient({
      id: 'viewer-1',
      send: jest.fn(),
      watchingRobotId: ROBOT_ID,
      userId: 'user-1',
      username: 'alpha',
      role: 'USER',
      isGuest: false,
      ...overrides,
    });
  }

  function payload(overrides: Record<string, unknown> = {}) {
    return {
      robotId: ROBOT_ID,
      commandId: COMMAND_ID,
      buttonId: BUTTON_ID,
      command: 'forward',
      timestamp: Date.now(),
      ...overrides,
    };
  }

  function expectError(client: ReturnType<typeof createClient>, message: string) {
    expect(client.send).toHaveBeenCalledWith(
      JSON.stringify({ event: WS_EVENTS.ERROR, data: { message } }),
    );
  }

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('validation and access', () => {
    it('rejects malformed and blank commands', async () => {
      const { handler } = buildHandler();
      const client = createClient();

      await handler.handle(client, { command: 'forward' });
      expectError(client, 'Invalid control command payload');

      await handler.handle(client, payload({ command: '   ' }));
      expectError(client, 'Invalid control command');
    });

    it.each([0, Date.now() - 3_600_000, Date.now() + 3_600_000, null, undefined])(
      'never compares clocks: timestamp %s is ignored',
      async (timestamp) => {
        const { handler, ctx } = buildHandler();
        const robotClient = { send: jest.fn() };
        ctx.getOpenRobotClient.mockReturnValue(robotClient);
        const client = createClient();

        await handler.handle(client, payload({ timestamp }));

        expect(robotClient.send).toHaveBeenCalledTimes(1);
        expect(client.send).not.toHaveBeenCalled();
      },
    );

    it('refuses commands while the emergency stop is active', async () => {
      const { handler, ctx } = buildHandler();
      const robotClient = { send: jest.fn() };
      ctx.getOpenRobotClient.mockReturnValue(robotClient);
      ctx.currentStop.mockReturnValue({ by: 'alpha', at: 1 });
      const client = createClient();

      await handler.handle(client, payload({ command: 'stop' }));
      expect(client.send).not.toHaveBeenCalled();
      await handler.handle(client, payload());
      expect(client.send).toHaveBeenCalledWith(expect.stringContaining('"code":"EMERGENCY_STOPPED"'));
      expect(robotClient.send).not.toHaveBeenCalled();
    });

    it('drops a command when the turn ends or a stop overtakes it during the checks', async () => {
      const ended = buildHandler();
      const robotClient = { send: jest.fn() };
      ended.ctx.getOpenRobotClient.mockReturnValue(robotClient);
      ended.ctx.currentDriver.mockReturnValueOnce('user-1').mockReturnValue(null);
      await ended.handler.handle(createClient(), payload());
      expect(robotClient.send).not.toHaveBeenCalled();
      expect(ended.ctx.commandSent).not.toHaveBeenCalled();

      const overtaken = buildHandler();
      overtaken.ctx.getOpenRobotClient.mockReturnValue(robotClient);
      let release = (_value: null) => {};
      overtaken.ctx.getRestriction.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
      const client = createClient();
      const slow = overtaken.handler.handle(client, payload());
      await overtaken.handler.handle(client, payload({ command: 'stop', buttonId: undefined }));
      release(null);
      await slow;
      expect(robotClient.send).toHaveBeenCalledTimes(1);
      expect(robotClient.send).toHaveBeenCalledWith(expect.stringContaining('"command":"stop"'));
    });

    it('refuses a command that was being checked when the emergency stop came', async () => {
      const { handler, ctx } = buildHandler();
      const robotClient = { send: jest.fn() };
      ctx.getOpenRobotClient.mockReturnValue(robotClient);
      ctx.currentStop.mockReturnValueOnce(null).mockReturnValue({ by: 'owner', at: 1 });
      const client = createClient();

      await handler.handle(client, payload());

      expect(robotClient.send).not.toHaveBeenCalled();
      expect(client.send).toHaveBeenCalledWith(expect.stringContaining('EMERGENCY_STOPPED'));
    });

    it('lets the owner drive while control is off for everyone else', async () => {
      const { handler, ctx, robotsService } = buildHandler();
      const robotClient = { send: jest.fn() };
      ctx.getOpenRobotClient.mockReturnValue(robotClient);
      ctx.currentDriver.mockReturnValue('owner-1');
      robotsService.getAccessPolicy.mockResolvedValue({ control: 'DISABLED' });

      await handler.handle(createClient({ userId: 'owner-1' }), payload());

      expect(robotClient.send).toHaveBeenCalledTimes(1);
    });

    it('ignores a late key release after the turn', async () => {
      const { handler, ctx } = buildHandler();
      ctx.currentDriver.mockReturnValue(null);
      const client = createClient();

      await handler.handle(client, payload({ command: 'stop', buttonId: undefined }));

      expect(client.send).not.toHaveBeenCalled();
    });

    it('requires room membership and honors disabled or authenticated-only policies', async () => {
      const first = buildHandler();
      const outside = createClient({ watchingRobotId: 'another-room' });
      await first.handler.handle(outside, payload());
      expectError(outside, 'Join the room before sending controls');

      const second = buildHandler();
      second.robotsService.getAccessPolicy.mockResolvedValue({ control: 'DISABLED' });
      const disabled = createClient();
      await second.handler.handle(disabled, payload());
      expectError(disabled, 'Control is disabled for this robot');

      const third = buildHandler();
      third.robotsService.getAccessPolicy.mockResolvedValue({ control: 'AUTHENTICATED' });
      const guest = createClient({ userId: undefined, isGuest: true });
      await third.handler.handle(guest, payload());
      expectError(guest, 'Please sign in to control this robot');
    });

    it('blocks unauthorized buttons, active restrictions, offline robots, and cooldowns', async () => {
      const unauthorized = buildHandler();
      unauthorized.controlsService.getEnabledButtonsForRobot.mockResolvedValue([]);
      unauthorized.ctx.currentDriver.mockReturnValue('another-user');
      const noTurn = createClient();
      await unauthorized.handler.handle(noTurn, payload({ buttonId: undefined }));
      expectError(noTurn, 'Wait for your turn in the queue before sending controls');

      const restricted = buildHandler();
      restricted.ctx.getRestriction.mockResolvedValue({ action: 'TIMEOUT' });
      const restrictedClient = createClient();
      await restricted.handler.handle(restrictedClient, payload());
      expect(restricted.ctx.commandSent).not.toHaveBeenCalled();
      expect(restrictedClient.send).toHaveBeenCalledWith(
        JSON.stringify({
          event: WS_EVENTS.ERROR,
          data: {
            message: 'You are restricted in this room',
            restriction: { action: 'TIMEOUT' },
          },
        }),
      );

      const offline = buildHandler();
      const offlineClient = createClient();
      await offline.handler.handle(offlineClient, payload());
      expectError(offlineClient, 'The robot is offline');

      const coolingDown = buildHandler();
      coolingDown.ctx.getOpenRobotClient.mockReturnValue({ send: jest.fn() });
      coolingDown.ctx.consumeControlCooldown.mockReturnValue(false);
      const coolingClient = createClient();
      await coolingDown.handler.handle(coolingClient, payload());
      expect(coolingDown.ctx.commandSent).not.toHaveBeenCalled();
    });

    it('passes the position of a pad on and gives its values room to arrive close together', async () => {
      const { handler, ctx } = buildHandler();
      const send = jest.fn();
      ctx.getOpenRobotClient.mockReturnValue({ send });
      await handler.handle(createClient(), payload());
      await handler.handle(createClient(), payload({ value: { x: 10, y: -20.5, extra: 1 } }));

      const [usual, forValues] = ctx.consumeControlCooldown.mock.calls.map((call: unknown[]) => Number(call[3]));
      expect(forValues).toBe(Number(usual) / 2);
      expect(JSON.parse(send.mock.calls[1][0]).data.value).toEqual({ x: 10, y: -20.5 });

      const client = createClient();
      await handler.handle(client, payload({ value: { x: 'left', y: 0 } }));
      expectError(client, 'Invalid control command payload');
    });

    it('needs no turn in disabled queue mode', async () => {
      const { handler, ctx, robotsService } = buildHandler();
      robotsService.findByIdCached.mockResolvedValue({
        id: ROBOT_ID,
        ownerId: 'owner-1',
        queueMode: 'DISABLED',
      });
      ctx.getOpenRobotClient.mockReturnValue({ send: jest.fn() });
      ctx.currentDriver.mockReturnValue(null);

      await handler.handle(createClient(), payload());

      expect(ctx.commandSent).toHaveBeenCalled();
    });
  });

  describe('paid command reservation', () => {
    function preparePaid() {
      const built = buildHandler();
      built.controlsService.getEnabledButtonsForRobot.mockResolvedValue([
        {
          id: BUTTON_ID,
          command: 'forward',
          access: ControlButtonAccess.EVERYONE,
          cooldownMs: 0,
          costCredits: 20,
        },
      ]);
      built.ctx.getOpenRobotClient.mockReturnValue({ send: jest.fn() });
      return built;
    }

    it('fails closed when paid controls are disabled or identity/payee data is missing', async () => {
      const disabled = preparePaid();
      const disabledClient = createClient();
      await disabled.handler.handle(disabledClient, payload());
      expect(disabledClient.send).toHaveBeenCalledWith(
        expect.stringContaining('FEATURE_DISABLED'),
      );

      const guest = preparePaid();
      guest.features.isEnabled.mockReturnValue(true);
      const guestClient = createClient({ userId: undefined });
      await guest.handler.handle(guestClient, payload());
      expect(guestClient.send).toHaveBeenCalledWith(expect.stringContaining('AUTH_REQUIRED'));

      const noOwner = preparePaid();
      noOwner.features.isEnabled.mockReturnValue(true);
      noOwner.robotsService.findByIdCached.mockResolvedValue({
        id: ROBOT_ID,
        ownerId: null,
        queueMode: 'DISABLED',
      });
      const noOwnerClient = createClient();
      await noOwner.handler.handle(noOwnerClient, payload());
      expectError(noOwnerClient, 'Robot owner is unavailable for paid controls');
    });

    it('does not transfer funds when the owner presses a paid button', async () => {
      const { handler, features, ctx, walletService } = preparePaid();
      features.isEnabled.mockReturnValue(true);
      const client = createClient({ userId: 'owner-1' });

      await handler.handle(client, payload());

      expect(walletService.runSerializable).not.toHaveBeenCalled();
      expect(ctx.commandSent).toHaveBeenCalledWith(ROBOT_ID);
    });

    it('returns duplicate, insufficient-funds, and generic reservation failures safely', async () => {
      const duplicate = preparePaid();
      duplicate.features.isEnabled.mockReturnValue(true);
      duplicate.tx.controlCommand.findUnique.mockResolvedValue({ id: COMMAND_ID });
      const duplicateClient = createClient();
      await duplicate.handler.handle(duplicateClient, payload());
      expect(duplicateClient.send).toHaveBeenCalledWith(
        expect.stringContaining('duplicate'),
      );

      const insufficient = preparePaid();
      insufficient.features.isEnabled.mockReturnValue(true);
      insufficient.walletService.debitInTransaction.mockRejectedValue(
        new InsufficientFundsError(20, 4),
      );
      const insufficientClient = createClient();
      await insufficient.handler.handle(insufficientClient, payload());
      expect(insufficientClient.send).toHaveBeenCalledWith(
        expect.stringContaining(WS_EVENTS.WALLET_INSUFFICIENT_FUNDS),
      );

      const failed = preparePaid();
      failed.features.isEnabled.mockReturnValue(true);
      failed.walletService.runSerializable.mockRejectedValue(
        new Error('database offline'),
      );
      const failedClient = createClient();
      await failed.handler.handle(failedClient, payload());
      expectError(failedClient, 'Could not charge for control');
    });

    it('reserves, forwards, reports pending balance, and finalizes an ACK', async () => {
      const { handler, features, ctx, tx, walletService } = preparePaid();
      features.isEnabled.mockReturnValue(true);
      const client = createClient();
      await handler.handle(client, payload({ value: 0.7 }));

      expect(tx.controlCommand.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ id: COMMAND_ID, costCredits: 20 }),
      });
      expect(client.send).toHaveBeenCalledWith(
        JSON.stringify({
          event: WS_EVENTS.WALLET_UPDATE,
          data: { balance: 80, commandId: COMMAND_ID, status: 'pending' },
        }),
      );
      expect(ctx.getOpenRobotClient().send).toHaveBeenCalledTimes(1);

      tx.controlCommand.findUnique.mockResolvedValue({
        id: COMMAND_ID,
        robotId: ROBOT_ID,
        userId: 'user-1',
        buttonId: BUTTON_ID,
        command: 'forward',
        costCredits: 20,
        ledgerGroupId: 'ledger-1',
        status: 'PENDING',
      });
      await handler.handleAck(
        createClient({ isRobot: true, robotId: ROBOT_ID }),
        { commandId: COMMAND_ID, status: 'ACK' },
      );
      expect(walletService.completeReservedControlInTransaction).toHaveBeenCalled();
      expect(tx.controlCommand.update).toHaveBeenCalledWith({
        where: { id: COMMAND_ID },
        data: expect.objectContaining({ status: 'ACKED' }),
      });
      expect(client.send).toHaveBeenCalledWith(expect.stringContaining('completed'));
      handler.shutdown();
    });

    it('compensates a reservation when socket forwarding throws', async () => {
      const { handler, features, ctx, tx, walletService } = preparePaid();
      features.isEnabled.mockReturnValue(true);
      ctx.getOpenRobotClient.mockReturnValue({
        send: jest.fn(() => {
          throw new Error('socket closed');
        }),
      });
      tx.controlCommand.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: COMMAND_ID,
          robotId: ROBOT_ID,
          userId: 'user-1',
          costCredits: 20,
          ledgerGroupId: 'ledger-1',
          status: 'PENDING',
        });

      await expect(handler.handle(createClient(), payload())).rejects.toThrow('socket closed');

      expect(walletService.compensateReservedControlInTransaction).toHaveBeenCalled();
      expect(tx.controlCommand.update).toHaveBeenCalledWith({
        where: { id: COMMAND_ID },
        data: expect.objectContaining({
          status: 'COMPENSATED',
          errorCode: 'SOCKET_SEND_FAILED',
        }),
      });
    });

    it('refunds a paid command when the turn ends while it is being charged', async () => {
      const { handler, features, ctx, tx, walletService } = preparePaid();
      features.isEnabled.mockReturnValue(true);
      ctx.currentDriver.mockReturnValueOnce('user-1').mockReturnValue(null);
      tx.controlCommand.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
        id: COMMAND_ID,
        robotId: ROBOT_ID,
        userId: 'user-1',
        costCredits: 20,
        ledgerGroupId: 'ledger-1',
        status: 'PENDING',
      });

      await handler.handle(createClient(), payload());

      expect(walletService.compensateReservedControlInTransaction).toHaveBeenCalledTimes(1);
      expect(ctx.getOpenRobotClient().send).not.toHaveBeenCalled();
    });

    it('compensates an unacknowledged reservation when the bounded ACK timer expires', async () => {
      jest.useFakeTimers();
      const { handler, features, tx, walletService } = preparePaid();
      features.isEnabled.mockReturnValue(true);
      tx.controlCommand.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: COMMAND_ID,
          robotId: ROBOT_ID,
          userId: 'user-1',
          costCredits: 20,
          ledgerGroupId: 'ledger-1',
          status: 'PENDING',
        });

      await handler.handle(createClient(), payload());
      await jest.advanceTimersByTimeAsync(3_000);

      expect(walletService.compensateReservedControlInTransaction).toHaveBeenCalledTimes(1);
      expect(tx.controlCommand.update).toHaveBeenCalledWith({
        where: { id: COMMAND_ID },
        data: expect.objectContaining({ status: 'COMPENSATED', errorCode: 'ACK_TIMEOUT' }),
      });
      handler.shutdown();
    });
  });

  describe('acknowledgement and recovery', () => {
    const stored = {
      id: COMMAND_ID,
      robotId: ROBOT_ID,
      userId: 'user-1',
      buttonId: BUTTON_ID,
      command: 'forward',
      costCredits: 20,
      ledgerGroupId: 'ledger-1',
      status: 'PENDING',
    };

    function track(handler: ReturnType<typeof buildHandler>['handler'], viewer = createClient()) {
      handler['pending'].set(COMMAND_ID, {
        robotId: ROBOT_ID,
        userId: 'user-1',
        ownerId: 'owner-1',
        amount: 20,
        timer: setTimeout(() => undefined, 60_000),
        client: viewer,
      });
      return viewer;
    }

    it('ignores invalid acknowledgements and does no work for free commands', async () => {
      const { handler, walletService } = buildHandler();
      const robot = createClient({ isRobot: true, robotId: ROBOT_ID });
      await handler.handleAck(createClient(), { commandId: COMMAND_ID, status: 'ACK' });
      await handler.handleAck(robot, { commandId: 'invalid', status: 'ACK' });
      await handler.handleAck(robot, { commandId: COMMAND_ID, status: 'ACK' });
      expect(walletService.runSerializable).not.toHaveBeenCalled();
    });

    it('changes nothing for unknown, foreign or finished commands', async () => {
      const { handler, tx } = buildHandler();
      track(handler);
      const robot = createClient({ isRobot: true, robotId: ROBOT_ID });
      await handler.handleAck(robot, { commandId: COMMAND_ID, status: 'ACK' });
      tx.controlCommand.findUnique.mockResolvedValueOnce({
        ...stored,
        robotId: '650e8400-e29b-41d4-a716-446655440000',
      });
      await handler.handleAck(robot, { commandId: COMMAND_ID, status: 'ACK' });
      tx.controlCommand.findUnique.mockResolvedValueOnce({ ...stored, status: 'ACKED' });
      await handler.handleAck(robot, { commandId: COMMAND_ID, status: 'ACK' });
      expect(tx.controlCommand.update).not.toHaveBeenCalled();
      handler.shutdown();
    });

    it('compensates NACKs and reports refund/failure to a pending viewer', async () => {
      const { handler, tx, walletService } = buildHandler();
      const viewer = track(handler);
      tx.controlCommand.findUnique.mockResolvedValue(stored);

      await handler.handleAck(
        createClient({ isRobot: true, robotId: ROBOT_ID }),
        { commandId: COMMAND_ID, status: 'NACK', message: 'motor rejected' },
      );

      expect(walletService.compensateReservedControlInTransaction).toHaveBeenCalled();
      expect(viewer.send).toHaveBeenCalledWith(expect.stringContaining('refunded'));
      expect(viewer.send).toHaveBeenCalledWith(expect.stringContaining('ROBOT_NACK'));
    });

    it('does not settle ACKs without a payee or ledger group', async () => {
      const { handler, tx, walletService } = buildHandler();
      tx.controlCommand.findUnique
        .mockResolvedValueOnce({ ...stored, ledgerGroupId: null })
        .mockResolvedValueOnce(stored);
      const robot = createClient({ isRobot: true, robotId: ROBOT_ID });
      track(handler);
      await handler.handleAck(robot, { commandId: COMMAND_ID, status: 'ACK' });
      track(handler);
      tx.robot.findUnique.mockResolvedValueOnce(null);
      await handler.handleAck(robot, { commandId: COMMAND_ID, status: 'ACK' });
      expect(walletService.completeReservedControlInTransaction).not.toHaveBeenCalled();
    });

    it('reconciles each stale reservation and leaves already-final rows unchanged', async () => {
      const { handler, tx, walletService } = buildHandler();
      walletService.listStaleReservedControlIds.mockResolvedValue([COMMAND_ID]);
      tx.controlCommand.findUnique.mockResolvedValue({ ...stored, status: 'ACKED' });

      await handler.reconcilePendingCommands();

      expect(walletService.listStaleReservedControlIds).toHaveBeenCalledWith(expect.any(Date));
      expect(walletService.compensateReservedControlInTransaction).not.toHaveBeenCalled();
      handler.shutdown();
    });
  });

  it('goes on with the next stale reservation when one cannot be refunded', async () => {
    const { handler, walletService, tx } = buildHandler();
    walletService.listStaleReservedControlIds.mockResolvedValue(['broken', COMMAND_ID]);
    walletService.runSerializable.mockRejectedValueOnce(new Error('offline'));
    tx.controlCommand.findUnique.mockResolvedValue(null);

    await expect(handler.reconcilePendingCommands()).resolves.toBeUndefined();

    expect(walletService.runSerializable).toHaveBeenCalledTimes(2);
    const olderThan = walletService.listStaleReservedControlIds.mock.calls[0]?.[0] as Date;
    expect(Date.now() - olderThan.getTime()).toBeGreaterThanOrEqual(30_000);
    handler.shutdown();
  });

  describe('command authorization matrix', () => {
    async function authorize(
      built: ReturnType<typeof buildHandler>,
      overrides: Record<string, unknown> = {},
    ) {
      return built.handler.authorizeCommand({
        robot: { id: ROBOT_ID, ownerId: 'owner-1', queueMode: 'FIRST_COME' },
        client: createClient(),
        command: 'forward',
        buttonId: BUTTON_ID,
        currentControllerUserId: 'user-1',
        ...overrides,
      });
    }

    it('supports safe fallback controls and rejects unknown fallbacks', async () => {
      const built = buildHandler();
      built.controlsService.getEnabledButtonsForRobot.mockResolvedValue([]);
      await expect(authorize(built)).resolves.toEqual(
        expect.objectContaining({ allowed: true, cooldownMs: LIMITS.DEFAULT_CONTROL_COOLDOWN_MS }),
      );
      await expect(authorize(built, { command: 'stop' })).resolves.toEqual(
        expect.objectContaining({ allowed: true, cooldownMs: 0 }),
      );
      await expect(authorize(built, { command: 'dance' })).resolves.toEqual(
        expect.objectContaining({ allowed: false, message: 'Unknown or disabled control' }),
      );
    });

    it('authorizes emergency stop for queue holder, disabled queue, or moderator', async () => {
      const built = buildHandler();
      await expect(authorize(built, { command: 'stop' })).resolves.toHaveProperty('allowed', true);
      await expect(
        authorize(built, {
          command: 'stop',
          currentControllerUserId: null,
          robot: { id: ROBOT_ID, ownerId: 'owner-1', queueMode: 'DISABLED' },
        }),
      ).resolves.toHaveProperty('allowed', true);
      built.ctx.isRoomModerator.mockReturnValueOnce(true);
      await expect(
        authorize(built, { command: 'stop', currentControllerUserId: 'another-user' }),
      ).resolves.toHaveProperty('allowed', true);
      await expect(
        authorize(built, { command: 'stop', currentControllerUserId: 'another-user' }),
      ).resolves.toHaveProperty('allowed', false);
    });

    it('matches button id and command and clamps negative button values', async () => {
      const built = buildHandler();
      built.controlsService.getEnabledButtonsForRobot.mockResolvedValue([
        {
          id: BUTTON_ID,
          command: 'forward',
          access: ControlButtonAccess.EVERYONE,
          cooldownMs: -20,
          costCredits: -10,
        },
      ]);
      await expect(authorize(built)).resolves.toEqual({
        allowed: true,
        message: '',
        cooldownMs: 0,
        costCredits: 0,
        buttonId: BUTTON_ID,
      });
      await expect(authorize(built, { buttonId: undefined })).resolves.toHaveProperty(
        'allowed',
        false,
      );
    });

    it('enforces owner, moderator, and queue-turn button roles', async () => {
      const owner = buildHandler();
      owner.controlsService.getEnabledButtonsForRobot.mockResolvedValue([
        { id: BUTTON_ID, command: 'forward', access: ControlButtonAccess.OWNER, cooldownMs: 0 },
      ]);
      await expect(authorize(owner)).resolves.toEqual(
        expect.objectContaining({ allowed: false, message: 'This control is reserved for the robot owner' }),
      );
      await expect(
        authorize(owner, { client: createClient({ userId: 'owner-1' }) }),
      ).resolves.toHaveProperty('allowed', true);

      const moderator = buildHandler();
      moderator.controlsService.getEnabledButtonsForRobot.mockResolvedValue([
        {
          id: BUTTON_ID,
          command: 'forward',
          access: ControlButtonAccess.MODERATOR,
          cooldownMs: 0,
        },
      ]);
      await expect(authorize(moderator)).resolves.toEqual(
        expect.objectContaining({
          allowed: false,
          message: 'This control is reserved for moderators',
        }),
      );
      moderator.ctx.isRoomModerator.mockReturnValue(true);
      await expect(authorize(moderator)).resolves.toHaveProperty('allowed', true);

      const queue = buildHandler();
      await expect(
        authorize(queue, { currentControllerUserId: 'another-user' }),
      ).resolves.toEqual(
        expect.objectContaining({
          allowed: false,
          message: 'Wait for your turn in the queue before sending controls',
        }),
      );
    });
  });

  it('forwards the command with the button', async () => {
    const { handler, ctx } = buildHandler();
    const client = createClient();
    const robotClient = { send: jest.fn() };
    jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    ctx.getOpenRobotClient.mockReturnValue(robotClient);

    await handler.handle(client, payload());

    expect(robotClient.send).toHaveBeenCalledWith(JSON.stringify({
      event: WS_EVENTS.CONTROL_COMMAND,
      data: {
        commandId: COMMAND_ID,
        buttonId: BUTTON_ID,
        command: 'forward',
        metadata: { source: 'viewer' },
        timestamp: 1_700_000_000_000,
      },
    }));
    expect(ctx.commandSent).toHaveBeenCalledWith(ROBOT_ID);
    expect(client.send).not.toHaveBeenCalled();
  });
});
