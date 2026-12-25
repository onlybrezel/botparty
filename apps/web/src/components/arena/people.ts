import type { ArenaPlayer } from '@botparty/shared/arena';

export interface Arrival {
  t: 'joined' | 'left';
  seat: number;
  name: string;
}

/** People who took over a robot or gave it back. Bots come and go without a word. */
export function whoChanged(before: readonly ArenaPlayer[], after: readonly ArenaPlayer[]): Arrival[] {
  return after.flatMap((now) => {
    const old = before.find((player) => player.seat === now.seat);
    if (!old || (old.bot === now.bot && old.name === now.name)) return [];
    return [
      ...(old.bot ? [] : [{ t: 'left' as const, seat: old.seat, name: old.name }]),
      ...(now.bot ? [] : [{ t: 'joined' as const, seat: now.seat, name: now.name }]),
    ];
  });
}

export function countPeople(players: readonly ArenaPlayer[], watching: number): string {
  const playing = players.filter((player) => !player.bot).length;
  return `${playing} playing, ${watching} watching`;
}
