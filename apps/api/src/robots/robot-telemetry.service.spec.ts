import { RobotTelemetryService } from './robot-telemetry.service';

function setup() {
  const pipeline = { set: jest.fn(), rpush: jest.fn(), ltrim: jest.fn(), expire: jest.fn(), exec: jest.fn() };
  const redis = { get: jest.fn(), lrange: jest.fn(), pipeline: jest.fn(() => pipeline) };
  const service = new RobotTelemetryService({ robot: { findUnique: jest.fn() } }, redis as never);
  const stored = (): unknown => JSON.parse(String(pipeline.set.mock.calls[0]?.[1]));
  return { service, stored };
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
});
