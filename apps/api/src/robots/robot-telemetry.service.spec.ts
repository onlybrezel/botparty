import { RobotTelemetryService } from './robot-telemetry.service';

function setup() {
  const redis = { get: jest.fn(), lrange: jest.fn(), pipeline: jest.fn(), set: jest.fn() };
  const robot = { findUnique: jest.fn().mockResolvedValue({ id: 'robot-1', ownerId: 'owner' }) };
  const service = new RobotTelemetryService({ robot }, redis);
  const stored = (): unknown => JSON.parse(String(redis.set.mock.calls[0]?.[1]));
  return { redis, service, stored };
}

describe('RobotTelemetryService', () => {
  it('takes a partial report and drops null and unknown values', async () => {
    const { service, stored } = setup();
    await service.ingestTelemetryByRobotId('robot-1', {
      clientVersion: '2.0.0',
      temperatureC: null,
      gitBranch: null,
      cpuPercent: 140,
      cameraFrames: 12,
      emergencyStopped: true,
      motorProblem: ' No Arduino found. ',
      somethingNew: { nested: true },
    });

    expect(stored()).toMatchObject({
      clientVersion: '2.0.0',
      temperatureC: null,
      gitBranch: null,
      cpuPercent: 100,
      cameraFrames: 12,
      commandsReceived: 0,
      emergencyStopped: true,
      motorProblem: 'No Arduino found.',
    });
    expect(stored()).not.toHaveProperty('somethingNew');
    expect(stored()).not.toHaveProperty('cameras');
  });

  it('keeps what the cameras report and drops unreadable entries', async () => {
    const { service, stored } = setup();
    const front = { id: 'front', label: 'Front', state: 'live', targetFps: 30, fps: 16.6 };
    const broken = { id: 'arm', label: 'Arm', state: 'error', error: 'The camera is not plugged in.' };
    await service.ingestTelemetryByRobotId('robot-1', {
      cameras: [{ ...front, damagedPercent: 'many', extra: 1 }, { id: 'rear' }, null, broken],
    });
    expect(stored()).toHaveProperty('cameras', [front, broken]);
  });

  it('shows the owner the latest report', async () => {
    const { redis, service } = setup();
    await expect(service.getTelemetry('robot-1', 'owner')).resolves.toEqual({ latest: null });
    redis.get.mockResolvedValue('{"cpuPercent":5}');
    await expect(service.getTelemetry('robot-1', 'owner')).resolves.toEqual({ latest: { cpuPercent: 5 } });
    await expect(service.getTelemetry('robot-1', 'someone')).rejects.toThrow('Robot not found');
  });
});
