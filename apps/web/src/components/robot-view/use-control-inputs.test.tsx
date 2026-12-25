import { act, fireEvent, renderHook } from '@testing-library/react';
import { useControlKeyboard, useGamepadControl, useHeldControls } from './use-control-inputs';
import type { ControlButton } from './types';

const forward: ControlButton = {
  id: 'button-forward',
  label: 'Forward',
  command: 'forward',
  hotKey: 'w',
  icon: null,
  cooldownMs: 100,
  costCredits: 0,
  access: 'QUEUE_TURN',
  position: 0,
  color: null,
};
// The owner changed the key; the arrow still has to find it by its command.
const left: ControlButton = { ...forward, id: 'button-left', command: 'left', hotKey: 'q' };
const horn: ControlButton = { ...forward, id: 'button-horn', command: 'horn', hotKey: 'h' };
const armUp: ControlButton = { ...forward, id: 'button-arm', command: 'arm_up', hotKey: 'u' };
const paidArm: ControlButton = { ...armUp, id: 'button-paid', hotKey: 'p', costCredits: 5 };
const BUTTONS = [forward, left, horn, armUp, paidArm];
const NO_BUTTONS: ControlButton[] = [];

function setup(initial: { enabled?: boolean; canUseEscape?: boolean; buttons?: ControlButton[] } = {}) {
  const sendCommand = vi.fn();
  const sendStop = vi.fn();
  const onEmergencyStop = vi.fn();
  const hook = renderHook(
    ({ enabled = true, canUseEscape = true, buttons = BUTTONS }) => {
      const held = useHeldControls({ enabled, sendCommand, sendStop });
      const { press, release } = held;
      useControlKeyboard({
        enabled,
        canHold: enabled,
        canUseEscape,
        controlButtons: buttons,
        press,
        release,
        sendCommand,
        onEmergencyStop,
      });
      useGamepadControl({ enabled, controlButtons: buttons, press, release });
      return held;
    },
    { initialProps: initial },
  );
  return { ...hook, sendCommand, sendStop, onEmergencyStop };
}

function gamepad(axes: number[], pressed: number[] = []) {
  return {
    axes,
    connected: true,
    buttons: Array.from({ length: 16 }, (_, index) => ({ pressed: pressed.includes(index) })),
  } as unknown as Gamepad;
}

let pads: Array<Gamepad | null> = [];

