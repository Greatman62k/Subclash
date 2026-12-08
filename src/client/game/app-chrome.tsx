import { navigateTo } from '@devvit/web/client';
import { CREATOR_USERNAME } from '../../shared/game';
import { PolicyLinks, SoundToggle, Wordmark } from '../ui';
import { closeView } from './actions';

/** `finished` is true on the result screen, which carries the mark itself. */
export const AppHeader = ({ finished }: { finished: boolean }) => (
  <header className="top">
    {/* The result card carries the mark, so the header doesn't repeat it. */}
    {finished ? <span /> : <Wordmark />}
    <div className="top-actions">
      <SoundToggle />
      {finished ? (
        <button className="close" onClick={closeView}>
          Close
        </button>
      ) : null}
    </div>
  </header>
);

type AppFooterProps = { showReportLink: boolean };

export const AppFooter = ({ showReportLink }: AppFooterProps) => (
    <footer className="app-footer">
      {showReportLink ? (
        <button
          className="issue-link"
          type="button"
          onClick={() =>
            navigateTo(
              `https://www.reddit.com/message/compose/?to=${encodeURIComponent(CREATOR_USERNAME)}&subject=${encodeURIComponent('SubClash issue')}`
            )
          }
        >
          Report an issue
        </button>
      ) : null}
      <PolicyLinks />
    </footer>
  );
