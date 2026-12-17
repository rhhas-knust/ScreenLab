import { describe, expect, it } from 'vitest';
import { neighbours, stateOf } from '../../src/lib/extraction/studyState';
import type { ProgressRow } from '../../src/lib/api/extraction';

const row = (id: string, has_final: boolean): ProgressRow => ({ reference_id: id, seq: 1, title: id, authors: null, year: null, journal: null, my_status: 'complete', complete_count: 1, started_count: 1, has_final, final_tier: null, final_overall: null });
const rows = [row('a', true), row('b', false), row('c', true), row('d', true)];
const isFinal = (r: ProgressRow) => stateOf(r, 1).key === 'final';

describe('stepping through a group of studies', () => {
  it('moves between the studies in the group, skipping others', () => {
    expect(neighbours(rows, 'a', isFinal)).toMatchObject({ prev: null, next: { reference_id: 'c' }, position: 1, total: 3 });
    expect(neighbours(rows, 'c', isFinal)).toMatchObject({ prev: { reference_id: 'a' }, next: { reference_id: 'd' }, position: 2 });
    expect(neighbours(rows, 'd', isFinal)).toMatchObject({ next: null, position: 3 });
  });
  it('keeps its place when the open study is not (or no longer) in the group', () => {
    expect(neighbours(rows, 'b', isFinal)).toMatchObject({ prev: { reference_id: 'a' }, next: { reference_id: 'c' }, position: null, total: 3 });
  });
});