describe('robot control inputs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pads = [];
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('repeats a held key every 400 ms and stops on release', () => {
    const { result, sendCommand, sendStop } = setup();
    fireEvent.keyDown(window, { key: 'w' });
    fireEvent.keyDown(window, { key: 'w', repeat: true });
    expect(sendCommand).toHaveBeenCalledTimes(1);
    expect(sendCommand).toHaveBeenCalledWith('forward', { button: forward });
    expect(result.current.heldCommands).toEqual(new Set(['forward']));

    act(() => vi.advanceTimersByTime(800));
    expect(sendCommand).toHaveBeenCalledTimes(3);
    expect(sendCommand).toHaveBeenLastCalledWith('forward', { button: forward, repeat: true });

    fireEvent.keyUp(window, { key: 'w' });
    expect(sendStop).toHaveBeenCalledTimes(1);
    expect(result.current.heldCommands.size).toBe(0);
    act(() => vi.advanceTimersByTime(800));
    expect(sendCommand).toHaveBeenCalledTimes(3);
  });

  it('finds arrow keys by command and sends other buttons once', () => {
    const { sendCommand, sendStop } = setup();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(sendCommand).toHaveBeenLastCalledWith('left', { button: left });
    fireEvent.keyUp(window, { key: 'ArrowLeft' });
    expect(sendStop).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'h' });
    fireEvent.keyUp(window, { key: 'h' });
    expect(sendCommand).toHaveBeenLastCalledWith('horn', { button: horn });
    expect(sendCommand).toHaveBeenCalledTimes(2);
    expect(sendStop).toHaveBeenCalledTimes(1);
  });

  it('holds own movement buttons, but presses paid ones once', () => {
    const { sendCommand, sendStop } = setup();
    fireEvent.keyDown(window, { key: 'u' });
    act(() => vi.advanceTimersByTime(800));
    expect(sendCommand).toHaveBeenCalledTimes(3);
    fireEvent.keyUp(window, { key: 'u' });
    expect(sendStop).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'p' });
    act(() => vi.advanceTimersByTime(800));
    fireEvent.keyUp(window, { key: 'p' });
    expect(sendCommand).toHaveBeenCalledTimes(4);
    expect(sendStop).toHaveBeenCalledTimes(1);
  });

  it('stops only when the last held control is released', () => {
    const { result, sendStop } = setup({ buttons: NO_BUTTONS });
    fireEvent.keyDown(window, { key: 'w' });
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    fireEvent.keyUp(window, { key: 'w' });
    expect(sendStop).not.toHaveBeenCalled();
    expect(result.current.heldCommands).toEqual(new Set(['forward']));
    fireEvent.keyUp(window, { key: 'ArrowUp' });
    expect(sendStop).toHaveBeenCalledTimes(1);
  });

  it('processes the release even when the focus moved into the chat', () => {
    const { sendStop } = setup();
    const input = document.body.appendChild(document.createElement('input'));
    fireEvent.keyDown(window, { key: 'w' });
    fireEvent.keyUp(input, { key: 'w' });
    expect(sendStop).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the window loses the focus', () => fireEvent.blur(window)],
    [
      'the tab is hidden',
      () => {
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        fireEvent(document, new Event('visibilitychange'));
      },
    ],
    [
      'the chat gets the focus',
      () => fireEvent.focusIn(document.body.appendChild(document.createElement('input'))),
    ],
  ])('stops when %s', (_name, leave) => {
    const { result, sendStop } = setup();
    fireEvent.keyDown(window, { key: 'w' });
    leave();
    expect(sendStop).toHaveBeenCalledTimes(1);
    expect(result.current.heldCommands.size).toBe(0);
  });

  it('forgets held controls when the turn is over', () => {
    const { result, rerender, sendCommand } = setup();
    fireEvent.keyDown(window, { key: 'w' });
    rerender({ enabled: false });
    expect(result.current.heldCommands.size).toBe(0);
    act(() => vi.advanceTimersByTime(800));
    fireEvent.keyDown(window, { key: 'w' });
    expect(sendCommand).toHaveBeenCalledTimes(1);
  });

  it('ignores typing, shortcuts and keys used by a slider', () => {
    const { sendCommand } = setup();
    const input = document.body.appendChild(document.createElement('input'));
    const slider = document.body.appendChild(document.createElement('input'));
    slider.type = 'range';
    fireEvent.keyDown(input, { key: 'w' });
    fireEvent.keyDown(window, { key: 'w', ctrlKey: true });
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(sendCommand).not.toHaveBeenCalled();
    fireEvent.keyDown(slider, { key: 'w' });
    expect(sendCommand).toHaveBeenCalledTimes(1);
  });

  it('uses Esc as emergency stop only for the driver and only when nothing is open', () => {
    const { rerender, onEmergencyStop } = setup();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onEmergencyStop).toHaveBeenCalledTimes(1);

    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    fireEvent.keyDown(window, { key: 'Escape' });
    dialog.remove();

    // A menu that just closed itself with this key press.
    const closeMenu = (event: Event) => event.preventDefault();
    document.addEventListener('keydown', closeMenu);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    document.removeEventListener('keydown', closeMenu);

    rerender({ canUseEscape: false });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onEmergencyStop).toHaveBeenCalledTimes(1);
  });

  it('keeps sending while the gamepad stick is held', () => {
    const { sendCommand, sendStop } = setup();
    pads = [null, gamepad([0, -0.9])];
    act(() => vi.advanceTimersByTime(100));
    expect(sendCommand).toHaveBeenCalledWith('forward', { button: forward });
    act(() => vi.advanceTimersByTime(1200));
    expect(sendCommand).toHaveBeenCalledTimes(4);
    pads = [gamepad([0, 0])];
    act(() => vi.advanceTimersByTime(100));
    expect(sendStop).toHaveBeenCalledTimes(1);
  });

  it('reads the d-pad and lets go when the window is not in front', () => {
    const { result, sendStop } = setup({ buttons: NO_BUTTONS });
    pads = [gamepad([], [13, 14])];
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.heldCommands).toEqual(new Set(['backward', 'left']));
    pads = [gamepad([0.9, 0.9])];
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.heldCommands).toEqual(new Set(['backward', 'right']));
    vi.mocked(document.hasFocus).mockReturnValue(false);
    act(() => vi.advanceTimersByTime(100));
    expect(sendStop).toHaveBeenCalledTimes(1);
    expect(result.current.heldCommands.size).toBe(0);
  });
});
