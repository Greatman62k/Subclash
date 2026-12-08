import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { MyResult } from '../shared/game.js';
import { reportBattleLocked, reportReady, reportResult } from './journey.js';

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
    assert.doesNotThrow(() => reportBattleLocked(1));
    assert.doesNotThrow(() => reportBattleLocked(2));
    // A result ends a journey only after a battle was locked this page load.
    assert.doesNotThrow(() => reportResult(mine));
    // And no rejection is left over to crash the process later.
    await new Promise((resolve) => setImmediate(resolve));
  });
});
