'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { canBeHeld, findDriveControl, isMovement, type ControlButton, type DriveDirection } from './types';

export type DriveControl = { command: string; button: ControlButton | null };

type SendCommand = (
  command: string,
  options?: { button?: ControlButton | null; value?: unknown; repeat?: boolean },
) => void;

export const REPEAT_MS = 400;
const GAMEPAD_POLL_MS = 100;

const KEY_DIRECTION: Record<string, DriveDirection> = {
  w: 'w', arrowup: 'w',
  a: 'a', arrowleft: 'a',
  s: 's', arrowdown: 's',
  d: 'd', arrowright: 'd',
};

function isTyping(element: EventTarget | null) {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT') return true;
  return element instanceof HTMLInputElement && element.type !== 'range';
}

/**
 * Keeps track of every held drive control. Whatever is held is sent again every 400 ms, because the
 * robot stops by itself after a second without a command. When the last one is released, "stop" is sent.
 */
export function useHeldControls({
  enabled,
  sendCommand,
  sendStop,
}: {
  enabled: boolean;
  sendCommand: SendCommand;
  sendStop: () => void;
}) {
  const heldRef = useRef(new Map<string, DriveControl>());
  const [heldCommands, setHeldCommands] = useState<ReadonlySet<string>>(new Set());

  const publish = useCallback(() => {
    setHeldCommands(new Set([...heldRef.current.values()].map((control) => control.command)));
  }, []);

  const press = useCallback(
    (source: string, control: DriveControl) => {
      if (!enabled || heldRef.current.has(source)) return;
      heldRef.current.set(source, control);
      publish();
      sendCommand(control.command, { button: control.button });
    },
    [enabled, publish, sendCommand],
  );

  const release = useCallback(
    (source: string) => {
      if (!heldRef.current.delete(source)) return;
      publish();
      if (heldRef.current.size === 0) sendStop();
    },
    [publish, sendStop],
  );

  const releaseAll = useCallback(() => {
    if (heldRef.current.size === 0) return;
    heldRef.current.clear();
    publish();
    sendStop();
  }, [publish, sendStop]);

  useEffect(() => {
    if (enabled || heldRef.current.size === 0) return;
    heldRef.current.clear();
    publish();
  }, [enabled, publish]);

  const holding = heldCommands.size > 0;
  useEffect(() => {
    if (!holding) return;
    const interval = window.setInterval(() => {
      const sent = new Set<string>();
      for (const { command, button } of heldRef.current.values()) {
        if (!isMovement(command) || sent.has(command)) continue;
        sent.add(command);
        sendCommand(command, { button, repeat: true });
      }
    }, REPEAT_MS);
    return () => window.clearInterval(interval);
  }, [holding, sendCommand]);

  // The release is never seen when the page loses the focus while something is held.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) releaseAll();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (isTyping(event.target)) releaseAll();
    };
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [releaseAll]);

  return { heldCommands, press, release, releaseAll };
}

export function useControlKeyboard({
  enabled,
  canHold,
  canUseEscape,
  controlButtons,
  press,
  release,
  sendCommand,
  onEmergencyStop,
}: {
  enabled: boolean;
  /** Only the driver may send the stop that follows when a button is let go. */
  canHold: boolean;
  canUseEscape: boolean;
  controlButtons: ControlButton[];
  press: (source: string, control: DriveControl) => void;
  release: (source: string) => void;
  sendCommand: SendCommand;
  onEmergencyStop: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape') {
        // In these cases Esc only closes what is open.
        const closesSomething =
          Boolean(document.fullscreenElement)
          || document.querySelector('[role="dialog"], [role="menu"]') !== null;
        if (canUseEscape && !event.repeat && !closesSomething) onEmergencyStop();
        return;
      }
      if (!enabled || isTyping(event.target)) return;

      const key = event.key.toLowerCase();
      const onSlider = event.target instanceof HTMLInputElement && key.startsWith('arrow');
      if (onSlider) return;

      const own = controlButtons.find((button) => button.hotKey?.toLowerCase() === key);
      const direction = KEY_DIRECTION[key];
      if (direction && (!own || own.hotKey?.toLowerCase() === direction)) {
        const control = findDriveControl(controlButtons, direction);
        if (!control) return;
        event.preventDefault();
        if (!event.repeat) press(`key:${key}`, control);
        return;
      }
      if (own) {
        event.preventDefault();
        if (event.repeat) return;
        if (canHold && canBeHeld(own)) press(`key:${key}`, { command: own.command, button: own });
        else sendCommand(own.command, { button: own });
      }
    };
    const onKeyUp = (event: KeyboardEvent) => release(`key:${event.key.toLowerCase()}`);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [canHold, canUseEscape, controlButtons, enabled, onEmergencyStop, press, release, sendCommand]);
}

function readGamepad(): Set<DriveDirection> {
  const directions = new Set<DriveDirection>();
  if (document.hidden || !document.hasFocus() || isTyping(document.activeElement)) return directions;
  const pad = (navigator.getGamepads?.() ?? []).find((entry) => entry?.connected);
  if (!pad) return directions;
  const x = pad.axes[0] ?? 0;
  const y = pad.axes[1] ?? 0;
  if (y <= -0.45 || pad.buttons[12]?.pressed) directions.add('w');
  if (y >= 0.45 || pad.buttons[13]?.pressed) directions.add('s');
  if (x <= -0.45 || pad.buttons[14]?.pressed) directions.add('a');
  if (x >= 0.45 || pad.buttons[15]?.pressed) directions.add('d');
  return directions;
}

export function useGamepadControl({
  enabled,
  controlButtons,
  press,
  release,
}: {
  enabled: boolean;
  controlButtons: ControlButton[];
  press: (source: string, control: DriveControl) => void;
  release: (source: string) => void;
}) {
  useEffect(() => {
    if (!enabled) return;
    const sync = () => {
      const directions = readGamepad();
      for (const direction of ['w', 'a', 's', 'd'] as const) {
        const control = directions.has(direction) ? findDriveControl(controlButtons, direction) : null;
        if (control) press(`pad:${direction}`, control);
        else release(`pad:${direction}`);
      }
    };
    const interval = window.setInterval(sync, GAMEPAD_POLL_MS);
    return () => {
      window.clearInterval(interval);
      for (const direction of ['w', 'a', 's', 'd']) release(`pad:${direction}`);
    };
  }, [controlButtons, enabled, press, release]);
}
