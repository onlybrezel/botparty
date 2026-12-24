import { ControlButtonAccess } from '@botparty/shared';
import { parseWidgetConfig } from '@/components/robot-view/types';
import type { ControlButtonRecord } from '@/lib/api';
import {
  controlFromDraft,
  describeControl,
  draftFromControl,
  EMPTY_DRAFT,
  validateDraft,
  withType,
  type ControlDraft,
} from './control-draft';

const button = (overrides: Partial<ControlButtonRecord> = {}): ControlButtonRecord => ({
  id: 'button-1',
  label: 'Forward',
  command: 'forward',
  hotKey: 'w',
  icon: null,
  cooldownMs: 200,
  costCredits: 0,
  access: ControlButtonAccess.QUEUE_TURN,
  position: 0,
  color: null,
  ...overrides,
});

const draft = (overrides: Partial<ControlDraft>): ControlDraft => ({
  ...EMPTY_DRAFT,
  text: 'Speed',
  command: 'speed',
  ...overrides,
});

describe('control draft', () => {
  it('sends an emptied key so it is really removed', () => {
    expect(controlFromDraft({ ...draftFromControl(button()), key: '' })).toMatchObject({ hotKey: '' });
  });

  it('keeps an old button symbol and shows the pause in seconds', () => {
    const loaded = draftFromControl(button({ icon: '▲', cooldownMs: 1500, color: '#ff0000' }));
    expect(loaded).toMatchObject({ type: 'button', icon: '▲', pauseSeconds: '1.5', colour: '#ff0000' });
    expect(controlFromDraft(loaded)).toMatchObject({ icon: '▲', cooldownMs: 1500 });
  });

  it('saves a slider the room can read, and loads it again', () => {
    const slider = draft({ type: 'slider', from: '0', to: '10', start: '5', step: '0.5', vertical: true });
    const { icon } = controlFromDraft(slider);
    expect(parseWidgetConfig(icon)).toMatchObject({
      kind: 'slider',
      min: 0,
      max: 10,
      start: 5,
      step: 0.5,
      direction: 'vertical',
      returnMode: 'none',
      resetOnQueueLoss: true,
      resetOnOffline: true,
    });
    expect(draftFromControl(button({ label: 'Speed', command: 'speed', hotKey: null, icon }))).toEqual(slider);
  });

  it('saves a pad that returns to its start, within the length the API allows', () => {
    const pad = withType(draft({ from: '-1000', to: '1000', yFrom: '-1000', yTo: '1000' }), 'pad');
    const { icon } = controlFromDraft(pad);
    expect(icon.length).toBeLessThanOrEqual(64);
    expect(parseWidgetConfig(icon)).toMatchObject({ kind: 'xy', xMin: -1000, yMax: 1000, returnMode: 'center' });
    expect(validateDraft(pad)).toBeNull();
  });

  it('keeps reset settings of older sliders', () => {
    const icon = 'widget:s:min=-100:max=100:start=0:step=1:dir=h:r=c:rq=0:ro=0:ttl=500';
    const loaded = draftFromControl(button({ icon }));
    expect(loaded).toMatchObject({ resetOnTurnEnd: false, resetOnOffline: false, resetAfterMs: '500' });
    expect(parseWidgetConfig(controlFromDraft(loaded).icon)).toEqual(parseWidgetConfig(icon));
  });

  it.each([
    [{ text: ' ' }, 'Enter the text on the button.'],
    [{ command: '' }, 'Enter the command.'],
    [{ pauseSeconds: '0' }, 'Pause between presses must be 0.05 to 10 seconds.'],
    [{ type: 'slider', from: '10', to: '1' }, 'Start must lie between From and To.'],
    [{ type: 'slider', from: '' }, 'Start must lie between From and To.'],
    [{ type: 'pad', yStart: '500' }, 'Start must lie between From and To.'],
    [{ type: 'slider', step: '0' }, 'Step must be more than 0.'],
    [{ type: 'pad', from: '-1234567.1234', to: '1234567.1234', yFrom: '-1234567.1234', yTo: '1234567.1234' }, 'Use shorter numbers.'],
  ] as const)('rejects %o', (change, message) => {
    expect(validateDraft(draft(change))).toBe(message);
  });

  it('describes a button in the list', () => {
    expect(describeControl(button())).toBe('Button, key W');
    expect(describeControl(button({ hotKey: null, icon: 'widget:s:min=0:max=9' }))).toBe('Slider');
    expect(describeControl(button({ hotKey: null, icon: 'widget:xy' }))).toBe('Pad');
  });
});
