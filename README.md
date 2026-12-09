# SubClash

**Pick the winner. Then guess how the crowd will vote.**

SubClash is a one-minute daily game for Reddit. Each day a new post sets three real subreddits against each other in head-to-head battles ("Whose #1 post of the week has the higher score?"). You call the winner, then slide to guess what share of other players will back the first side. Nobody has to be online at the same time: the crowd is everyone who played that day, and the real numbers come from Reddit itself.

The fun is in the argument afterwards. Hand-picked battles come with a line of rivalry lore (cats vs dogs, PC vs console), and the result screen turns straight into a conversation: defend your picks with a one-line hot take, place the day's community on an alignment chart, read what other players said, or pitch a rivalry of your own for a future day.

## How to play (about a minute)

1. Open the daily SubClash post and tap **Pick your side**.
2. In each of the three battles, tap the community you think wins on the stat shown, then slide to guess the crowd's split.
3. Lock in all three and watch the reveal: the real numbers, then how the crowd actually voted.

A new post goes up every day at 14:00 UTC with fresh battles. The previous one then becomes an archive, so there is always one live edition and a reason to return tomorrow.

## Sound

A looping background track and short sound effects play after your first tap. Sound is on by default and the speaker button in the header turns it all off (your choice is remembered on that device). Nothing plays before you tap, and nothing plays while the post is in the background.

Music: "Dark Forest" by McFunkypants, from chosic.com, which is free to use without attribution.

## Scoring

Each battle is worth up to 100: 40 for calling the winner and 60 for reading the crowd (the closer your guess, the more you get, and nothing once you are 50 points off). A day is worth up to 300. From the 2026-12-08 edition the last battle is the **Showdown** and is worth double, so those days are worth up to 400. Earlier editions keep their old scoring. Crowd points stay provisional until the day's post closes, because more players can still join. Once a day closes you can see how many players your total beat, from counts of totals only.

The stats come from Reddit, read when the post is created: top post score of the week, comments across a community's ten top posts of the week, and member count.

## Streaks, XP and the alignment chart

- **Streak:** play on consecutive days to build one.
- **XP and rank:** each day earns your points plus a streak bonus (10 per streak day after the first, up to 60) plus 50 for a perfect day. XP raises your rank from Rookie to Legend.
- **Alignment chart:** place the day's community on a 3x3 grid (for example Lawful to Chaotic, Wholesome to Unhinged). There is no right answer and it never affects your score.
- **Personal bests** are kept across days.

## Everything beyond playing is optional

None of these are needed to play or to see your score:

- **Post my result.** You see the exact comment first, can add a one-line take (up to 140 characters), and then choose to post it.
- **Subscribe** to the community running the game.
- **Pitch a rivalry** for a future day. Pick two public, safe-for-work subreddits and what to judge them on.
- **Share** a result card.

If Reddit has not yet enabled posting on your behalf for this app, the app copies the text so you can paste it into the comments yourself.

## Where battles come from

Each day mixes three kinds of battle: hand-picked rivalries, one face-off found on Reddit's front page (r/popular) that day, and community pitches that a moderator has approved.

SubClash only shows public numbers about the communities. Hand-picked rivalries also show the title of each community's top post, with a link. Pitched and front-page battles never show post titles, only the numbers.

## Comments and the pinned thread

SubClash pins one starter comment on each daily post. It never gives away the results. The comments the app adds around it follow a fixed pattern:

- Results that players choose to post go underneath it as replies.
- The recap after a day closes is also a reply there, and is not pinned.
- Pitches are separate top-level comments on the post, so moderators can find them to approve.

The "What people are saying" section in the game shows posts from that thread. It only includes results that players posted through the game, so ordinary comments, pitches and anything containing a link are left out.

## For moderators

**Setup.** Install SubClash in your subreddit. There is nothing to configure. The first post appears on install, and a new one follows every day at 14:00 UTC.

**Menu.** The subreddit menu has two moderator-only items:

- *Create a SubClash post* makes a test edition. Test editions do not count toward the real records, and their data expires after 30 days.
- *Show today's stats* shows play, share and pitch counts for today.

**Pitches.** A pitch cannot enter a game until a moderator replies to it with `!approve`. Replying `!reject` blocks it. If you delete a pitch comment, or the daily post it came from, any game built from it is removed as well.

## Data and privacy

SubClash does not contact any outside services. It stores your Reddit username along with your picks, streak, personal bests, XP and two pitch counts (how many pitches you sent and how many were picked; numbers only, not a list of your pitches). This is used only to score your day and show your progress, and it expires within 30 days. Anonymous totals, such as how the crowd split, are kept for up to 180 days. The app does not store Reddit account IDs.

SubClash also reports anonymous gameplay milestones to Reddit's Journeys analytics: the game loaded, you started, each battle you lock in, whether the how-to-play guide was shown and whether it was skipped or finished (sent with your first lock, never on its own), and that you finished with your points total. The events carry no username or text, though Reddit adds its own standard details to events it receives. The Privacy Policy has the full list.

When a post or comment is deleted on Reddit, the app removes the related data it holds. The app has no automatic trigger for account deletion, so the 30-day expiry is how personal records are cleared in that case.

Read the full [Privacy Policy](https://github.com/Greatman62k/Subclash/blob/main/docs/PRIVACY.md) and [Terms of Use](https://github.com/Greatman62k/Subclash/blob/main/docs/TERMS.md).

## Problems?

Use "Report an issue" at the bottom of the game. It opens a Reddit message to the developer, u/Low_Iron_1608.

