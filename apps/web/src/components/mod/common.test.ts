import { mergeNewest } from './common';

const page = (ids: number[], next: string | null) => ({ items: ids.map((id) => ({ id: String(id) })), next });
const ids = (result: ReturnType<typeof page>) => result.items.map((item) => Number(item.id));

describe('mergeNewest', () => {
  it('puts new entries first and keeps the older pages', () => {
    const merged = mergeNewest(page([5, 4, 3, 2, 1], 'older'), page([7, 6, 5, 4], '4'));
    expect(ids(merged)).toEqual([7, 6, 5, 4, 3, 2, 1]);
    expect(merged.next).toBe('older');
  });

  it('starts again when there is a gap, so nothing is missing in between', () => {
    expect(mergeNewest(page([2, 1], null), page([9, 8], '8'))).toEqual(page([9, 8], '8'));
  });
});
