'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { ArrowUp, Expand, HandFist, Magnet, Maximize, MessageCircle, Snowflake, Users, Volume2, VolumeX, type LucideIcon } from 'lucide-react';
import { ARENA, ARENA_PHRASES, ArenaItem, ArenaMode, ArenaPhase, arenaTeamOf, type ArenaItemValue, type ArenaModeValue } from '@botparty/shared/arena';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { loginPath } from '@/lib/next-path';
import { useAuth } from '@/lib/store';
import { ArenaEngine, EMPTY_HUD, formatClock, type ArenaEvent, type ArenaHud, type ArenaNotice } from './engine';
import { InviteButton } from './invite-button';
import { ITEM_COLORS } from './items';
import { TEAM_COLORS, TEAM_NAMES } from './models';
import { countPeople } from './people';
import { PlayerList } from './player-list';
import { MODE_COLORS } from './stage';

const MUTED_KEY = 'botparty.arena.muted';
const panel = 'rounded-lg bg-[#15131d]/85 text-white';
const outlined = '[text-shadow:0_4px_24px_rgb(0_0_0/0.65)]';
const BOOST_COLOR = '#48ff8e';
const NAME_COLORS = ['#b79bff', '#ffb867'] as const;

const ITEMS: Partial<Record<ArenaItemValue, { name: string; Icon: LucideIcon }>> = {
  [ArenaItem.Magnet]: { name: 'Magnet', Icon: Magnet },
  [ArenaItem.Glove]: { name: 'Glove', Icon: HandFist },
  [ArenaItem.Ice]: { name: 'Ice', Icon: Snowflake },
  [ArenaItem.Giant]: { name: 'Giant', Icon: Expand },
};
const MODES: Partial<Record<ArenaModeValue, string>> = {
  [ArenaMode.LowGravity]: 'Low gravity',
  [ArenaMode.TwoBalls]: 'Two balls',
  [ArenaMode.BigBall]: 'Big ball',
};

type FeedEntry = ArenaEvent & { id: number };
type Open = 'players' | 'chat' | null;
type Goal = Extract<ArenaNotice, { t: 'goal' }>;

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

interface HoldButtonProps {
  label: string;
  onHold: (held: boolean) => void;
  className: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

function HoldButton({ label, onHold, className, style, children }: HoldButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      style={style}
      className={`touch-none select-none rounded-full text-[15px] font-bold text-white active:brightness-125 ${className}`}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        onHold(true);
      }}
      onPointerUp={() => onHold(false)}
      onPointerCancel={() => onHold(false)}
      onContextMenu={(event) => event.preventDefault()}
    >
      {children ?? label}
    </button>
  );
}

function BoostRing({ fuel, className }: { fuel: number; className: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden className={`-rotate-90 ${className}`}>
      <circle cx="50" cy="50" r="45" fill="none" stroke="#15131d" strokeOpacity="0.75" strokeWidth="9" />
      <circle
        cx="50"
        cy="50"
        r="45"
        fill="none"
        stroke={fuel < 20 ? '#ff6b5e' : BOOST_COLOR}
        strokeWidth="9"
        pathLength={100}
        strokeDasharray={`${fuel} 100`}
      />
    </svg>
  );
}

