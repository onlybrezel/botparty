'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, Maximize, Volume2, VolumeX } from 'lucide-react';
import { ArenaPhase, arenaTeamOf } from '@botparty/shared/arena';
import { Button } from '@/components/ui/button';
import { ArenaEngine, EMPTY_HUD, formatClock, type ArenaHud, type ArenaNotice } from './engine';
import { TEAM_COLORS, TEAM_NAMES } from './models';

const MUTED_KEY = 'botparty.arena.muted';
const panel = 'rounded-lg bg-[#15131d]/85 text-white';

function readMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

function Stick({ onMove }: { onMove: (x: number, y: number) => void }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    let x = (event.clientX - box.left - box.width / 2) / (box.width / 2);
    let y = (event.clientY - box.top - box.height / 2) / (box.height / 2);
    const length = Math.max(1, Math.hypot(x, y));
    x /= length;
    y /= length;
    setKnob({ x, y });
    onMove(Math.abs(x) > 0.15 ? x : 0, Math.abs(y) > 0.2 ? -Math.sign(y) * Math.min(1, Math.abs(y) * 1.3) : 0);
  };
  const release = () => {
    setKnob({ x: 0, y: 0 });
    onMove(0, 0);
  };
  return (
    <div
      className="relative h-32 w-32 touch-none rounded-full border-2 border-white/35 bg-[#15131d]/45"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        move(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event);
      }}
      onPointerUp={release}
      onPointerCancel={release}
    >
      <span
        className="absolute left-1/2 top-1/2 h-14 w-14 rounded-full bg-white/80"
        style={{ transform: `translate(calc(-50% + ${knob.x * 36}px), calc(-50% + ${knob.y * 36}px))` }}
      />
    </div>
  );
}

function HoldButton({ label, onHold, className }: { label: string; onHold: (held: boolean) => void; className: string }) {
  return (
    <button
      type="button"
      className={`touch-none select-none rounded-full text-[15px] font-bold text-white active:brightness-125 ${className}`}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        onHold(true);
      }}
      onPointerUp={() => onHold(false)}
      onPointerCancel={() => onHold(false)}
      onContextMenu={(event) => event.preventDefault()}
    >
      {label}
    </button>
  );
}

