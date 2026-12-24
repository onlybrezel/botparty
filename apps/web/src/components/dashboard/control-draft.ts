import type { ControlButtonAccess } from '@botparty/shared';
import { ControlButtonAccess as Access } from '@botparty/shared/constants';
import { parseWidgetConfig } from '@/components/robot-view/types';
import type { ControlButtonRecord } from '@/lib/api';

// Sliders and pads are stored in the button's `icon` text as `widget:...`.

export type ControlType = 'button' | 'slider' | 'pad';

export type ControlDraft = {
  text: string;
  command: string;
  type: ControlType;
  key: string;
  icon: string;
  from: string;
  to: string;
  start: string;
  step: string;
  vertical: boolean;
  returnToStart: boolean;
  resetOnTurnEnd: boolean;
  resetOnOffline: boolean;
  resetAfterMs: string;
  yFrom: string;
  yTo: string;
  yStart: string;
  pauseSeconds: string;
  access: ControlButtonAccess;
  colour: string;
  cost: string;
};

export const EMPTY_DRAFT: ControlDraft = {
  text: '',
  command: '',
  type: 'button',
  key: '',
  icon: '',
  from: '-100',
  to: '100',
  start: '0',
  step: '1',
  vertical: false,
  returnToStart: false,
  resetOnTurnEnd: true,
  resetOnOffline: true,
  resetAfterMs: '',
  yFrom: '-100',
  yTo: '100',
  yStart: '0',
  pauseSeconds: '0.2',
  access: Access.QUEUE_TURN,
  colour: '',
  cost: '0',
};

export const ACCESS_LABELS: ReadonlyArray<{ value: ControlButtonAccess; label: string }> = [
  { value: Access.QUEUE_TURN, label: 'Whoever is driving' },
  { value: Access.EVERYONE, label: 'Everyone' },
  { value: Access.MODERATOR, label: 'Moderators' },
  { value: Access.OWNER, label: 'Only me' },
];

export function describeControl(button: Pick<ControlButtonRecord, 'icon' | 'hotKey'>) {
  const widget = parseWidgetConfig(button.icon);
  const type = !widget ? 'Button' : widget.kind === 'slider' ? 'Slider' : 'Pad';
  return button.hotKey ? `${type}, key ${button.hotKey.toUpperCase()}` : type;
}

export function draftFromControl(button: ControlButtonRecord): ControlDraft {
  const icon = button.icon ?? '';
  const draft: ControlDraft = {
    ...EMPTY_DRAFT,
    text: button.label,
    command: button.command,
    key: button.hotKey ?? '',
    pauseSeconds: String(button.cooldownMs / 1000),
    access: button.access,
    colour: button.color ?? '',
    cost: String(button.costCredits ?? 0),
  };
  const widget = parseWidgetConfig(icon);
  if (!widget) return { ...draft, icon };

  const shared = {
    ...draft,
    returnToStart: widget.returnMode === 'center',
    resetOnTurnEnd: widget.resetOnQueueLoss,
    resetOnOffline: widget.resetOnOffline,
    resetAfterMs: widget.resetAfterMs === null ? '' : String(widget.resetAfterMs),
  };
  if (widget.kind === 'slider') {
    return {
      ...shared,
      type: 'slider',
      from: String(widget.min),
      to: String(widget.max),
      start: String(widget.start),
      step: String(widget.step),
      vertical: widget.direction === 'vertical',
    };
  }
  return {
    ...shared,
    type: 'pad',
    from: String(widget.xMin),
    to: String(widget.xMax),
    start: String(widget.xStart),
    yFrom: String(widget.yMin),
    yTo: String(widget.yMax),
    yStart: String(widget.yStart),
  };
}

export function withType(draft: ControlDraft, type: ControlType): ControlDraft {
  return { ...draft, type, returnToStart: type === 'pad' };
}

// The API stores at most 64 characters, so values the room assumes anyway are left out.
function widgetText(draft: ControlDraft) {
  if (draft.type === 'button') return draft.icon;
  const range =
    draft.type === 'slider'
      ? [
          'widget:s',
          `min=${Number(draft.from)}`,
          `max=${Number(draft.to)}`,
          Number(draft.start) !== 0 && `start=${Number(draft.start)}`,
          Number(draft.step) !== 1 && `step=${Number(draft.step)}`,
          draft.vertical && 'dir=v',
        ]
      : [
          'widget:xy',
          `xn=${Number(draft.from)}`,
          `xx=${Number(draft.to)}`,
          Number(draft.start) !== 0 && `x0=${Number(draft.start)}`,
          `yn=${Number(draft.yFrom)}`,
          `yx=${Number(draft.yTo)}`,
          Number(draft.yStart) !== 0 && `y0=${Number(draft.yStart)}`,
        ];
  const resetAfterMs = Math.round(Number(draft.resetAfterMs));
  return [
    ...range,
    !draft.returnToStart && 'r=n',
    draft.resetOnTurnEnd && 'rq=1',
    !draft.resetOnOffline && 'ro=0',
    resetAfterMs >= 100 && `ttl=${resetAfterMs}`,
  ]
    .filter(Boolean)
    .join(':');
}

const MAX_WIDGET_LENGTH = 64;

const badRange = (from: string, to: string, start: string) => {
  const [low, high, middle] = [from, to, start].map((value) =>
    value.trim() ? Number(value) : Number.NaN,
  );
  return low === undefined || high === undefined || middle === undefined
    ? true
    : !(low < high && middle >= low && middle <= high);
};

export function validateDraft(draft: ControlDraft): string | null {
  if (!draft.text.trim()) return 'Enter the text on the button.';
  if (!draft.command.trim()) return 'Enter the command.';
  const pause = Number(draft.pauseSeconds);
  if (!(pause >= 0.05 && pause <= 10)) return 'Pause between presses must be 0.05 to 10 seconds.';
  if (draft.type === 'button') return null;
  if (
    badRange(draft.from, draft.to, draft.start) ||
    (draft.type === 'pad' && badRange(draft.yFrom, draft.yTo, draft.yStart))
  ) {
    return 'Start must lie between From and To.';
  }
  if (draft.type === 'slider' && !(Number(draft.step) > 0)) return 'Step must be more than 0.';
  if (widgetText(draft).length > MAX_WIDGET_LENGTH) return 'Use shorter numbers.';
  return null;
}

export function controlFromDraft(draft: ControlDraft) {
  return {
    label: draft.text.trim(),
    command: draft.command.trim(),
    hotKey: draft.key.trim(),
    icon: widgetText(draft),
    cooldownMs: Math.round(Number(draft.pauseSeconds) * 1000),
    costCredits: Math.max(0, Math.round(Number(draft.cost)) || 0),
    access: draft.access,
  };
}
