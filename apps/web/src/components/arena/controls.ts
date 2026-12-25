import type { ArenaInput } from '@botparty/shared/arena';

const KEYS: Record<string, 'up' | 'down' | 'left' | 'right' | 'jump' | 'boost' | 'use'> = {
  KeyW: 'up',
  ArrowUp: 'up',
  KeyS: 'down',
  ArrowDown: 'down',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Space: 'jump',
  ShiftLeft: 'boost',
  ShiftRight: 'boost',
  KeyE: 'use',
  KeyF: 'use',
};

const NO_TOUCH = { x: 0, y: 0, jump: false, boost: false, use: false };

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** Keyboard, gamepad and touch in one place. */
export class ArenaControls {
  readonly touch = { ...NO_TOUCH };
  enabled = false;
  onCamera: () => void = () => undefined;
  onSay: (phrase: number) => void = () => undefined;
  /** The page is no longer visible, so no further frame reads the input. */
  onHidden: () => void = () => undefined;
  private readonly held = new Set<string>();
  private cameraHeld = false;

  constructor() {
    window.addEventListener('keydown', this.down);
    window.addEventListener('keyup', this.up);
    window.addEventListener('blur', this.release);
    document.addEventListener('visibilitychange', this.visibility);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.down);
    window.removeEventListener('keyup', this.up);
    window.removeEventListener('blur', this.release);
    document.removeEventListener('visibilitychange', this.visibility);
  }

  read(): ArenaInput {
    const held = (name: string) => [...this.held].some((code) => KEYS[code] === name);
    const pad = navigator.getGamepads?.().find((entry) => entry !== null) ?? null;
    const stick = (index: number) => {
      const value = pad?.axes[index] ?? 0;
      return Math.abs(value) > 0.15 ? value : 0;
    };
    const button = (index: number) => pad?.buttons[index]?.value ?? 0;
    const camera = button(3) > 0.5;
    if (camera && !this.cameraHeld) this.onCamera();
    this.cameraHeld = camera;
    const limit = (value: number) => Math.max(-1, Math.min(1, value));
    return {
      throttle: limit(Number(held('up')) - Number(held('down')) + button(7) - button(6) + this.touch.y),
      steer: limit(Number(held('right')) - Number(held('left')) + stick(0) + this.touch.x),
      jump: held('jump') || button(0) > 0.5 || this.touch.jump,
      boost: held('boost') || button(1) > 0.5 || this.touch.boost,
      use: held('use') || button(2) > 0.5 || this.touch.use,
    };
  }

  private readonly down = (event: KeyboardEvent) => {
    if (!this.enabled || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
    if (event.code === 'KeyC' && !event.repeat) this.onCamera();
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1];
    if (digit && !event.repeat) this.onSay(Number(digit) - 1);
    if (!KEYS[event.code]) return;
    event.preventDefault();
    this.held.add(event.code);
  };

  private readonly up = (event: KeyboardEvent) => {
    this.held.delete(event.code);
  };

  private readonly release = () => {
    this.held.clear();
    Object.assign(this.touch, NO_TOUCH);
  };

  private readonly visibility = () => {
    if (!document.hidden) return;
    this.release();
    this.onHidden();
  };
}
