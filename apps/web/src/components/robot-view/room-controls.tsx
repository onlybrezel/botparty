import { useCallback } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import { releaseFeatures } from '@/lib/release-features';
import { ControlKey, SliderControl, XYPadControl } from './controls';
import {
  findDriveControl,
  type ControlButton,
  type DriveDirection,
  type SliderWidgetConfig,
  type XYWidgetConfig,
} from './types';
import type { RobotViewState } from './use-robot-view-state';

const ARROWS = {
  w: { label: 'Forward', Icon: ArrowUp, cell: 'col-start-2' },
  a: { label: 'Left', Icon: ArrowLeft, cell: 'col-start-1 row-start-2' },
  s: { label: 'Backward', Icon: ArrowDown, cell: 'col-start-2 row-start-2' },
  d: { label: 'Right', Icon: ArrowRight, cell: 'col-start-3 row-start-2' },
} as const;

type Props = { state: RobotViewState; overlay: boolean };

function Arrows({ state }: { state: RobotViewState }) {
  if (!state.isDriver || !state.controlsLoaded) return null;
  const arrows = (Object.keys(ARROWS) as DriveDirection[]).flatMap((direction) => {
    const control = findDriveControl(state.controlButtons, direction);
    return control ? [{ direction, control }] : [];
  });
  if (arrows.length === 0) return null;

  return (
    <div role="group" aria-label="Drive" className="grid w-max grid-cols-3 gap-2">
      {arrows.map(({ direction, control }) => {
        const { Icon, cell, label } = ARROWS[direction];
        return (
          <div key={direction} className={cell}>
            <ControlKey
              label={control.button?.label ?? label}
              isDown={state.heldCommands.has(control.command)}
              onPress={() => state.press(`touch:${direction}`, control)}
              onRelease={() => state.release(`touch:${direction}`)}
            >
              {control.button?.icon && !control.button.icon.startsWith('widget:') ? (
                control.button.icon
              ) : (
                <Icon className="h-6 w-6" aria-hidden="true" />
              )}
            </ControlKey>
          </div>
        );
      })}
    </div>
  );
}

function Widget({
  button,
  widget,
  sendCommand,
}: {
  button: ControlButton;
  widget: SliderWidgetConfig | XYWidgetConfig;
  sendCommand: RobotViewState['sendCommand'];
}) {
  const send = useCallback(
    (value: unknown) => sendCommand(button.command, { button, value }),
    [button, sendCommand],
  );
  const shared = { label: button.label, command: button.command, color: button.color, onSendValue: send };
  return widget.kind === 'slider' ? (
    <SliderControl {...shared} config={widget} />
  ) : (
    <XYPadControl {...shared} config={widget} />
  );
}

function ExtraButtons({ state }: { state: RobotViewState }) {
  const { extraButtonControls, sliderControls, xyControls } = state.widgets;
  if (extraButtonControls.length + sliderControls.length + xyControls.length === 0) return null;
  return (
    <div className="flex flex-wrap items-start justify-center gap-2 sm:justify-start">
      {extraButtonControls.map((button) => (
        <button
          key={button.id}
          type="button"
          onClick={() => state.sendCommand(button.command, { button })}
          title={button.hotKey ? `${button.label} [${button.hotKey}]` : button.label}
          style={button.color ? { borderColor: button.color } : undefined}
          className="flex min-h-12 min-w-12 select-none items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--muted)] px-3 text-sm font-semibold text-[var(--foreground)] transition hover:border-[var(--primary)] active:scale-95"
        >
          {button.icon && <span aria-hidden="true">{button.icon}</span>}
          {button.label}
          {releaseFeatures.paidControls && button.costCredits > 0 && (
            <span className="text-xs text-amber-300">{button.costCredits} credits</span>
          )}
        </button>
      ))}
      {[...sliderControls, ...xyControls].map(({ button, widget }) => (
        <Widget key={button.id} button={button} widget={widget} sendCommand={state.sendCommand} />
      ))}
    </div>
  );
}

function StopButton({ state, className }: { state: RobotViewState; className: string }) {
  if (!state.canStop) return null;
  return (
    <button
      type="button"
      onClick={state.triggerEStop}
      aria-label="Stop the robot"
      className={`touch-none select-none rounded-xl bg-[var(--destructive)] text-xl font-black tracking-wide text-white transition hover:brightness-110 active:scale-95 ${className}`}
    >
      STOP
    </button>
  );
}

export function RoomControls({ state, overlay }: Props) {
  if (overlay) {
    return (
      <>
        <div className="absolute bottom-16 left-4 z-20 opacity-90">
          <Arrows state={state} />
        </div>
        <div className="absolute bottom-16 right-4 top-16 z-20 flex max-w-[45%] flex-col items-end justify-end gap-3">
          <div className="min-h-0 overflow-y-auto">
            <ExtraButtons state={state} />
          </div>
          <StopButton state={state} className="h-20 w-28 shrink-0" />
        </div>
      </>
    );
  }
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:flex-wrap sm:items-end">
      <Arrows state={state} />
      <StopButton state={state} className="h-16 w-full max-w-xs sm:ml-auto sm:w-36" />
      <div className="empty:hidden sm:basis-full">
        <ExtraButtons state={state} />
      </div>
    </div>
  );
}
