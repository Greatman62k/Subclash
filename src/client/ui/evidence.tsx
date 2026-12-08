import { navigateTo } from '@devvit/web/client';
import type { PostRef } from '../../shared/game';
import { formatStat } from '../../shared/game';

type EvidenceProps = { name: string; post: PostRef | null };

/** A real post from the community's week, linking out to it. */
export const Evidence = ({ name, post }: EvidenceProps) => {
  if (!post) {
    return null;
  }
  return (
    <button
      type="button"
      className="evidence"
      onClick={() => navigateTo(post.url)}
    >
      <span className="evidence-sub">Example post from {name}</span>
      <span className="evidence-title">{post.title}</span>
      <span className="evidence-meta">
        {formatStat(post.score)} net post score · {formatStat(post.comments)} comments
      </span>
    </button>
  );
};
