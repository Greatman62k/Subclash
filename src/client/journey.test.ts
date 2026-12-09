import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { MyResult } from '../shared/game.js';
import { createJourneyReporter, reportBattleLocked, reportReady, reportResult, reportTutorial, type JourneyClient } from './journey.js';

// Under Node the analytics client resolves to its "client code in the server"
// stub, so `telemetry` is undefined and every report fails the moment it is
// built, before any promise exists. That is the worst case of "the client is
// not there", and none of it may reach the player. (The package prints a
// one-line console error when it loads here; that is its own warning, not a
// failure.)
const mine: MyResult = { total: 210, maxTotal: 300, streak: 1, upset: null, fight: null, battles: [] };

describe('journey reporting', () => {
  it('never throws when the analytics client cannot be used', async () => {
    assert.doesNotThrow(() => reportReady());
    // The guide reports before the first lock (queued) and after it (sent at once).
    assert.doesNotThrow(() => reportTutorial('shown'));
    assert.doesNotThrow(() => reportTutorial('shown'));
    assert.doesNotThrow(() => reportTutorial('skipped'));
    assert.doesNotThrow(() => reportBattleLocked(1));
    assert.doesNotThrow(() => reportBattleLocked(2));
    assert.doesNotThrow(() => reportTutorial('completed'));
    // A result ends a journey only after a battle was locked this page load.
    assert.doesNotThrow(() => reportResult(mine));
    // And no rejection is left over to crash the process later.
    await new Promise((resolve) => setImmediate(resolve));
  });
});

/** A stand-in analytics client that records every call, in order. */
const recorder = () => {
  const calls: string[] = [];
  const fake = {
    appReady: async () => void calls.push('ready'),
    startJourney: async () => void calls.push('start'),
    progress: async (p: { progress: number; action?: string; actionDetails?: string }) =>
      void calls.push(`progress ${p.progress} ${p.action}:${p.actionDetails}`),
    endJourney: async () => void calls.push('end'),
  };
  const client = fake as unknown as JourneyClient;
  return { calls, client };
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('the quick guide in the journey', () => {
  it('sends nothing while the guide is only on screen, and sends it after the journey starts', async () => {
    const { calls, client } = recorder();
    const j = createJourneyReporter(() => client);
    j.reportTutorial('shown');
    j.reportTutorial('completed');
    await settle();
    assert.deepStrictEqual(calls, [], 'a guide nobody locked a battle after starts no journey');
    j.reportBattleLocked(1);
    await settle();
    assert.deepStrictEqual(calls, [
      'start',
      'progress 0.25 battle_locked:battle_1',
      'progress 0.25 tutorial:tutorial_shown',
      'progress 0.25 tutorial:tutorial_completed',
    ]);
  });

  it('reports a skip the same way, and each outcome only once', async () => {
    const { calls, client } = recorder();
    const j = createJourneyReporter(() => client);
    j.reportTutorial('shown');
    j.reportTutorial('shown');
    j.reportTutorial('skipped');
    j.reportBattleLocked(1);
    await settle();
    assert.deepStrictEqual(calls.filter((c) => c.includes('tutorial')), [
      'progress 0.25 tutorial:tutorial_shown',
      'progress 0.25 tutorial:tutorial_skipped',
    ]);
  });

  it('sends an outcome straight away once the journey is running', async () => {
    const { calls, client } = recorder();
    const j = createJourneyReporter(() => client);
    j.reportBattleLocked(1);
    await settle();
    j.reportTutorial('completed');
    await settle();
    assert.deepStrictEqual(calls, [
      'start',
      'progress 0.25 battle_locked:battle_1',
      'progress 0.25 tutorial:tutorial_completed',
    ]);
  });

  it('never starts a second journey, and a client that throws cannot reach the player', async () => {
    const { calls, client } = recorder();
    const j = createJourneyReporter(() => client);
    j.reportBattleLocked(1);
    j.reportBattleLocked(2);
    await settle();
    assert.strictEqual(calls.filter((c) => c === 'start').length, 1);
    const broken = createJourneyReporter(() => {
      throw new Error('no client');
    });
    assert.doesNotThrow(() => {
      broken.reportTutorial('shown');
      broken.reportBattleLocked(1);
      broken.reportTutorial('skipped');
    });
    await settle();
  });
});
