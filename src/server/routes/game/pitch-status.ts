import { redis } from '@devvit/web/server';
import type { PitchStatus } from '../../../shared/game';
import { editionFor } from '../../../shared/game';
import { commentIdFromMarker } from '../../claim-utils';
import { getDay, pitchCommentTargetKey, postForDayKey } from '../../core/hive';
import { readPickedBonus } from '../../core/pitch-stats';

/**
 * What became of the pitch a player sent from the post of `sourceDay`.
 *
 * The app links an approved pitch's comment to the post it ran in when it
 * builds that edition, so one read tells whether it was picked. A pitch with no
 * link is only "not picked" once the next edition exists: until then it may
 * still be approved and chosen, so `decided` stays false. Pitches are read
 * from the day before an edition only, and one pitch runs a day, so the next
 * edition is the moment every pitch from `sourceDay` has been decided.
 *
 * `bonusXp` is what was banked when the pitch was picked, read from the edition
 * it ran in; 0 until then.
 *
 * Null when the player sent no pitch, or the marker predates comment ids.
 */
export const readPitchStatus = async (
  marker: string | undefined,
  sourceDay: number
): Promise<PitchStatus | null> => {
  const commentId = commentIdFromMarker(marker);
  if (commentId === null) return null;
  const undecided: PitchStatus = { commentId, ranIn: null, ranPostId: null, decided: false, bonusXp: 0 };
  try {
    const ranPostId = await redis.get(pitchCommentTargetKey(commentId));
    if (ranPostId) {
      const [day, bonusXp] = await Promise.all([getDay(ranPostId), readPickedBonus(ranPostId)]);
      return { commentId, ranIn: day === null ? null : editionFor(day), ranPostId, decided: true, bonusXp };
    }
    const nextEdition = await redis.hGet(postForDayKey(sourceDay + 1), 'id');
    return { ...undecided, decided: Boolean(nextEdition) };
  } catch (error) {
    // The status is a nicety: never fail the whole state over it.
    console.error('pitch status unreadable', error);
    return undecided;
  }
};
