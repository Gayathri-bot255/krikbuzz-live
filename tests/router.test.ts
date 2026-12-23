import { describe, expect, it } from 'vitest';
import { HOME, link, read } from '../web/src/router.ts';

describe('addresses', () => {
  const demo = { match: 'demo', game: null, page: 'live' } as const;
  it('opens on real cricket, and comes back to it', () => {
    expect(read('', HOME)).toEqual(HOME);
    expect(read('', demo)).toEqual(HOME);
    expect(read('#home', demo)).toEqual(HOME);
    expect(link(HOME)).toBe('#home');
  });
  it('keeps old links working', () => {
    expect(read('#demo', HOME)).toEqual(demo);
    expect(read('#demo-g4-scorecard', HOME)).toEqual({ match: 'demo', game: 4, page: 'scorecard' });
    expect(read('#r-abc-1', HOME)).toEqual({ match: 'r-abc-1', game: null, page: 'live' });
    expect(read('#c-900', HOME)).toEqual({ match: 'c-900', game: null, page: 'live' });
    expect(read('#c-900-analytics', HOME)).toEqual({ match: 'c-900', game: null, page: 'analytics' });
    expect(read('#r-cb900', HOME)).toEqual({ match: 'r-cb900', game: null, page: 'live' });
    expect(read('#chat', { ...demo, match: 'm-12' })).toEqual({ match: 'm-12', game: null, page: 'chat' });
  });
  it('sends a bare page name to the simulated match when no match is open', () => {
    expect(read('#chat', HOME)).toEqual({ ...demo, page: 'chat' });
    expect(read('#chat', { ...HOME, match: 'r-abc-1' })).toEqual({ ...demo, page: 'chat' });
  });
});
