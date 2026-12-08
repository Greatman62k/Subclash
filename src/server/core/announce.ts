import { redis, reddit } from '@devvit/web/server';
import { T1, T3 } from '@devvit/shared-types/tid.js';
import {
  MIN_PLAYERS_FOR_RECAP,
  closestSplit,
  gameDayFor,
  earlyNote,
  editionFor,
  isUpset,
  winnerOfBattle,
} from '../../shared/game';
import { chartRecapLine, chartSubject } from '../../shared/chart';
import { publicBattle } from '../content';
import { battleRecapLine } from '../recap-line';
import { readChartCounts } from './chart';
import {
  ANNOUNCED_KEY,
  RECAP_PENDING_KEY,
  crowdFor,
  isPostId,
  postForDayKey,
  postDeletedKey,
  promptCommentKey,
  promptSuppressedKey,
  readAgg,
  readBattles,
} from './hive';
import { finalizePost } from './finalize';
import { FINALIZE_BUDGET_MS } from '../finalize-utils';
import { readWar } from './war';

const PENDING = RECAP_PENDING_KEY;
const ANNOUNCED = ANNOUNCED_KEY;
const PENDING_TTL_SECONDS = 60 * 60 * 24 * 8;
const CLAIM_STALE_MS = 3 * 60 * 1000;
const GUARD_TTL_SECONDS = 60 * 60 * 24 * 30;

/**
 * One sentinel key per edition. Every change to that edition's recap state (its
 * queue entry in `recap:pending` and its status in `announced`) writes it, and
 * those transactions WATCH it instead of the two shared hashes, so recaps for
 * different editions never abort each other and only two changes to the same
 * edition's recap collide.
 */
export const recapGuardKey = (postId: string): string => `recap:guard:${postId}`;

/** Queue a recap only while its source edition has not been deleted. */
export const queuePendingRecap = async (
  postId: string,
  day: number
): Promise<boolean> => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const guard = recapGuardKey(postId);
    const tx = await redis.watch(guard, postDeletedKey(postId));
    try {
      if (await redis.get(postDeletedKey(postId))) {
        await tx.multi();
        await tx.hDel(PENDING, [String(day)]);
        await tx.set(guard, 'deleted');
        await tx.expire(guard, GUARD_TTL_SECONDS);
        if ((await tx.exec()) !== null) return false;
        continue;
      }
      await tx.multi();
      await tx.hSet(PENDING, { [String(day)]: postId });
      await tx.expire(PENDING, PENDING_TTL_SECONDS);
      await tx.set(guard, 'queued');
      await tx.expire(guard, GUARD_TTL_SECONDS);
      if ((await tx.exec()) !== null) return true;
    } catch (error) {
      try {
        await tx.unwatch();
      } catch {
        /* transaction already closed */
      }
      throw error;
    }
  }
  throw new Error(`Could not queue recap for ${postId}`);
};

/** Finish or skip a recap atomically with the post-deletion check. */
export const finishRecap = async (
  postId: string,
  day: number,
  status: string
): Promise<boolean> => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const guard = recapGuardKey(postId);
    const tx = await redis.watch(guard, postDeletedKey(postId));
    try {
      if (await redis.get(postDeletedKey(postId))) {
        await tx.multi();
        await tx.hDel(PENDING, [String(day)]);
        await tx.set(guard, 'deleted');
        await tx.expire(guard, GUARD_TTL_SECONDS);
        if ((await tx.exec()) !== null) return false;
        continue;
      }
      await tx.multi();
      await tx.hSet(ANNOUNCED, { [postId]: status });
      await tx.expire(ANNOUNCED, 60 * 60 * 24 * 400);
      await tx.hDel(PENDING, [String(day)]);
      await tx.set(guard, status);
      await tx.expire(guard, GUARD_TTL_SECONDS);
      if ((await tx.exec()) !== null) return true;
    } catch (error) {
      try {
        await tx.unwatch();
      } catch {
        /* transaction already closed */
      }
      throw error;
    }
  }
  throw new Error(`Could not finish recap for ${postId}`);
};

/**
 * The pinned starter comment that roots this edition's thread. The recap is
 * posted as a reply to it, never as a second top-level app comment.
 * `'gone'` means a user or moderator removed it for good; `null` means it is
 * not recorded yet, so the recap should be retried on a later run.
 */
