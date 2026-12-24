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
    });
    expect(stored()).not.toHaveProperty('somethingNew');
  });
});
