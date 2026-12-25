import { arenaTeamOf, type ArenaPlayer } from '@botparty/shared/arena';
import { TEAM_COLORS, TEAM_NAMES } from './models';

/** Both teams side by side, with people in front of the bots. */
export function PlayerList({ players, seat }: { players: readonly ArenaPlayer[]; seat: number | null }) {
  return (
    <div className="grid grid-cols-2 gap-x-5 text-left text-[15px]">
      {([0, 1] as const).map((team) => (
        <section key={team} aria-label={TEAM_NAMES[team]} className="min-w-0">
          <h2 className="flex items-center gap-2 font-bold">
            <span className="h-4 w-1.5 rounded-full" style={{ background: TEAM_COLORS[team] }} />
            {TEAM_NAMES[team]}
          </h2>
          <ul>
            {players
              .filter((player) => arenaTeamOf(player.seat) === team)
              .sort((a, b) => Number(a.bot) - Number(b.bot))
              .map((player) => (
                <li key={player.seat} className={`flex items-baseline gap-2 py-0.5 ${player.bot ? 'text-white/65' : 'font-semibold'}`}>
                  <span className="truncate" title={player.name}>{player.name}</span>
                  {player.seat === seat || player.bot ? (
                    <span className="shrink-0 text-sm font-normal text-white/65">{player.bot ? 'Bot' : 'You'}</span>
                  ) : null}
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
