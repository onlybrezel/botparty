import { getNotice, getSite } from './site';

const fetchMock = vi.fn();

describe('site', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-24T12:00:00Z') });
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.advanceTimersByTime(60_000);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const answer = (site: unknown) => fetchMock.mockImplementation(async () => Response.json(site));

  it('asks once for many pages and again a little later', async () => {
    answer({ registrationOpen: false, notice: null });
    expect(await getSite()).toEqual({ registrationOpen: false, notice: null });
    await getSite();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_001);
    await getSite();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('works without an answer', async () => {
    vi.advanceTimersByTime(60_000);
    fetchMock.mockRejectedValue(new Error('offline'));
    expect(await getSite()).toBeNull();
    expect(await getNotice()).toBeNull();
  });

  it('marks each text and leaves out a notice that is over', async () => {
    const at = async (minutes: number, text: string, until: string | null) => {
      vi.setSystemTime(Date.parse('2026-12-25T00:00:00Z') + minutes * 60_000);
      answer({ registrationOpen: true, notice: { text, until } });
      return getNotice();
    };
    const first = await at(1, 'Maintenance tonight.', null);
    expect(first?.text).toBe('Maintenance tonight.');
    expect((await at(2, 'Maintenance tonight.', '2026-12-26T00:00:00Z'))?.mark).toBe(first?.mark);
    expect((await at(3, 'Back again.', null))?.mark).not.toBe(first?.mark);
    expect(await at(4, 'Back again.', '2026-12-24T23:00:00Z')).toBeNull();
  });
});
