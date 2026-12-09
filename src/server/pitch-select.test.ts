import { describe, it } from 'node:test';
import assert from 'node:assert';
import { LOOKUP_BATCH_SIZE, MAX_RANKED_PITCHES, pickApprovedPitches } from './pitch-select.js';
import type { PitchComment } from './pitch-select.js';

const POST = 't3_post';
const STICKY = 't1_sticky';

const c = (over: Partial<PitchComment> & { id: string }): PitchComment => ({
  parentId: POST,
  authorName: 'player',
  body: 'r/cats vs r/dogs',
  score: 5,
  removed: false,
  distinguished: false,
  ...over,
});

const parse = (body: string): string | null => (body.startsWith('r/') ? body : null);
const base = {
  rootIds: new Set([POST, STICKY]),
  moderators: new Set(['mod']),
  appUser: 'subclash_app',
  minScore: 2,
  parse,
};

const repliesFrom =
  (table: Record<string, PitchComment[]>) =>
  async (id: string): Promise<PitchComment[]> =>
    table[id] ?? [];

describe('pickApprovedPitches', () => {
  it('finds a moderator approval that is only a nested reply', async () => {
    const pitch = c({ id: 't1_p' });
    const result = await pickApprovedPitches({
      ...base,
      comments: [pitch],
      repliesOf: repliesFrom({
        t1_p: [c({ id: 't1_ok', parentId: 't1_p', authorName: 'Mod', body: '!approve' })],
      }),
    });
    assert.strictEqual(result[0]?.comment.id, 't1_p');
  });

  it('accepts a pitch written as a reply to the pinned comment', async () => {
    const pitch = c({ id: 't1_p', parentId: STICKY });
    const result = await pickApprovedPitches({
      ...base,
      comments: [pitch],
      repliesOf: repliesFrom({
        t1_p: [c({ id: 't1_ok', parentId: 't1_p', authorName: 'mod', body: '!approve please' })],
      }),
    });
    assert.strictEqual(result[0]?.comment.id, 't1_p');
  });

  it('needs a moderator: a player cannot approve a pitch', async () => {
    const result = await pickApprovedPitches({
      ...base,
      comments: [c({ id: 't1_p' })],
      repliesOf: repliesFrom({
        t1_p: [c({ id: 't1_x', parentId: 't1_p', authorName: 'friend', body: '!approve' })],
      }),
    });
    assert.deepStrictEqual(result, []);
  });

  it('a moderator rejection wins over an approval', async () => {
    const result = await pickApprovedPitches({
      ...base,
      comments: [c({ id: 't1_p' })],
      repliesOf: repliesFrom({
        t1_p: [
          c({ id: 't1_a', parentId: 't1_p', authorName: 'mod', body: '!approve' }),
          c({ id: 't1_r', parentId: 't1_p', authorName: 'mod', body: '!reject' }),
        ],
      }),
    });
    assert.deepStrictEqual(result, []);
  });

  it('ignores removed, distinguished, app, low-score and unparseable comments', async () => {
    const ok = [{ id: 't1_a', parentId: 't1_p', authorName: 'mod', body: '!approve' }];
    const comments = [
      c({ id: 't1_1', removed: true }),
      c({ id: 't1_2', distinguished: true }),
      c({ id: 't1_3', authorName: 'subclash_app' }),
      c({ id: 't1_4', score: 1 }),
      c({ id: 't1_5', body: 'just chatting' }),
      c({ id: 't1_6', parentId: 't1_elsewhere' }),
    ];
    const result = await pickApprovedPitches({
      ...base,
      comments,
      repliesOf: async () => ok.map((r) => c(r)),
    });
    assert.deepStrictEqual(result, []);
  });

  it('tries the best-scoring pitch first and falls through to the next', async () => {
    const result = await pickApprovedPitches({
      ...base,
      comments: [c({ id: 't1_low', score: 3 }), c({ id: 't1_high', score: 50 })],
      repliesOf: repliesFrom({
        t1_low: [c({ id: 't1_a', parentId: 't1_low', authorName: 'mod', body: '!approve' })],
      }),
    });
    assert.strictEqual(result[0]?.comment.id, 't1_low');
  });

  it('uses replies already in the list, and dedupes repeated comments', async () => {
    const pitch = c({ id: 't1_p' });
    const approval = c({ id: 't1_a', parentId: 't1_p', authorName: 'mod', body: '!approve' });
    const result = await pickApprovedPitches({
      ...base,
      comments: [pitch, pitch, approval],
      repliesOf: repliesFrom({}),
    });
    assert.strictEqual(result[0]?.comment.id, 't1_p');
  });

  it('reports each pitch whose replies cannot be read, and none that was merely not approved', async () => {
    const reported: Array<[string, string]> = [];
    const result = await pickApprovedPitches({
      ...base,
      comments: [c({ id: 't1_down', score: 9 }), c({ id: 't1_fine', score: 8 }), c({ id: 't1_unapproved', score: 7 })],
      repliesOf: async (id) => {
        if (id === 't1_down') throw new Error('boom');
        return id === 't1_fine' ? [c({ id: 't1_ok_fine', parentId: 't1_fine', authorName: 'mod', body: '!approve' })] : [];
      },
      onUnreadable: (comment, step) => { reported.push([comment.id, step]); },
    });
    assert.deepStrictEqual(result.map((entry) => entry.comment.id), ['t1_fine']);
    assert.deepStrictEqual(reported, [['t1_down', 'replies']]);
  });

  it('skips a pitch whose replies cannot be read, and caps lookups', async () => {
    let calls = 0;
    const throwing = async (): Promise<PitchComment[]> => {
      calls++;
      throw new Error('boom');
    };
    const many = Array.from({ length: 10 }, (_, i) => c({ id: `t1_${i}`, score: 10 - i }));
    const result = await pickApprovedPitches({
      ...base,
      comments: many,
      repliesOf: throwing,
      maxLookups: 3,
    });
    assert.deepStrictEqual(result, []);
    assert.ok(calls <= 3);
  });

  it('returns every approved pitch, best score first', async () => {
    const approve = (id: string) =>
      c({ id: `t1_ok_${id}`, parentId: id, authorName: 'mod', body: '!approve' });
    const result = await pickApprovedPitches({
      ...base,
      comments: [
        c({ id: 't1_low', score: 3 }),
        c({ id: 't1_high', score: 50 }),
        c({ id: 't1_mid', score: 9 }),
        c({ id: 't1_unapproved', score: 30 }),
      ],
      repliesOf: repliesFrom({
        t1_low: [approve('t1_low')],
        t1_high: [approve('t1_high')],
        t1_mid: [approve('t1_mid')],
      }),
    });
    assert.deepStrictEqual(
      result.map((entry) => entry.comment.id),
      ['t1_high', 't1_mid', 't1_low']
    );
  });

  it('stops at the limit, and does not look up replies past it', async () => {
    let calls = 0;
    const many = Array.from({ length: 6 }, (_, i) => c({ id: `t1_${i}`, score: 20 - i }));
    const run = (batchSize: number) =>
      pickApprovedPitches({
        ...base,
        comments: many,
        limit: 2,
        batchSize,
        repliesOf: async (id) => {
          calls++;
          return [c({ id: `t1_ok_${id}`, parentId: id, authorName: 'mod', body: '!approve' })];
        },
      });
    // One at a time nothing is wasted.
    assert.deepStrictEqual((await run(1)).map((entry) => entry.comment.id), ['t1_0', 't1_1']);
    assert.strictEqual(calls, 2);
    // In batches the batch that reached the limit is paid for, and no other.
    calls = 0;
    assert.deepStrictEqual((await run(3)).map((entry) => entry.comment.id), ['t1_0', 't1_1']);
    assert.strictEqual(calls, 3);
  });

  it(`returns at most ${MAX_RANKED_PITCHES} by default`, async () => {
    const many = Array.from({ length: 8 }, (_, i) => c({ id: `t1_${i}`, score: 20 - i }));
    const result = await pickApprovedPitches({
      ...base,
      comments: many,
      repliesOf: async (id) => [
        c({ id: `t1_ok_${id}`, parentId: id, authorName: 'mod', body: '!approve' }),
      ],
    });
    assert.strictEqual(result.length, MAX_RANKED_PITCHES);
  });

  it('keeps the pitches found so far when the lookup budget runs out', async () => {
    const comments = Array.from({ length: 6 }, (_, i) => c({ id: `t1_${i}`, score: 20 - i }));
    const result = await pickApprovedPitches({
      ...base,
      comments,
      maxLookups: 3,
      // Only the second candidate is approved; the budget ends before the rest.
      repliesOf: repliesFrom({
        t1_1: [c({ id: 't1_a', parentId: 't1_1', authorName: 'mod', body: '!approve' })],
      }),
    });
    assert.deepStrictEqual(
      result.map((entry) => entry.comment.id),
      ['t1_1']
    );
  });

  it('skips an edited pitch even when a moderator approved it', async () => {
    const approve = (id: string) =>
      c({ id: `t1_ok_${id}`, parentId: id, authorName: 'mod', body: '!approve' });
    let lookedUp: string[] = [];
    const result = await pickApprovedPitches({
      ...base,
      comments: [
        c({ id: 't1_edited', score: 50, edited: true }),
        c({ id: 't1_clean', score: 5, edited: false }),
        c({ id: 't1_unknown', score: 4 }),
      ],
      repliesOf: async (id) => {
        lookedUp = [...lookedUp, id];
        return [approve(id)];
      },
    });
    assert.deepStrictEqual(
      result.map((entry) => entry.comment.id),
      ['t1_clean', 't1_unknown']
    );
    // The edited one never costs a lookup.
    assert.ok(!lookedUp.includes('t1_edited'));
  });

  describe('batched lookups', () => {
    const approve = (id: string) =>
      c({ id: `t1_ok_${id}`, parentId: id, authorName: 'mod', body: '!approve' });
    const candidates = (count: number) =>
      Array.from({ length: count }, (_, i) => c({ id: `t1_${i}`, score: 100 - i }));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 1));

    it(`runs ${LOOKUP_BATCH_SIZE} lookups at once, never more`, async () => {
      let running = 0;
      let highest = 0;
      await pickApprovedPitches({
        ...base,
        comments: candidates(12),
        limit: 99,
        repliesOf: async () => {
          running++;
          highest = Math.max(highest, running);
          await settle();
          running--;
          return [];
        },
      });
      assert.strictEqual(highest, LOOKUP_BATCH_SIZE);
    });

    it('keeps rank order when a lower candidate answers first', async () => {
      const result = await pickApprovedPitches({
        ...base,
        comments: candidates(5),
        limit: 99,
        repliesOf: async (id) => {
          // The best candidate is the slowest to answer.
          await new Promise((resolve) => setTimeout(resolve, (5 - Number(id.slice(3))) * 3));
          return [approve(id)];
        },
      });
      assert.deepStrictEqual(
        result.map((entry) => entry.comment.id),
        ['t1_0', 't1_1', 't1_2', 't1_3', 't1_4']
      );
    });

    it('rank order holds across batches, and a failed lookup only skips itself', async () => {
      const result = await pickApprovedPitches({
        ...base,
        comments: candidates(8),
        limit: 99,
        batchSize: 3,
        repliesOf: async (id) => {
          if (id === 't1_1') throw new Error('boom');
          return [approve(id)];
        },
      });
      assert.deepStrictEqual(
        result.map((entry) => entry.comment.id),
        ['t1_0', 't1_2', 't1_3', 't1_4', 't1_5', 't1_6', 't1_7']
      );
    });

    it('starts no batch once the limit is reached', async () => {
      const looked: string[] = [];
      const result = await pickApprovedPitches({
        ...base,
        comments: candidates(12),
        limit: 1,
        repliesOf: async (id) => {
          looked.push(id);
          return [approve(id)];
        },
      });
      assert.deepStrictEqual(result.map((entry) => entry.comment.id), ['t1_0']);
      assert.strictEqual(looked.length, LOOKUP_BATCH_SIZE);
    });

    it('keeps what it has and starts no new batch when the time budget is spent', async () => {
      let clock = 1_000;
      let batches = 0;
      const looked: string[] = [];
      const result = await pickApprovedPitches({
        ...base,
        comments: candidates(12),
        limit: 99,
        budgetMs: 500,
        now: () => clock,
        repliesOf: async (id) => {
          looked.push(id);
          if (looked.length % LOOKUP_BATCH_SIZE === 1) batches++;
          // The first batch takes the whole budget.
          clock += 100;
          return [approve(id)];
        },
      });
      assert.strictEqual(batches, 1);
      assert.strictEqual(looked.length, LOOKUP_BATCH_SIZE);
      assert.deepStrictEqual(
        result.map((entry) => entry.comment.id),
        ['t1_0', 't1_1', 't1_2', 't1_3', 't1_4']
      );
    });

    it('tells the caller about the candidates the time budget left unread', async () => {
      let clock = 1_000;
      const skipped: string[] = [];
      await pickApprovedPitches({
        ...base,
        comments: candidates(12),
        limit: 99,
        budgetMs: 500,
        now: () => clock,
        onUnreadable: (comment, step) => { skipped.push(`${comment.id}:${step}`); },
        repliesOf: async (id) => {
          clock += 100;
          return [approve(id)];
        },
      });
      // One batch of LOOKUP_BATCH_SIZE ran; the other seven were never looked at, and the caller must hear it.
      assert.strictEqual(skipped.length, 12 - LOOKUP_BATCH_SIZE);
      assert.ok(skipped.every((entry) => entry.endsWith(':budget')));
    });

    it('counts only comments that parse against the lookup cap', async () => {
      const chatter = Array.from({ length: 10 }, (_, i) =>
        c({ id: `t1_chat${i}`, score: 500 - i, body: 'just chatting' })
      );
      const looked: string[] = [];
      await pickApprovedPitches({
        ...base,
        comments: [...chatter, ...candidates(10)],
        limit: 99,
        maxLookups: 4,
        repliesOf: async (id) => {
          looked.push(id);
          return [];
        },
      });
      assert.deepStrictEqual(looked.sort(), ['t1_0', 't1_1', 't1_2', 't1_3']);
    });
  });
});

