import { navigateTo } from '@devvit/web/client';
import { policyLinks } from '../../shared/game';

/** Small Privacy and Terms links. Renders nothing until the policy URLs are set. */
export const PolicyLinks = () => {
  const links = policyLinks();
  if (links.length === 0) return null;
  return (
    <nav className="policy-links" aria-label="Privacy and terms">
      {links.map((link) => (
        <button
          key={link.label}
          className="issue-link"
          type="button"
          onClick={() => navigateTo(link.url)}
        >
          {link.label}
        </button>
      ))}
    </nav>
  );
};
