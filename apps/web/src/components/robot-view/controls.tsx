'use client';

import { useEffect, useRef, useCallback, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { isMovement, type SliderWidgetConfig, type XYWidgetConfig } from './types';
import { REPEAT_MS } from './use-control-inputs';

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * The robot stops a second after the last movement command, so a slider or pad that moves it repeats its
 * value while it is held. `letGo` runs when the page loses the focus, because the release is never seen then.
 */
function useHold(command: string, value: unknown, repeat: () => void, letGo: () => void) {
  const [held, setHeld] = useState(false);
  const latest = useRef({ repeat, letGo });
  useEffect(() => {
    latest.current = { repeat, letGo };
  });

  useEffect(() => {
    if (!held || !isMovement(command)) return;
    const timer = window.setInterval(() => latest.current.repeat(), REPEAT_MS);
    return () => window.clearInterval(timer);
  }, [command, held, value]);

  useEffect(() => {
    if (!held) return;
    const release = () => {
      setHeld(false);
      latest.current.letGo();
    };
    const onVisibility = () => {
      if (document.hidden) release();
    };
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [held]);

  return setHeld;
}

export function SliderControl({
  label,
  command,
  config,
  color,
  onSendValue,
}: {
  label: string;
  command: string;
  config: SliderWidgetConfig;
  color: string | null;
  onSendValue: (value: number) => void;
}) {
  const [value, setValue] = useState<number>(config.start);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setValue(config.start);
  }, [config.start, config.min, config.max, command]);

  useEffect(() => {
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    if (config.resetAfterMs === null || value === config.start) return;

    resetTimerRef.current = setTimeout(() => {
      setValue(config.start);
      onSendValue(config.start);
      resetTimerRef.current = null;
    }, config.resetAfterMs);

    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };
  }, [config.resetAfterMs, config.start, onSendValue, value]);

  const emit = useCallback((nextValue: number) => { onSendValue(nextValue); }, [onSendValue]);
  const letGo = () => {
    setHeld(false);
    if (config.returnMode !== 'center') return;
    setValue(config.start);
    emit(config.start);
  };
  const setHeld = useHold(command, value, () => emit(value), letGo);

  return (
    <div
      className="w-44 border-l-2 border-transparent text-sm"
      style={color ? { borderColor: color, paddingLeft: 8 } : undefined}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="font-semibold">{label}</p>
        <span className="text-[var(--muted-foreground)]">{value.toFixed(0)}</span>
      </div>
      <input
        type="range"
        aria-label={`${label} slider`}
        min={config.min}
        max={config.max}
        step={config.step}
        value={value}
        onChange={(event) => {
          const next = Number(event.target.value);
          setValue(next);
          emit(next);
        }}
        onPointerDown={() => setHeld(true)}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        className={`accent-[var(--primary)] ${config.direction === 'vertical' ? 'h-28 w-6 [direction:rtl] [writing-mode:vertical-lr]' : 'w-full'}`}
      />
    </div>
  );
}

