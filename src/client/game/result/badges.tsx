import { BADGES } from '../../format';

const METALS = ['bronze', 'silver', 'gold'] as const;

/** Streak badges, lit up in bronze, silver and gold once the player's streak reaches them. */
export const Badges = ({ streak }: { streak: number }) => (
  <ul className="badges" aria-label="Streak badges">
    {BADGES.map((b, i) => (
      <li
        key={b.name}
        className={`${streak >= b.days ? 'badge earned' : 'badge'} ${METALS[Math.min(i, METALS.length - 1)]}`}
      >
        {b.name}
        <span className="badge-days">{b.days} days</span>
      </li>
    ))}
  </ul>
);
