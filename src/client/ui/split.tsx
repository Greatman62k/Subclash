import type { BattleResult } from '../../shared/game';
import { EARLY_READ_PLAYERS } from '../../shared/game';
import { sideColor } from '../format';

type SplitProps = { result: BattleResult };

/**
 * The green segment sits on top of the red one and runs a pixel into it. Two
 * segments that merely touch leave an antialiased seam on screens with a
 * fractional pixel ratio; this way the edge blends green into red instead.
 */
const splitWidthA = (crowdA: number): string =>
  crowdA > 0 && crowdA < 100 ? `calc(${crowdA}% + 1px)` : `${crowdA}%`;

/** How the crowd split, with the player's own pick and guess marked on it. */
export const Split = ({ result }: SplitProps) => {
  const a = Math.round(result.crowdA);
  const early = result.players < EARLY_READ_PLAYERS;
  return (
    <div
      className={early ? 'split split-early' : 'split'}
      role="img"
      aria-label={`${early ? 'Early read, mostly an estimate. ' : ''}Players split ${a} percent for ${result.a}, ${100 - a} percent for ${result.b}. You guessed ${result.guessA} percent for ${result.a}.`}
    >
      {early ? (
        <p className="early">
          <span className="early-pill">Early read</span>
          <span className="early-note">
            {result.players} {result.players === 1 ? 'player' : 'players'} so
            far, so this is mostly our estimate
          </span>
        </p>
      ) : null}
      <div className="split-bar">
        <div className="split-fill">
          <span
            className="split-b"
            style={{ width: `${100 - result.crowdA}%`, background: sideColor('B') }}
          />
          <span
            className="split-a"
            style={{ width: splitWidthA(result.crowdA), background: sideColor('A') }}
          />
        </div>
        <span
          className="split-guess"
          style={{ left: `${result.guessA}%` }}
          title={`Your guess: ${result.guessA}% for ${result.a}`}
        />
      </div>
      <div className="split-labels">
        <span>
          {result.a} {a}%
        </span>
        <span>
          {100 - a}% {result.b}
        </span>
      </div>
    </div>
  );
};