const resolveThreadRoot = async (postId: string): Promise<T1 | 'gone' | null> => {
  if ((await redis.get(promptSuppressedKey(postId))) === '1') return 'gone';
  const id = await redis.get(promptCommentKey(postId));
  return id?.startsWith('t1_') ? T1(id) : null;
};

export const claimRecap = async (
  postId: string,
  day: number,
  rootId: T1
): Promise<boolean> => {
  for (let attempt = 0; attempt < 5; attempt++) {
    // A plain read decides whether anyone else holds the recap; the commit
    // below re-checks it under this edition's own guard key.
    if (await redis.get(postDeletedKey(postId))) return false;
    const current: string | undefined = await redis.hGet(ANNOUNCED, postId);
    if (current === '1' || current?.startsWith('skipped:')) return false;
    const timestamp = current?.startsWith('pending:') ? Number(current.slice(8)) : 0;
    if (current && Date.now() - timestamp < CLAIM_STALE_MS) return false;

    if (current) {
      // A worker may have posted the recap and died before marking it complete.
      // Check Reddit before reclaiming a stale claim to avoid a duplicate reply.
      // getComments returns top-level comments only, with replies nested.
      // Recaps are replies to the sticky; older ones were top-level.
      const [topLevel, rootReplies, appUser] = await Promise.all([
        reddit
          .getComments({
            postId: T3(postId),
            sort: 'new',
            limit: 1000,
            pageSize: 100,
          })
          .all(),
        reddit.getCommentById(rootId).then((root) => root.replies.all()),
        reddit.getAppUser(),
      ]);
      const comments = [...topLevel, ...rootReplies];
      const heading = `Yesterday's clash (#${editionFor(day)})`;
      if (
        comments.some(
          (comment) =>
            comment.authorName === appUser?.username &&
            comment.body.includes(heading)
        )
      ) {
        await finishRecap(postId, day, '1');
        return false;
      }
    }

    const guard = recapGuardKey(postId);
    const claim = await redis.watch(guard, postDeletedKey(postId));
    try {
      if (await redis.get(postDeletedKey(postId))) {
        await claim.unwatch();
        return false;
      }
      if ((await redis.hGet(ANNOUNCED, postId)) !== current) {
        await claim.unwatch();
        continue;
      }
      await claim.multi();
      await claim.hSet(ANNOUNCED, { [postId]: `pending:${Date.now()}` });
      await claim.expire(ANNOUNCED, 60 * 60 * 24 * 400);
      await claim.set(guard, 'pending');
      await claim.expire(guard, GUARD_TTL_SECONDS);
      if ((await claim.exec()) !== null) return true;
    } catch (error) {
      try {
        await claim.unwatch();
      } catch {
        /* transaction may already be closed */
      }
      throw error;
    }
  }
  return false;
};

