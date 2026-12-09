// Pure helper that ranks tomorrow's community pitches. No Devvit imports, so it
// is unit tested directly.
//
// Reddit's comment listing returns only top-level comments, with replies
// nested one level down and fetched separately. A pitch can be a top-level
// comment or a reply to the pinned starter comment, and a moderator's `!approve`
// is always a reply to the pitch, so replies have to be read explicitly.

/** The fields of a Reddit comment this needs. */
export type PitchComment = {
  id: string;
  parentId: string;
  authorName: string;
  body: string;
  score: number;
  removed: boolean;
  /** Distinguished (moderator or app) comments are never pitches. */
  distinguished: boolean;
  /**
   * True once the author has edited the comment. Reddit only says that it was
   * edited, not when, so an edited pitch cannot be told apart from one changed
   * after a moderator approved it: it is never a candidate. Absent when the
   * source does not report it, which reads as not edited.
   */
  edited?: boolean | undefined;
};

export type PitchSelection<P> = {
  /** Comments already in hand: the post's top-level comments plus the sticky's replies. */
  comments: readonly PitchComment[];
  /** Ids a pitch may be directly under: the post and the pinned starter comment. */
  rootIds: ReadonlySet<string>;
  /** Lower-case moderator usernames. */
  moderators: ReadonlySet<string>;
  /** The app's own account, whose comments are never pitches. */
  appUser?: string | undefined;
  minScore: number;
  parse: (body: string) => P | null;
  /** The replies to one comment. May throw; that candidate is then skipped. */
  repliesOf: (commentId: string) => Promise<readonly PitchComment[]>;
  /** Upper bound on reply lookups, so a flooded thread stays cheap. */
  maxLookups?: number;
  /** How many reply lookups run at once. Defaults to LOOKUP_BATCH_SIZE. */
  batchSize?: number;
  /**
   * Wall-clock budget for the lookups, in milliseconds from the start of the
   * call. No new batch starts once it is spent, and the pitches found so far
   * are returned. Defaults to LOOKUP_BUDGET_MS.
   */
  budgetMs?: number;
  /** The clock, so a test can run out the budget. Defaults to Date.now. */
  now?: () => number;
  /** How many approved pitches to return at most. Defaults to MAX_RANKED_PITCHES. */
  limit?: number;
  /**
   * A last check on an approved pitch, before it takes one of the `limit`
   * places: false means its text cannot be trusted to be what was approved.
   * May throw; that pitch is then skipped.
   */
  verify?: (comment: PitchComment) => Promise<boolean>;
  /**
   * Called for each candidate that could not be judged because a read failed: its replies could not
   * be read, the last check threw, or the time budget ran out before it was looked at ('budget'). Such a pitch is skipped, and this is how the caller learns the
   * result may be missing one that a second try would find. A pitch that was read and refused (not
   * approved, rejected, edited, changed) is a decision, not a failure, and is not reported.
   */
  onUnreadable?: (comment: PitchComment, step: 'replies' | 'check' | 'budget', error: unknown) => void;
};

/**
 * How many ranked pitches are worth carrying to the build. Each one that fails
 * to resolve costs up to two community reads out of the build's budget of 30
 * fighters, so this stays small.
 */
export const MAX_RANKED_PITCHES = 3;

/** Reply lookups run this many at a time, so a thread is not read one by one. */
export const LOOKUP_BATCH_SIZE = 5;

/**
 * How long the lookups may take. The build also reads the comment listing and
 * up to 30 communities, so this leaves most of a request's time to them.
 */
export const LOOKUP_BUDGET_MS = 8_000;

export type SelectedPitch<P> = { pitch: P; comment: PitchComment };

const isDecision = (reply: PitchComment, moderators: ReadonlySet<string>): boolean =>
  moderators.has(reply.authorName.toLowerCase()) && !reply.removed;