describe('pickApprovedPitches: the last check on an approved pitch', () => {
  const approve = (id: string): Record<string, PitchComment[]> => ({
    [id]: [c({ id: `${id}_ok`, parentId: id, authorName: 'mod', body: '!approve' })],
  });

  it('skips an approved pitch that fails the check, and the next one takes its place', async () => {
    const result = await pickApprovedPitches({
      ...base,
      limit: 1,
      comments: [c({ id: 't1_a', score: 9 }), c({ id: 't1_b', score: 8 })],
      repliesOf: repliesFrom({ ...approve('t1_a'), ...approve('t1_b') }),
      verify: async (comment) => comment.id !== 't1_a',
    });
    assert.deepStrictEqual(result.map((entry) => entry.comment.id), ['t1_b']);
  });

  it('is only asked about pitches a moderator approved', async () => {
    const asked: string[] = [];
    await pickApprovedPitches({
      ...base,
      comments: [c({ id: 't1_a', score: 9 }), c({ id: 't1_b', score: 8 })],
      repliesOf: repliesFrom(approve('t1_b')),
      verify: async (comment) => {
        asked.push(comment.id);
        return true;
      },
    });
    assert.deepStrictEqual(asked, ['t1_b']);
  });

  it('skips a pitch when the check throws, without losing the others', async () => {
    const result = await pickApprovedPitches({
      ...base,
      comments: [c({ id: 't1_a', score: 9 }), c({ id: 't1_b', score: 8 })],
      repliesOf: repliesFrom({ ...approve('t1_a'), ...approve('t1_b') }),
      verify: async (comment) => {
        if (comment.id === 't1_a') throw new Error('redis down');
        return true;
      },
    });
    assert.deepStrictEqual(result.map((entry) => entry.comment.id), ['t1_b']);
  });

  it('reports a pitch whose check threw, but not one the check refused', async () => {
    const reported: Array<[string, string]> = [];
    await pickApprovedPitches({
      ...base,
      comments: [c({ id: 't1_a', score: 9 }), c({ id: 't1_b', score: 8 })],
      repliesOf: repliesFrom({ ...approve('t1_a'), ...approve('t1_b') }),
      verify: async (comment) => {
        if (comment.id === 't1_a') throw new Error('redis down');
        return false;
      },
      onUnreadable: (comment, step) => { reported.push([comment.id, step]); },
    });
    assert.deepStrictEqual(reported, [['t1_a', 'check']]);
  });

  it('changes nothing when there is no check', async () => {
    const result = await pickApprovedPitches({
      ...base,
      comments: [c({ id: 't1_a' })],
      repliesOf: repliesFrom(approve('t1_a')),
    });
    assert.strictEqual(result.length, 1);
  });
});
