import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createWsClient } from '../test/ws-client.fixture';
import { GatewayRuntimeSupport } from './gateway-runtime.support';

type Dependencies = ConstructorParameters<typeof GatewayRuntimeSupport>;

function build() {
  const redis = { set: jest.fn().mockResolvedValue('OK') };
  return new GatewayRuntimeSupport(
    redis as unknown as Dependencies[0],
    {} as Dependencies[1],
    {} as Dependencies[2],
    new ConfigService({}),
    new Logger('test'),
  );
}

describe('GatewayRuntimeSupport', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('closes connections that stopped answering, after 20 seconds at the latest', () => {
    const runtime = build();
    const answering = createWsClient({ terminate: jest.fn(), on: jest.fn() });
    const dead = createWsClient({ terminate: jest.fn() });
    runtime.handleConnection(answering, {});
    runtime.handleConnection(dead, {});
    const pong = (answering.on as jest.Mock).mock.calls[0]?.[1] as () => void;
    (answering.ping as jest.Mock).mockImplementation(pong);
    runtime.start();

    jest.advanceTimersByTime(10_000);
    expect(dead.ping).toHaveBeenCalledTimes(1);
    expect(dead.terminate).not.toHaveBeenCalled();
    jest.advanceTimersByTime(10_000);
    expect(dead.terminate).toHaveBeenCalledTimes(1);
    expect(answering.terminate).not.toHaveBeenCalled();
    runtime.stop();
  });

  it('keeps cooldowns per robot, person and button', () => {
    const runtime = build();
    const client = createWsClient({ userId: 'user-1' });
    expect(runtime.consumeControlCooldown(client, 'robot-1', 'forward', 120)).toBe(true);
    expect(runtime.consumeControlCooldown(client, 'robot-1', 'Forward', 120)).toBe(false);
    expect(runtime.consumeControlCooldown(client, 'robot-1', 'left', 120)).toBe(true);
    expect(runtime.consumeControlCooldown(client, 'robot-2', 'forward', 120)).toBe(true);
    jest.advanceTimersByTime(120);
    expect(runtime.consumeControlCooldown(client, 'robot-1', 'forward', 120)).toBe(true);
    expect(runtime.consumeControlCooldown(client, 'robot-1', 'stop', 0)).toBe(true);
  });
});