function Key({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-md bg-white/15 px-1.5 py-0.5 font-sans text-[13px] font-semibold">{children}</kbd>;
}

export default function ArenaGame() {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const arrow = useRef<HTMLDivElement>(null);
  const engine = useRef<ArenaEngine | null>(null);
  const [hud, setHud] = useState<ArenaHud>(EMPTY_HUD);
  const [notice, setNotice] = useState<ArenaNotice | null>(null);
  const [failed, setFailed] = useState(false);
  const [muted, setMuted] = useState(readMuted);
  const [showKeys, setShowKeys] = useState(true);
  const initialMuted = useRef(muted);

  useEffect(() => {
    if (!canvas.current || !arrow.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      engine.current = new ArenaEngine({
        canvas: canvas.current,
        arrow: arrow.current,
        muted: initialMuted.current,
        onHud: setHud,
        onNotice: (next) => {
          setNotice(next);
          clearTimeout(timer);
          timer = setTimeout(() => setNotice(null), next.t === 'goal' ? 3000 : 6000);
        },
      });
    } catch (error) {
      console.error('The 3D view could not start', error);
      setFailed(true);
    }
    return () => {
      clearTimeout(timer);
      engine.current?.dispose();
      engine.current = null;
    };
  }, []);

  const playing = hud.seat !== null;
  useEffect(() => {
    if (!playing) return;
    setShowKeys(true);
    const timer = setTimeout(() => setShowKeys(false), 12_000);
    // The page must not move under the thumbs.
    const previousOverflow = document.body.style.overflow;
    window.scrollTo(0, 0);
    document.body.style.overflow = 'hidden';
    return () => {
      clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
    };
  }, [playing]);

  const toggleMute = useCallback(() => {
    setMuted((before) => {
      const next = !before;
      engine.current?.sound.mute(next);
      try {
        window.localStorage.setItem(MUTED_KEY, next ? '1' : '0');
      } catch {
        // The choice then only lasts until the page is left.
      }
      return next;
    });
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frame.current?.requestFullscreen().catch(() => undefined);
  };

  const touch = (change: Partial<ArenaEngine['controls']['touch']>) => {
    if (engine.current) Object.assign(engine.current.controls.touch, change);
  };

  if (failed) {
    return (
      <div role="alert" className="px-4 py-16 text-center">
        <p className="font-semibold">This browser cannot show the 3D arena.</p>
        <p className="mt-1 text-[var(--muted-foreground)]">Turn on hardware acceleration or try another browser.</p>
      </div>
    );
  }

  const team = hud.seat === null ? null : arenaTeamOf(hud.seat);
  const winner = hud.score[0] > hud.score[1] ? 0 : 1;
  const iconButton = `${panel} inline-flex h-11 w-11 items-center justify-center hover:bg-[#2b2838]`;

  return (
    <div ref={frame} className="relative h-[calc(100dvh-57px)] touch-manipulation select-none min-h-[20rem] overflow-hidden bg-[#1b1926] text-white lg:h-[calc(100dvh-61px)]">
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-label="Robot football arena" role="img" />
      <div ref={arrow} aria-hidden className="pointer-events-none absolute opacity-0">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#15131d]">
          <ArrowUp className="h-6 w-6" strokeWidth={3} />
        </span>
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
        <div className="flex items-stretch overflow-hidden rounded-lg text-center font-bold tabular-nums">
          <span className="min-w-14 px-3 py-1.5 text-3xl" style={{ background: TEAM_COLORS[0] }}>
            <span className="sr-only">{TEAM_NAMES[0]} </span>
            {hud.score[0]}
          </span>
          <span className="flex min-w-24 flex-col justify-center bg-[#15131d]/90 px-3 text-xl leading-tight">
            {hud.phase === ArenaPhase.Ended ? 'End' : formatClock(hud.matchSeconds)}
            {hud.overtime ? <span className="text-xs font-semibold text-white/80">Next goal wins</span> : null}
          </span>
          <span className="min-w-14 px-3 py-1.5 text-3xl text-[#1b1209]" style={{ background: TEAM_COLORS[1] }}>
            <span className="sr-only">{TEAM_NAMES[1]} </span>
            {hud.score[1]}
          </span>
        </div>
      </div>

      <div className="absolute right-3 top-3 flex gap-2">
        <button type="button" className={iconButton} onClick={toggleMute} aria-label={muted ? 'Turn sound on' : 'Turn sound off'}>
          {muted ? <VolumeX aria-hidden className="h-5 w-5" /> : <Volume2 aria-hidden className="h-5 w-5" />}
        </button>
        <button type="button" className={`${iconButton} max-sm:hidden`} onClick={toggleFullscreen} aria-label="Full screen">
          <Maximize aria-hidden className="h-5 w-5" />
        </button>
      </div>

      {playing ? (
        <div className="absolute left-3 top-3 flex gap-2 max-sm:top-20">
          <Button variant="secondary" className="h-11" onClick={() => engine.current?.leave()}>
            Leave
          </Button>
          <button type="button" className={`${panel} h-11 px-3 text-sm font-semibold hover:bg-[#2b2838]`} onClick={() => engine.current?.toggleCamera()}>
            {hud.followBall ? 'Camera: ball' : 'Camera: robot'}
          </button>
        </div>
      ) : null}

      <div aria-live="polite" className="pointer-events-none absolute inset-x-0 top-[22%] flex flex-col items-center px-4 text-center">
        {!hud.online ? (
          <p className={`${panel} px-4 py-2.5 font-semibold`}>Connecting to the arena…</p>
        ) : hud.phase === ArenaPhase.Countdown ? (
          <p className="text-8xl font-extrabold tabular-nums [text-shadow:0_4px_24px_rgb(0_0_0/0.6)]">{Math.max(1, hud.seconds)}</p>
        ) : notice?.t === 'goal' ? (
          <div className="[text-shadow:0_4px_24px_rgb(0_0_0/0.65)]">
            <p className="text-7xl font-extrabold sm:text-8xl">Goal!</p>
            <p className="mt-1 text-xl font-semibold">
              {notice.own
                ? `Own goal${notice.name ? ` by ${notice.name}` : ''}. ${TEAM_NAMES[notice.team]} scores.`
                : `${notice.seat === hud.seat && playing ? 'You' : notice.name} for ${TEAM_NAMES[notice.team]}, ${notice.speed} km/h`}
            </p>
          </div>
        ) : notice?.t === 'full' ? (
          <p className={`${panel} px-4 py-2.5 font-semibold`}>All robots are taken. Try again in a moment.</p>
        ) : notice?.t === 'idle' ? (
          <p className={`${panel} px-4 py-2.5 font-semibold`}>You did not drive for a while, so a bot took over.</p>
        ) : null}
        {hud.online && hud.phase === ArenaPhase.Ended ? (
          <div className={`${panel} w-full max-w-sm px-5 py-4 text-left`}>
            <p className="text-2xl font-extrabold">{TEAM_NAMES[winner]} wins</p>
            <ul className="mt-2 divide-y divide-white/15 text-[15px]">
              {[...hud.players]
                .sort((a, b) => b.goals - a.goals)
                .map((player) => (
                  <li key={player.seat} className="flex items-center gap-2.5 py-1.5">
                    <span className="h-4 w-1.5 rounded-full" style={{ background: TEAM_COLORS[arenaTeamOf(player.seat)] }} />
                    <span className={player.seat === hud.seat ? 'font-bold' : ''}>
                      {player.seat === hud.seat ? 'You' : player.name}
                    </span>
                    <span className="ml-auto tabular-nums">{player.goals === 1 ? '1 goal' : `${player.goals} goals`}</span>
                  </li>
                ))}
            </ul>
            <p className="mt-2 text-sm text-white/75">New match in {hud.seconds}s</p>
          </div>
        ) : null}
      </div>

      {playing && team !== null ? (
        <>
          <div className="pointer-events-none absolute bottom-5 right-5 w-52 max-sm:bottom-auto max-sm:right-3 max-sm:top-20 max-sm:w-32 pointer-coarse:bottom-auto pointer-coarse:top-20">
            <div className="flex justify-between text-sm font-bold [text-shadow:0_1px_4px_rgb(0_0_0/0.8)]">
              <span>Boost</span>
              <span className="tabular-nums">{hud.fuel}</span>
            </div>
            <div className="mt-1 h-3 overflow-hidden rounded-full bg-[#15131d]/80">
              <div className="h-full rounded-full bg-[#48ff8e]" style={{ width: `${hud.fuel}%` }} />
            </div>
          </div>
          {showKeys ? (
            <p className={`${panel} pointer-events-none absolute bottom-5 left-5 flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-2.5 text-sm pointer-coarse:hidden`}>
              <span>You play for {TEAM_NAMES[team]}</span>
              <span><Key>W A S D</Key> Drive</span>
              <span><Key>Space</Key> Jump</span>
              <span><Key>Shift</Key> Boost</span>
              <span><Key>C</Key> Camera</span>
            </p>
          ) : null}
          <div className="safe-pb absolute inset-x-0 bottom-4 hidden items-end justify-between px-5 pointer-coarse:flex">
            <Stick onMove={(x, y) => touch({ x, y })} />
            <div className="flex items-end gap-3">
              <HoldButton label="Boost" onHold={(boost) => touch({ boost })} className="h-20 w-20 bg-[#1d8a4e]/90" />
              <HoldButton label="Jump" onHold={(jump) => touch({ jump })} className="mb-10 h-20 w-20 bg-[#6536d8]/90" />
            </div>
          </div>
        </>
      ) : (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#15131d]/90 to-transparent px-5 pb-6 pt-16 sm:px-7">
          <div className="mx-auto flex max-w-[86rem] flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-3xl font-extrabold">Robot football</h1>
              <p className="mt-1 max-w-lg text-[15px] text-white/85">
                Three against three on a workbench. Take over a robot, bots play the rest.
              </p>
            </div>
            <Button className="h-12 px-7 text-base" disabled={!hud.online} onClick={() => engine.current?.join()}>
              Play
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