export function XYPadControl({
  label,
  command,
  config,
  color,
  onSendValue,
}: {
  label: string;
  command: string;
  config: XYWidgetConfig;
  color: string | null;
  onSendValue: (value: { x: number; y: number }) => void;
}) {
  const padRef = useRef<HTMLDivElement>(null);
  const [point, setPoint] = useState<{ x: number; y: number }>({ x: config.xStart, y: config.yStart });
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setPoint({ x: config.xStart, y: config.yStart });
  }, [config.xStart, config.yStart, config.xMin, config.xMax, config.yMin, config.yMax, command]);

  useEffect(() => {
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    const isAtStart = point.x === config.xStart && point.y === config.yStart;
    if (config.resetAfterMs === null || isAtStart) return;

    resetTimerRef.current = setTimeout(() => {
      const nextPoint = { x: config.xStart, y: config.yStart };
      setPoint(nextPoint);
      onSendValue(nextPoint);
      resetTimerRef.current = null;
    }, config.resetAfterMs);

    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };
  }, [config.resetAfterMs, config.xStart, config.yStart, onSendValue, point.x, point.y]);

  const toPercent = (value: number, min: number, max: number) => ((value - min) / (max - min)) * 100;

  const sendPoint = useCallback((nextPoint: { x: number; y: number }) => { onSendValue(nextPoint); }, [onSendValue]);

  const updateFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const rect = padRef.current?.getBoundingClientRect();
      if (!rect) return;

      const nx = clamp((clientX - rect.left) / rect.width, 0, 1);
      const ny = clamp((clientY - rect.top) / rect.height, 0, 1);
      const x = config.xMin + nx * (config.xMax - config.xMin);
      const y = config.yMax - ny * (config.yMax - config.yMin);
      const nextPoint = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
      setPoint(nextPoint);
      sendPoint(nextPoint);
    },
    [config.xMax, config.xMin, config.yMax, config.yMin, sendPoint],
  );

  const resetToStart = useCallback(() => {
    if (config.returnMode !== 'center') return;
    const nextPoint = { x: config.xStart, y: config.yStart };
    setPoint(nextPoint);
    sendPoint(nextPoint);
  }, [config.returnMode, config.xStart, config.yStart, sendPoint]);

  const letGo = () => {
    setHeld(false);
    resetToStart();
  };
  const setHeld = useHold(command, point, () => sendPoint(point), letGo);

  const cx = toPercent(point.x, config.xMin, config.xMax);
  const cy = 100 - toPercent(point.y, config.yMin, config.yMax);

  return (
    <div
      className="border-l-2 border-transparent text-sm"
      style={color ? { borderColor: color, paddingLeft: 8 } : undefined}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="font-semibold">{label}</p>
        <span className="text-[var(--muted-foreground)]">
          x {point.x.toFixed(0)}, y {point.y.toFixed(0)}
        </span>
      </div>
      <div
        ref={padRef}
        role="slider"
        aria-label={`${label} XY pad`}
        aria-valuetext={`x ${point.x.toFixed(0)}, y ${point.y.toFixed(0)}`}
        aria-valuemin={config.xMin}
        aria-valuemax={config.xMax}
        aria-valuenow={point.x}
        tabIndex={0}
        className="relative h-32 w-32 touch-none rounded-lg border border-[var(--control-border)] bg-[var(--card)]"
        onPointerDown={(event) => {
          (event.currentTarget as HTMLDivElement).setPointerCapture(event.pointerId);
          setHeld(true);
          updateFromPointer(event.clientX, event.clientY);
        }}
        onPointerMove={(event) => {
          if ((event.buttons & 1) === 0) return;
          updateFromPointer(event.clientX, event.clientY);
        }}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        onKeyDown={(event) => {
          const xStep = Math.max(1, (config.xMax - config.xMin) / 20);
          const yStep = Math.max(1, (config.yMax - config.yMin) / 20);
          let nextPoint: { x: number; y: number };
          if (event.key === 'ArrowLeft') nextPoint = { ...point, x: clamp(point.x - xStep, config.xMin, config.xMax) };
          else if (event.key === 'ArrowRight') nextPoint = { ...point, x: clamp(point.x + xStep, config.xMin, config.xMax) };
          else if (event.key === 'ArrowDown') nextPoint = { ...point, y: clamp(point.y - yStep, config.yMin, config.yMax) };
          else if (event.key === 'ArrowUp') nextPoint = { ...point, y: clamp(point.y + yStep, config.yMin, config.yMax) };
          else if (event.key === 'Home') nextPoint = { x: config.xStart, y: config.yStart };
          else return;
          event.preventDefault();
          setPoint(nextPoint);
          sendPoint(nextPoint);
        }}
      >
        <div className="absolute left-1/2 top-1/2 h-px w-full -translate-x-1/2 bg-[var(--border)]" />
        <div className="absolute left-1/2 top-1/2 h-full w-px -translate-y-1/2 bg-[var(--border)]" />
        <div
          className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--primary)]"
          style={{ left: `${cx}%`, top: `${cy}%` }}
        />
      </div>
    </div>
  );
}

/** For a button that works as long as it is held, with a finger, the mouse or Enter/Space. */
export function holdHandlers(onPress: () => void, onRelease: () => void) {
  return {
    onPointerDown: onPress,
    onPointerUp: onRelease,
    onPointerCancel: onRelease,
    onPointerLeave: onRelease,
    onBlur: onRelease,
    onContextMenu: (event: MouseEvent) => event.preventDefault(),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      if (!event.repeat) onPress();
    },
    onKeyUp: (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') onRelease();
    },
  };
}

/** An arrow that works as long as it is held, with a finger, the mouse or Enter/Space. */
export function ControlKey({
  label,
  children,
  isDown,
  onPress,
  onRelease,
}: {
  label: string;
  children: ReactNode;
  isDown: boolean;
  onPress: () => void;
  onRelease: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...holdHandlers(onPress, onRelease)}
      className={`flex h-16 w-16 touch-none select-none items-center justify-center rounded-[10px] border text-lg font-bold transition-colors ${
        isDown
          ? 'border-[var(--primary)] bg-[var(--primary)] text-white'
          : 'border-[var(--control-border)] bg-[var(--card)] text-[var(--foreground)] hover:bg-[var(--muted)]'
      }`}
    >
      {children}
    </button>
  );
}

export function formatCountdown(valueMs: number) {
  const totalSeconds = Math.max(0, Math.ceil(valueMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
