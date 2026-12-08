import { useState, type CSSProperties } from 'react';
import { hueFor } from '../format';

/**
 * The game's mark: one tile split by a bolt into the two side colours, so it
 * reads as two camps colliding. Drawn here, so there is no image to load.
 */
export const Wordmark = () => (
  <span className="wordmark">
    <svg className="mark-icon" viewBox="0 0 32 32" aria-hidden="true">
      <path
        fill="var(--side-a)"
        d="M8 2h11l-6 12h5l-7 16H8a6 6 0 0 1-6-6V8a6 6 0 0 1 6-6z"
      />
      <path
        fill="var(--side-b)"
        d="M23 2h1a6 6 0 0 1 6 6v16a6 6 0 0 1-6 6h-9l7-16h-5z"
      />
    </svg>
    SubClash
  </span>
);

type CrestProps = { name: string; icon?: string | undefined; size?: 'sm' | 'lg' };

/**
 * A round badge for a community: its real icon when Reddit has one, otherwise
 * its initial. If the icon fails to load for any reason the initial shows
 * instead, so a badge is never blank.
 */
export const Crest = ({ name, icon, size = 'lg' }: CrestProps) => {
  const [failed, setFailed] = useState(false);
  const showIcon = icon !== undefined && !failed;
  // No icon: a letter on a tint taken from the community's name, so each
  // community looks like itself instead of a grey placeholder.
  const hue = hueFor(name);
  const tint: CSSProperties | undefined = showIcon
    ? undefined
    : {
        background: `hsl(${hue} 38% 22%)`,
        borderColor: `hsl(${hue} 42% 40%)`,
        color: `hsl(${hue} 90% 88%)`,
      };
  return (
    <span
      className={`${size === 'sm' ? 'crest sm' : 'crest'}${showIcon ? ' has-icon' : ''}`}
      style={tint}
      aria-hidden="true"
    >
      {showIcon ? (
        <img
          src={icon}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        name.slice(0, 1).toUpperCase()
      )}
    </span>
  );
};
