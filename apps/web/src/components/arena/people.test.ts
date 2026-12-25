import type { ArenaPlayer } from '@botparty/shared/arena';
import { expect, test } from 'vitest';
import { countPeople, whoChanged } from './people';

const player = (seat: number, name: string, bot = false): ArenaPlayer => ({ seat, name, bot, member: !bot, goals: 0, wrecks: 0 });
const bots = [player(0, 'Sprocket', true), player(1, 'Diode', true)];

test('says who came and who went, but not for bots', () => {
  const anna = [player(0, 'anna'), bots[1]!];
  expect(whoChanged([], bots)).toEqual([]);
  expect(whoChanged(bots, anna)).toEqual([{ t: 'joined', seat: 0, name: 'anna' }]);
  expect(whoChanged(anna, anna.map((entry) => ({ ...entry, goals: 1 })))).toEqual([]);
  expect(whoChanged(anna, bots)).toEqual([{ t: 'left', seat: 0, name: 'anna' }]);
  expect(whoChanged(anna, [player(0, 'ben'), bots[1]!]).map((entry) => entry.t)).toEqual(['left', 'joined']);
  expect(countPeople(anna, 2)).toBe('1 playing, 2 watching');
});