/**
 * The valid pitches a moderator approved and none rejected, best score first,
 * at most `limit` of them.
 *
 * Candidates are looked up in batches of `batchSize`, each batch in parallel,
 * and the batches in rank order. A batch's answers are read best score first,
 * so running in parallel never changes which pitches come back or their order.
 * Two limits keep a flooded thread cheap: `maxLookups` candidates in all, and
 * `budgetMs` of wall-clock time. When either runs out, the list so far is
 * returned. A batch that was already running when `limit` was reached has
 * spent up to `batchSize - 1` lookups it did not need; that is the price of
 * running them at once.
 */
export const pickApprovedPitches = async <P>(
  options: PitchSelection<P>
): Promise<SelectedPitch<P>[]> => {
  const { comments, rootIds, moderators, appUser, minScore, parse, repliesOf } = options;
  const maxLookups = options.maxLookups ?? 25;
  const limit = options.limit ?? MAX_RANKED_PITCHES;
  const batchSize = Math.max(1, Math.floor(options.batchSize ?? LOOKUP_BATCH_SIZE));
  const now = options.now ?? Date.now;
  const deadline = now() + (options.budgetMs ?? LOOKUP_BUDGET_MS);

  const seen = new Set<string>();
  const unique: PitchComment[] = [];
  for (const comment of comments) {
    if (!seen.has(comment.id)) {
      seen.add(comment.id);
      unique.push(comment);
    }
  }

  // Only a comment that parses as a pitch is worth a lookup, and only the best
  // `maxLookups` of those are tried. Parsing is in memory, so it is done up front.
  const ranked: { comment: PitchComment; pitch: P }[] = [];
  for (const comment of unique
    .filter(
      (comment) =>
        rootIds.has(comment.parentId) &&
        !comment.removed &&
        !comment.distinguished &&
        comment.edited !== true &&
        comment.authorName !== '[deleted]' &&
        comment.authorName !== appUser &&
        comment.score >= minScore
    )
    .sort((a, b) => b.score - a.score)) {
    const pitch = parse(comment.body);
    if (pitch) ranked.push({ comment, pitch });
    if (ranked.length >= maxLookups) break;
  }

  const approvedPitches: SelectedPitch<P>[] = [];
  for (let offset = 0; offset < ranked.length && approvedPitches.length < limit; offset += batchSize) {
    if (now() >= deadline) {
      console.error(`pitch lookups stopped at the time budget after ${offset} of ${ranked.length}`);
      // The candidates left over were never judged, which looks the same as "nobody approved them".
      // Say so, so the caller can retry while the edition is young instead of losing the pitch.
      const error = new Error('pitch lookup time budget spent');
      for (const { comment } of ranked.slice(offset)) options.onUnreadable?.(comment, 'budget', error);
      break;
    }
    const batch = ranked.slice(offset, offset + batchSize);
    // Replies already in hand, plus the ones fetched for this comment. A lookup
    // that fails is skipped (null) and never fails its neighbours.
    const fetched = await Promise.all(
      batch.map(async ({ comment }): Promise<readonly PitchComment[] | null> => {
        try {
          return await repliesOf(comment.id);
        } catch (error) {
          console.error('pitch replies unreadable', error);
          options.onUnreadable?.(comment, 'replies', error);
          return null;
        }
      })
    );
    for (const [index, entry] of batch.entries()) {
      if (approvedPitches.length >= limit) break;
      const replies = fetched[index];
      if (!replies) continue;
      const { comment, pitch } = entry;
      const decisions: PitchComment[] = [
        ...unique.filter((reply) => reply.parentId === comment.id && isDecision(reply, moderators)),
        ...replies.filter((reply) => isDecision(reply, moderators)),
      ];
      const approved = decisions.some((reply) => /^!approve\b/i.test(reply.body.trim()));
      const rejected = decisions.some((reply) => /^!reject\b/i.test(reply.body.trim()));
      if (!approved || rejected) continue;
      if (options.verify) {
        try {
          if (!(await options.verify(comment))) continue;
        } catch (error) {
          console.error('pitch verification failed', error);
          options.onUnreadable?.(comment, 'check', error);
          continue;
        }
      }
      approvedPitches.push({ pitch, comment });
    }
  }
  return approvedPitches;
};
