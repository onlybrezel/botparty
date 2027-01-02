import { useCallback } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import { releaseFeatures } from '@/lib/release-features';
import { ControlKey, SliderControl, XYPadControl, holdHandlers } from './controls';
import {
  canBeHeld,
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

export function Arrows({ state }: { state: RobotViewState }) {
  if (!state.isDriver || !state.controlsLoaded) return null;
  const arrows = (Object.keys(ARROWS) as DriveDirection[]).flatMap((direction) => {
    const control = findDriveControl(state.controlButtons, direction);
    return control ? [{ direction, control }] : [];
  });
  if (arrows.length === 0) return null;

  return (
    <div role="group" aria-label="Drive" className="grid w-max grid-cols-3 gap-1.5">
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

export function ExtraButtons({ state }: { state: RobotViewState }) {
  const { extraButtonControls, sliderControls, xyControls } = state.widgets;
  if (extraButtonControls.length + sliderControls.length + xyControls.length === 0) return null;
  return (
    <div className="flex select-none flex-wrap items-center gap-x-2 gap-y-2.5">
      {extraButtonControls.map((button) => (
        <button
          key={button.id}
          type="button"
          {...(state.isDriver && canBeHeld(button)
            ? holdHandlers(
                () => state.press(`touch:${button.id}`, { command: button.command, button }),
                () => state.release(`touch:${button.id}`),
              )
            : { onClick: () => state.sendCommand(button.command, { button }) })}
          title={button.hotKey ? `${button.label} [${button.hotKey}]` : button.label}
          style={button.color ? { borderColor: button.color } : undefined}
          className={`flex min-h-11 min-w-11 select-none items-center justify-center gap-1.5 rounded-lg border border-[var(--control-border)] bg-[var(--card)] px-3.5 text-[15px] font-semibold transition-colors hover:bg-[var(--muted)] active:bg-[var(--secondary)] ${
            state.isDriver && canBeHeld(button) ? 'touch-none' : ''
          }`}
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

export function StopButton({ state, className }: { state: RobotViewState; className: string }) {
  if (!state.canStop) return null;
  return (
    <button
      type="button"
      onClick={state.triggerEStop}
      aria-label="Emergency stop"
      title="Nobody can drive until the owner or a moderator allows it again."
      className={`touch-none select-none rounded-xl bg-[var(--destructive)] px-2 text-lg font-bold leading-tight text-white transition hover:brightness-110 active:brightness-90 ${className}`}
    >
      Emergency stop
      <span className="mt-1 block text-[13px] font-medium">for everyone</span>
    </button>
  );
}

/** Lies on the video: in fullscreen and on phones held sideways. */
export function OverlayControls({ state }: { state: RobotViewState }) {
  return (
    <>
      <div className="absolute bottom-16 left-4 z-20 opacity-90">
        <Arrows state={state} />
      </div>
      <div className="pointer-events-none absolute bottom-16 right-4 top-[var(--own-buttons-top,0.5rem)] z-20 flex max-w-52 flex-col items-end justify-end gap-3 *:pointer-events-auto">
        <div className="min-h-0 overflow-y-auto rounded-lg bg-[var(--card)] p-2 empty:hidden">
          <ExtraButtons state={state} />
        </div>
        <StopButton state={state} className="min-h-20 w-min min-w-28 shrink-0" />
      </div>
    </>
  );
}