const announceOne = async (
  postId: string,
  day: number,
  deadline: number
): Promise<boolean> => {
  if (!isPostId(postId) || (await redis.get(postDeletedKey(postId))))
    return false;
  const existingStatus = await redis.hGet(ANNOUNCED, postId);
  if (existingStatus === '1' || existingStatus?.startsWith('skipped:')) {
    await redis.hDel(PENDING, [String(day)]);
    return false;
  }
  const battlesBeforeClose = await readBattles(postId);
  if (await redis.get(postDeletedKey(postId))) return false;
  if (battlesBeforeClose.length !== 3) {
    await queuePendingRecap(postId, day);
    return false;
  }

  // Close first, then read the final aggregate; otherwise an in-flight play
  // could land between the aggregate read and the close gate.
  if ((await finalizePost(postId, day, { deadline })) === 'partial') {
    // Not every player is scored yet, so the recap's numbers are not final.
    // Keep it queued; the next run resumes where this one stopped.
    await queuePendingRecap(postId, day);
    return false;
  }
  if (await redis.get(postDeletedKey(postId))) return false;
  const [battles, agg] = await Promise.all([
    readBattles(postId),
    readAgg(postId),
  ]);
  if (await redis.get(postDeletedKey(postId))) return false;
  if (agg.players < MIN_PLAYERS_FOR_RECAP) {
    // The edition is already closed, so its player count can never rise. Mark
    // this outcome as intentionally skipped instead of retrying it for a week.
    await finishRecap(postId, day, 'skipped:low-participation');
    return false;
  }
  const root = await resolveThreadRoot(postId);
  if (root === 'gone') {
    // The thread was removed on purpose; never fall back to a top-level comment.
    await finishRecap(postId, day, 'skipped:no-thread');
    return false;
  }
  if (root === null) {
    await queuePendingRecap(postId, day);
    return false;
  }
  const claimed = await claimRecap(postId, day, root);
  if (!claimed) return false;

  // Errors propagate on purpose: the pending lease is kept, and a later run
  // checks Reddit for the recap heading before reclaiming (covers a crash
  // after submitComment succeeded).
  const lines: string[] = [
    `**Yesterday's clash (#${editionFor(day)})**: ${agg.players} players`,
  ];
  const results = battles.map((battle, i) => {
    const winner = winnerOfBattle(battle);
    const stats = agg.battles[i];
    const players = (stats?.backersA ?? 0) + (stats?.backersB ?? 0);
    const crowdA = crowdFor(battle, stats);
    const line = battleRecapLine(battle, winner);
    return { battle, winner, players, crowdA, line };
  });
  lines.push(results.map((result) => result.line).join('\n\n'));

  const upsetIndex = results.findIndex((result) =>
    isUpset(result.crowdA, result.winner, result.players)
  );
  const upset = upsetIndex >= 0 ? results[upsetIndex] : undefined;
  if (upset && upset.winner !== 'draw') {
    const backed = upset.crowdA > 50 ? 'A' : 'B';
    const favoured = backed === 'A' ? upset.battle.a : upset.battle.b;
    const pct = Math.round(backed === 'A' ? upset.crowdA : 100 - upset.crowdA);
    lines.push(
      `**Biggest upset:** ${pct}% of players backed r/${favoured}${earlyNote(upset.players)}, and the numbers said otherwise.`
    );
  }

  const fightIndex = closestSplit(
    results.map((result) => ({ leanA: result.crowdA, players: result.players }))
  );
  const fight = fightIndex === null ? undefined : results[fightIndex];
  if (fight) {
    lines.push(
      `**Closest fight:** r/${fight.battle.a} vs r/${fight.battle.b} split ${Math.round(fight.crowdA)}/${Math.round(100 - fight.crowdA)}${earlyNote(fight.players)}. Defend your side below.`
    );
  }

  const subject = chartSubject(day, battles.map(publicBattle));
  const placed = subject
    ? chartRecapLine(subject, await readChartCounts(postId))
    : null;
  if (placed) lines.push(placed);

  const war = await readWar(3);
  if (war.length > 0)
    lines.push(
      `**Standings:** ${war.map((entry) => `r/${entry.name} ${entry.wins}-${entry.losses}`).join(' · ')}`
    );
  lines.push(
    "Today's clash is up. Pick your sides, then pitch tomorrow's rivalry."
  );

  // The starter prompt is the single pinned root comment. The recap is an
  // unpinned reply to it, so the app adds no second top-level comment.
  if (await redis.get(postDeletedKey(postId))) return false;
  const recapComment = await reddit.submitComment({
    id: root,
    text: lines.join('\n\n'),
  });
  if (!(await finishRecap(postId, day, '1'))) {
    if (await redis.get(postDeletedKey(postId))) await recapComment.delete();
    return false;
  }
  return true;
};

/** Revisit every eligible pending recap as well as yesterday's edition. */
export const announceRecap = async (): Promise<boolean> => {
  const today = gameDayFor(new Date());
  const candidates = new Map<number, string>();
  const pending = await redis.hGetAll(PENDING);
  for (const [rawDay, postId] of Object.entries(pending)) {
    const day = Number(rawDay);
    if (Number.isSafeInteger(day) && day < today && today - day <= 7)
      candidates.set(day, postId);
    else await redis.hDel(PENDING, [rawDay]);
  }
  const yesterday = today - 1;
  if (yesterday >= 0) {
    const postId = await redis.hGet(postForDayKey(yesterday), 'id');
    if (postId) candidates.set(yesterday, postId);
  }
  let announced = false;
  // One finalizing budget for the whole run, however many editions it visits.
  const deadline = Date.now() + FINALIZE_BUDGET_MS;
  for (const [day, postId] of [...candidates.entries()].sort(
    (a, b) => a[0] - b[0]
  )) {
    announced = (await announceOne(postId, day, deadline)) || announced;
  }
  return announced;
};