function ItemIcon({ item, className }: { item: ArenaItemValue; className: string }) {
  const Icon = ITEMS[item]?.Icon;
  return Icon ? <Icon aria-hidden className={className} strokeWidth={2.4} /> : null;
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
  const [goal, setGoal] = useState<Goal | null>(null);
  const [feed, setFeed] = useState<FeedEntry[]>([]);
  const [failed, setFailed] = useState(false);
  const [muted, setMuted] = useState(readMuted);
  const [showKeys, setShowKeys] = useState(true);
  const [open, setOpen] = useState<Open>(null);
  const initialMuted = useRef(muted);
  const { hasHydrated, userId } = useAuth();
  const pathname = usePathname();

  useEffect(() => {
    // First it must be known who is here, for the name in the game.
    if (!hasHydrated || !canvas.current || !arrow.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let feedId = 0;
    const feedTimers = new Set<ReturnType<typeof setTimeout>>();
    try {
      engine.current = new ArenaEngine({
        canvas: canvas.current,
        arrow: arrow.current,
        muted: initialMuted.current,
        match: new URLSearchParams(window.location.search).get('match'),
        getTicket: async () => (useAuth.getState().userId ? (await api.arena.ticket()).ticket : null),
        onHud: setHud,
        onNotice: (next) => {
          setNotice(next);
          if (next.t === 'goal') setGoal(next);
          clearTimeout(timer);
          timer = setTimeout(() => setNotice(null), next.t === 'goal' ? 3000 : 6000);
        },
        onEvent: (event) => {
          const id = (feedId += 1);
          setFeed((before) => [...before.slice(-3), { ...event, id }]);
          const feedTimer = setTimeout(() => {
            feedTimers.delete(feedTimer);
            setFeed((before) => before.filter((entry) => entry.id !== id));
          }, 4500);
          feedTimers.add(feedTimer);
        },
      });
    } catch (error) {
      console.error('The 3D view could not start', error);
      setFailed(true);
    }
    return () => {
      clearTimeout(timer);
      feedTimers.forEach(clearTimeout);
      engine.current?.dispose();
      engine.current = null;
    };
  }, [hasHydrated]);

  const playing = hud.seat !== null;
  const nameIsOld = hud.online && hud.you !== '' && hud.member !== (userId !== null);
  const triedFor = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    // Signed in or out meanwhile. Only once: without the API the name stays a guest's.
    if (!nameIsOld || playing || triedFor.current === userId) return;
    triedFor.current = userId;
    engine.current?.accountChanged();
  }, [nameIsOld, playing, userId]);
  useEffect(() => {
    if (!playing) return;
    setOpen(null);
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
  const held = ITEMS[hud.item];
  const itemAction = hud.holding ? 'Shoot' : held?.name;
  const itemColor = held ? ITEM_COLORS[hud.item as keyof typeof ITEM_COLORS] : undefined;
  const mode = MODES[hud.mode];
  // Who plays against whom is shown once, before the first kick-off.
  const kickOff = playing && open === null && !hud.overtime && hud.score[0] + hud.score[1] === 0 && hud.matchSeconds >= ARENA.matchSeconds;
  const nameOf = (seat: number) => (seat === hud.seat ? 'You' : (hud.players.find((player) => player.seat === seat)?.name ?? ''));
  const nameTag = (seat: number) => (
    <span className="max-w-28 truncate font-bold" style={{ color: NAME_COLORS[arenaTeamOf(seat)] }}>
      {nameOf(seat)}
    </span>
  );
  const iconButton = `${panel} inline-flex h-11 w-11 items-center justify-center hover:bg-[#2b2838]`;

  return (
    <div ref={frame} className="relative h-[calc(100dvh-57px)] touch-manipulation select-none min-h-[20rem] overflow-hidden bg-[#1b1926] text-white lg:h-[calc(100dvh-61px)]">
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-label="Robot football arena" role="img" />
      <div ref={arrow} aria-hidden className="pointer-events-none absolute opacity-0">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#15131d]">
          <ArrowUp className="h-6 w-6" strokeWidth={3} />
        </span>
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-3 flex flex-col items-center">
        <div className="flex items-start font-extrabold tabular-nums">
          {([0, 1] as const).map((side) => (
            <span
              key={side}
              className={`flex h-14 w-20 items-center justify-center text-4xl max-sm:w-14 max-sm:text-3xl ${side === 0 ? 'order-1 rounded-l-xl [clip-path:polygon(0_0,100%_0,86%_100%,0_100%)]' : 'order-3 rounded-r-xl text-[#1b1209] [clip-path:polygon(0_0,100%_0,100%_100%,14%_100%)]'}`}
              style={{ background: TEAM_COLORS[side] }}
            >
              <span className="sr-only">{TEAM_NAMES[side]} </span>
              {hud.score[side]}
            </span>
          ))}
          <span className="order-2 -mx-1 flex h-14 min-w-24 items-center justify-center text-[1.7rem] [text-shadow:0_2px_10px_rgb(0_0_0/0.9)] max-sm:min-w-20 max-sm:text-2xl">
            {hud.phase === ArenaPhase.Ended ? 'End' : formatClock(hud.matchSeconds)}
          </span>
        </div>
        {hud.overtime && hud.phase !== ArenaPhase.Ended ? (
          <span className={`${panel} mt-1.5 px-2.5 py-1 text-sm font-semibold`}>Next goal wins</span>
        ) : mode && hud.phase === ArenaPhase.Play ? (
          <span className={`${panel} mt-1.5 px-2.5 py-1 text-sm font-semibold`}>{mode}</span>
        ) : null}
      </div>

      <ul className="pointer-events-none absolute right-3 top-[4.25rem] flex flex-col items-end gap-1.5 text-sm max-sm:top-[8.25rem] [@media(max-height:30rem)]:pointer-coarse:right-52 max-sm:[&>li:nth-last-child(n+3)]:hidden">
        {hud.replay
          ? null
          : feed.map((entry) => (
              <li key={entry.id} className={`${panel} flex items-center gap-1.5 px-2.5 py-1`}>
                {entry.t === 'say' ? (
                  <>
                    {nameTag(entry.seat)} {ARENA_PHRASES[entry.phrase]}
                  </>
                ) : 'name' in entry ? (
                  <>
                    <span className="max-w-28 truncate font-bold" style={{ color: NAME_COLORS[arenaTeamOf(entry.seat)] }}>{entry.name}</span> {entry.t}
                  </>
                ) : entry.t === 'wreck' ? (
                  <>
                    {nameTag(entry.by)} wrecked {entry.seat === hud.seat ? <span className="font-bold">you</span> : nameTag(entry.seat)}
                  </>
                ) : (
                  <>
                    {nameTag(entry.seat)} used {ITEMS[entry.item]?.name}
                    <ItemIcon item={entry.item} className="h-4 w-4" />
                  </>
                )}
              </li>
            ))}
      </ul>

      <div className="absolute right-3 top-3 flex gap-2">
        <button type="button" className={iconButton} onClick={toggleMute} aria-label={muted ? 'Turn sound on' : 'Turn sound off'}>
          {muted ? <VolumeX aria-hidden className="h-5 w-5" /> : <Volume2 aria-hidden className="h-5 w-5" />}
        </button>
        <button type="button" className={`${iconButton} max-sm:hidden`} onClick={toggleFullscreen} aria-label="Full screen">
          <Maximize aria-hidden className="h-5 w-5" />
        </button>
      </div>

      {playing ? (
        <div className="absolute left-3 top-3 flex gap-2 max-[56rem]:top-20">
          <Button variant="secondary" className="h-11" onClick={() => engine.current?.leave()}>
            Leave
          </Button>
          <button type="button" className={`${panel} h-11 px-3 text-sm font-semibold hover:bg-[#2b2838]`} onClick={() => engine.current?.toggleCamera()}>
            {hud.followBall ? 'Camera: ball' : 'Camera: robot'}
          </button>
          <button
            type="button"
            className={iconButton}
            aria-label="Players"
            aria-expanded={open === 'players'}
            onClick={() => setOpen(open === 'players' ? null : 'players')}
          >
            <Users aria-hidden className="h-5 w-5" />
          </button>
          <button
            type="button"
            className={iconButton}
            aria-label="Say something"
            aria-expanded={open === 'chat'}
            onClick={() => setOpen(open === 'chat' ? null : 'chat')}
          >
            <MessageCircle aria-hidden className="h-5 w-5" />
          </button>
        </div>
      ) : null}

      {playing && open === 'players' ? (
        <div className={`${panel} absolute left-3 top-[4.25rem] z-10 w-80 max-w-[calc(100%-1.5rem)] px-4 py-3 max-[56rem]:top-[8.25rem] [@media(max-height:30rem)]:max-[56rem]:left-[21rem] [@media(max-height:30rem)]:max-[56rem]:top-20`}>
          <PlayerList players={hud.players} seat={hud.seat} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-white/75">{countPeople(hud.players, hud.watching)}</p>
            <InviteButton match={hud.match} />
          </div>
        </div>
      ) : playing && open === 'chat' ? (
        <div className={`${panel} absolute left-3 top-[4.25rem] z-10 grid w-72 max-w-[calc(100%-1.5rem)] grid-cols-2 gap-1.5 p-2 max-[56rem]:top-[8.25rem] [@media(max-height:30rem)]:max-[56rem]:left-[21rem] [@media(max-height:30rem)]:max-[56rem]:top-20`}>
          {ARENA_PHRASES.map((phrase, index) => (
            <button
              key={phrase}
              type="button"
              className="flex h-11 items-center gap-2 rounded-md bg-white/10 px-3 text-left text-[15px] font-semibold hover:bg-white/20"
              onClick={(event) => {
                engine.current?.say(index);
                setOpen(null);
                // Otherwise the space bar would press this button instead of jumping.
                event.currentTarget.blur();
              }}
            >
              <kbd className="font-sans text-sm font-normal text-white/65 pointer-coarse:hidden">{index + 1}</kbd>
              {phrase}
            </button>
          ))}
        </div>
      ) : null}

      <div aria-live="polite" className="pointer-events-none absolute inset-x-0 top-[22%] max-sm:top-[30%] flex flex-col items-center px-4 text-center">
        {!hud.online ? (
          <p className={`${panel} px-4 py-2.5 font-semibold`}>Connecting to the arena…</p>
        ) : hud.phase === ArenaPhase.Countdown ? (
          <div className={outlined}>
            {mode ? <p className="text-4xl font-extrabold sm:text-5xl" style={{ color: MODE_COLORS[hud.mode] }}>{mode}</p> : null}
            <p className="text-8xl font-extrabold tabular-nums">{Math.max(1, hud.seconds)}</p>
            {kickOff ? (
              <div className={`${panel} mx-auto mt-4 w-80 max-w-full px-4 py-3 [text-shadow:none] [@media(max-height:30rem)]:hidden`}>
                <PlayerList players={hud.players} seat={hud.seat} />
              </div>
            ) : null}
          </div>
        ) : hud.replay ? null : notice?.t === 'goal' ? (
          <div className={outlined}>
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
        ) : playing && hud.wrecked && hud.phase === ArenaPhase.Play ? (
          <p className={`text-3xl font-extrabold ${outlined}`}>Wrecked!</p>
        ) : null}
        {hud.online && hud.phase === ArenaPhase.Ended ? (
          <div className={`${panel} w-full max-w-sm px-5 py-4 text-left`}>
            <p className="text-2xl font-extrabold">{TEAM_NAMES[winner]} wins</p>
            <ul className="mt-2 divide-y divide-white/15 text-[15px]">
              {[...hud.players]
                .sort((a, b) => b.goals - a.goals || b.wrecks - a.wrecks)
                .map((player) => (
                  <li key={player.seat} className="flex items-center gap-2.5 py-1.5">
                    <span className="h-4 w-1.5 rounded-full" style={{ background: TEAM_COLORS[arenaTeamOf(player.seat)] }} />
                    <span className={player.seat === hud.seat ? 'font-bold' : ''}>
                      {player.seat === hud.seat ? 'You' : player.name}
                      {player.bot ? <span className="ml-2 text-sm text-white/65">Bot</span> : null}
                    </span>
                    <span className="ml-auto tabular-nums">{player.goals === 1 ? '1 goal' : `${player.goals} goals`}</span>
                    <span className="w-20 text-right tabular-nums text-white/75">{player.wrecks === 1 ? '1 wreck' : `${player.wrecks} wrecks`}</span>
                  </li>
                ))}
            </ul>
            <p className="mt-2 text-sm text-white/75">New match in {hud.seconds}s</p>
          </div>
        ) : null}
      </div>

      {hud.replay ? (
        <div className={`pointer-events-none absolute inset-x-0 px-5 sm:px-7 ${outlined} ${playing ? 'bottom-[14%]' : 'bottom-44 max-sm:bottom-80'}`}>
          <p className="text-4xl font-extrabold sm:text-5xl">Replay</p>
          {goal ? (
            <p className="mt-1 text-lg font-semibold">
              {goal.own
                ? `Own goal${goal.name ? ` by ${goal.name}` : ''}`
                : `${goal.seat === hud.seat && playing ? 'Your goal' : goal.name || TEAM_NAMES[goal.team]}, ${goal.speed} km/h`}
            </p>
          ) : null}
        </div>
      ) : null}

      {playing && team !== null ? (
        // Only made invisible, so a thumb that stays down keeps its button.
        <div className={hud.replay || hud.phase === ArenaPhase.Ended ? 'opacity-0' : ''}>
          <div className="pointer-events-none absolute bottom-6 right-6 flex items-end gap-4 pointer-coarse:hidden">
            <div className="flex flex-col items-center gap-1.5">
              <span className={`text-sm font-bold ${outlined}`}>{itemAction ?? 'No item'}</span>
              <span
                className={`relative flex h-20 w-20 items-center justify-center rounded-2xl ${held ? 'text-[#15131d]' : 'border-2 border-dashed border-white/40 bg-[#15131d]/50'}`}
                style={{ background: itemColor }}
              >
                <ItemIcon item={hud.item} className="h-11 w-11" />
                {held ? <kbd className="absolute -bottom-2 -right-2 rounded-md bg-white px-2 py-0.5 font-sans text-sm font-bold">E</kbd> : null}
              </span>
            </div>
            <div className="relative h-28 w-28">
              <BoostRing fuel={hud.fuel} className="h-full w-full" />
              <span className={`absolute inset-0 flex flex-col items-center justify-center leading-none ${outlined}`}>
                <span className="text-3xl font-extrabold tabular-nums">{hud.fuel}</span>
                <span className="mt-1 text-sm font-semibold">Boost</span>
              </span>
            </div>
          </div>
          {showKeys ? (
            <p className={`${panel} pointer-events-none absolute bottom-5 left-5 flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-2.5 text-sm pointer-coarse:hidden`}>
              <span>You play for {TEAM_NAMES[team]}</span>
              <span><Key>W A S D</Key> Drive</span>
              <span><Key>Space</Key> Jump</span>
              <span><Key>Shift</Key> Boost</span>
              <span><Key>E</Key> Use item</span>
              <span><Key>C</Key> Camera</span>
              <span><Key>1</Key> to <Key>{ARENA_PHRASES.length}</Key> Say something</span>
            </p>
          ) : null}
          <div className="safe-pb pointer-events-none absolute inset-x-0 bottom-4 hidden *:pointer-events-auto items-end justify-between px-5 pointer-coarse:flex">
            <Stick onMove={(x, y) => touch({ x, y })} />
            <div className="!pointer-events-none relative h-[13.75rem] w-44 *:pointer-events-auto">
              <HoldButton label="Boost" onHold={(boost) => touch({ boost })} className="absolute bottom-0 left-0 h-[5.5rem] w-[5.5rem] bg-[#1d8a4e]/90">
                <BoostRing fuel={hud.fuel} className="absolute inset-0 h-full w-full" />
                <span className="relative">Boost</span>
              </HoldButton>
              <HoldButton label="Jump" onHold={(jump) => touch({ jump })} className="absolute bottom-14 right-0 h-20 w-20 bg-[#6536d8]/90" />
              <HoldButton
                label={itemAction ? `Use ${itemAction}` : 'No item'}
                onHold={(use) => touch({ use })}
                className={`absolute right-1.5 top-0 flex h-[4.25rem] w-[4.25rem] flex-col items-center justify-center text-[13px] ${held ? '!text-[#15131d]' : 'border-2 border-dashed border-white/40 bg-[#15131d]/45'}`}
                style={{ background: itemColor }}
              >
                <ItemIcon item={hud.item} className="h-7 w-7" />
                {held ? itemAction : null}
              </HoldButton>
            </div>
          </div>
        </div>
      ) : (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#15131d]/90 to-transparent px-5 pb-6 pt-16 sm:px-7">
          <div className="mx-auto flex max-w-[86rem] flex-wrap items-end justify-between gap-4 [@media(max-height:30rem)]:sm:flex-nowrap">
            <div>
              <h1 className="text-3xl font-extrabold">Robot football</h1>
              <p className="mt-1 max-w-lg text-[15px] text-white/85 max-sm:hidden [@media(max-height:30rem)]:hidden">
                Three against three on a workbench, with boost, power-ups and wrecks. Take over a robot, bots play the rest.
              </p>
              {hud.you ? (
                <p className="mt-2 text-[15px]">
                  You play as <strong>{hud.you}</strong>.{' '}
                  {userId ? null : (
                    <Link href={loginPath(hud.match === null ? pathname : `${pathname}?match=${hud.match}`)} className="underline">
                      Sign in to use your name
                    </Link>
                  )}
                </p>
              ) : null}
            </div>
            <div className="w-full max-w-sm">
              {hud.players.length > 0 && hud.phase !== ArenaPhase.Ended ? (
                <div className="mb-3 max-[30rem]:text-sm">
                  <PlayerList players={hud.players} seat={null} />
                  <p className="mt-1.5 text-sm text-white/75">{countPeople(hud.players, hud.watching)}</p>
                </div>
              ) : null}
              <div className="flex gap-2">
                <Button className="h-12 flex-1 px-7 text-base" disabled={!hud.online} onClick={() => engine.current?.join()}>
                  Play
                </Button>
                <InviteButton match={hud.match} />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
