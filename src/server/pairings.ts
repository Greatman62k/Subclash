import type { Metric } from '../shared/game';

// Server only. A pairing is a curated matchup of two real, public, SFW
// subreddits. `seed` is the curator's guess at the share of players who will
// back community A (0-100). It stands in for the crowd until real players
// arrive, so it must never be sent to the client. `lore` is the opposite: one
// line about why these two fight, shown to players. It never hints at a stat.
export type Pairing = {
  a: string;
  b: string;
  metric: Metric;
  seed: number;
  lore: string;
};

const p = (
  a: string,
  b: string,
  metric: Metric,
  seed: number,
  lore: string
): Pairing => ({
  a,
  b,
  metric,
  seed,
  lore,
});

// Reddit's eternal rivalries. Every name must be a public SFW subreddit; the
// resolver double-checks through the API and skips any that fail.
export const PAIRINGS: Pairing[] = [
  p(
    'cats',
    'dogs',
    'topScore',
    55,
    'The oldest argument on the internet. Everyone has a side and a photo to prove it.'
  ),
  p(
    'AskReddit',
    'explainlikeimfive',
    'size',
    70,
    "One asks the whole internet anything. The other answers like you're five."
  ),
  p(
    'pcmasterrace',
    'consoles',
    'buzz',
    70,
    'Custom rigs against plug-and-play, and nobody has ever changed their mind.'
  ),
  p(
    'apple',
    'Android',
    'size',
    45,
    'Blue bubbles, green bubbles, and a thousand comment threads about it.'
  ),
  p(
    'movies',
    'television',
    'size',
    60,
    'Two hours in the dark, or twelve episodes on the couch?'
  ),
  p(
    'gaming',
    'pcgaming',
    'size',
    65,
    'The big tent against the PC-only clubhouse.'
  ),
  p(
    'aww',
    'eyebleach',
    'topScore',
    65,
    'Cute as a treat against cute as medicine.'
  ),
  p(
    'memes',
    'dankmemes',
    'size',
    55,
    'Fresh off the template against aged in irony.'
  ),
  p(
    'mildlyinteresting',
    'interestingasfuck',
    'topScore',
    40,
    'Mildly or extremely? How interesting is too interesting?'
  ),
  p(
    'science',
    'askscience',
    'size',
    65,
    'Headlines from the lab against questions for the experts.'
  ),
  p(
    'nottheonion',
    'TheOnion',
    'topScore',
    70,
    'One reports real news that sounds fake. The other makes it up for a living.'
  ),
  p(
    'coffee',
    'tea',
    'size',
    70,
    'Beans against leaves. The morning decision, settled by community.'
  ),
  p('cooking', 'recipes', 'buzz', 60, 'Technique talk against the recipe box.'),
  p(
    'food',
    'MealPrepSunday',
    'topScore',
    40,
    'Everyday plates against the Sunday meal-prep grind.'
  ),
  p(
    'nba',
    'soccer',
    'buzz',
    45,
    'Hardwood against pitch, two very online fanbases.'
  ),
  p('nfl', 'formula1', 'buzz', 60, 'Sunday football against Sunday engines.'),
  p(
    'MadeMeSmile',
    'wholesomememes',
    'topScore',
    50,
    'Two feel-good crowds. Only one gets the crown today.'
  ),
  p(
    'unpopularopinion',
    'AmItheAsshole',
    'buzz',
    35,
    'Hot takes against verdicts. Both come with strong feelings.'
  ),
  p(
    'linux',
    'windows',
    'size',
    55,
    'The terminal people against the Start menu people.'
  ),
  p(
    'vim',
    'emacs',
    'size',
    70,
    'The editor war has outlasted most careers, and it is not over.'
  ),
  p('Python', 'javascript', 'size', 60, 'Indentation against curly braces.'),
  p('rust', 'golang', 'buzz', 65, 'The borrow checker against the goroutine.'),
  p(
    'programming',
    'webdev',
    'size',
    55,
    'The whole craft against the browser-shaped part of it.'
  ),
  p(
    'books',
    'movies',
    'size',
    40,
    'Read it first or watch it first? The eternal adaptation debate.'
  ),
  p(
    'lotr',
    'harrypotter',
    'size',
    35,
    'Middle-earth or Hogwarts? Fandoms rarely agree.'
  ),
  p(
    'StarWars',
    'startrek',
    'size',
    70,
    'Lightsabers against phasers. A convention-floor classic.'
  ),
  p(
    'marvelstudios',
    'DC_Cinematic',
    'buzz',
    75,
    'Two cinematic universes and one endless comparison.'
  ),
  p(
    'anime',
    'manga',
    'size',
    70,
    'Watch it or read it? Same stories, different fandoms.'
  ),
  p(
    'hiphopheads',
    'indieheads',
    'size',
    60,
    'Two music communities with very firm views on album of the year.'
  ),
  p(
    'todayilearned',
    'Damnthatsinteresting',
    'topScore',
    55,
    'Fun facts against jaw-droppers.'
  ),
  p(
    'mildlyinfuriating',
    'CrappyDesign',
    'buzz',
    65,
    'Everyday annoyances against design crimes.'
  ),
  p(
    'oddlysatisfying',
    'BeAmazed',
    'size',
    60,
    'Quiet satisfaction against open-mouthed wonder.'
  ),
  p(
    'technology',
    'Futurology',
    'buzz',
    60,
    'What shipped this week against what might ship someday.'
  ),
  p(
    'CasualConversation',
    'NoStupidQuestions',
    'size',
    30,
    'Friendly chat against fearless asking.'
  ),
  p(
    'ProgrammerHumor',
    'cscareerquestions',
    'topScore',
    75,
    'Jokes about the job against worrying about the job.'
  ),
  p(
    'boardgames',
    'chess',
    'size',
    45,
    'Many games on a table against one game on sixty-four squares.'
  ),
  p(
    'woodworking',
    'DIY',
    'buzz',
    45,
    'Fine joinery against the everything-else workshop.'
  ),
  p(
    'personalfinance',
    'Frugal',
    'size',
    65,
    'Build the plan against skip the purchase.'
  ),
  p('Art', 'photography', 'size', 50, 'Brushes against lenses.'),
  p(
    'space',
    'astronomy',
    'topScore',
    70,
    'Rockets and missions against telescopes and night skies.'
  ),
  p(
    'gardening',
    'houseplants',
    'size',
    55,
    'Outdoor soil against the indoor jungle.'
  ),
  p(
    'camping',
    'hiking',
    'size',
    40,
    'Sleep under the stars or just walk past them?'
  ),
  p('running', 'bodyweightfitness', 'size', 55, 'Miles against reps.'),
  p(
    'tifu',
    'trueoffmychest',
    'topScore',
    55,
    'Confessions, the embarrassing kind against the heartfelt kind.'
  ),
  p(
    'pics',
    'videos',
    'size',
    50,
    'Still against moving, an old argument.'
  ),
  p(
    'funny',
    'Jokes',
    'size',
    80,
    'Memes and clips against the one-line punchline.'
  ),
  p(
    'AmItheAsshole',
    'relationship_advice',
    'buzz',
    55,
    "One rules on who's wrong. The other tells you to leave him."
  ),
  p(
    'LifeProTips',
    'ShittyLifeProTips',
    'topScore',
    60,
    'Advice that is genuinely useful against advice that very much is not.'
  ),
  p(
    'ProgrammerHumor',
    'linuxmemes',
    'buzz',
    65,
    "Semicolon trauma against \"I use Arch, btw\"."
  ),
  p(
    'AskHistorians',
    'history',
    'size',
    35,
    'Sources or removal against a friendly chat about the past.'
  ),
  p(
    'moviedetails',
    'shittymoviedetails',
    'topScore',
    45,
    'Real trivia against trivia that only sounds real.'
  ),
  p(
    'NintendoSwitch',
    'PS5',
    'buzz',
    45,
    'Handheld hybrid against the big black box. Both fanbases bring receipts.'
  ),
  p(
    'pizza',
    'burgers',
    'topScore',
    60,
    'Slice against stack. Dinner has never been more divisive.'
  ),
  p(
    'Baking',
    'Breadit',
    'size',
    70,
    'Cakes and cookies against the sourdough devotees.'
  ),
  p(
    'guitar',
    'piano',
    'topScore',
    60,
    'Strings you pluck against keys you press.'
  ),
  p(
    'puppies',
    'kittens',
    'topScore',
    50,
    'Wobbly paws against tiny whiskers. Nobody walks away unmoved.'
  ),
  p(
    'learnprogramming',
    'learnpython',
    'buzz',
    65,
    'Every language for beginners against the one with the friendly snake.'
  ),
  p(
    'travel',
    'solotravel',
    'buzz',
    70,
    'Anywhere with anyone against anywhere on your own.'
  ),
  p(
    'physics',
    'chemistry',
    'size',
    70,
    'Forces and fields against reactions and flasks.'
  ),
  p(
    'DnD',
    'rpg',
    'size',
    55,
    'The household name of tabletop against the whole wide world of role-playing.'
  ),
  p(
    'Minecraft',
    'Terraria',
    'buzz',
    75,
    'Build the world block by block against dig through it with a sword.'
  ),
  p(
    'leagueoflegends',
    'DotA2',
    'size',
    65,
    'Two lanes-and-towers fandoms with a long and loud rivalry.'
  ),
  p(
    'pokemon',
    'zelda',
    'buzz',
    65,
    'Catch them all against save the kingdom. Again.'
  ),
  p(
    'aquariums',
    'reptiles',
    'size',
    50,
    'Glass tanks full of water against glass tanks full of heat lamps.'
  ),
  p(
    'MechanicalKeyboards',
    'battlestations',
    'buzz',
    45,
    'Switches and keycaps against the entire desk setup.'
  ),
  p(
    'cars',
    'motorcycles',
    'buzz',
    65,
    'Four wheels against two, and each side swears theirs is more fun.'
  ),
  p(
    'tennis',
    'golf',
    'size',
    40,
    'Racquets against clubs, and a very polite crowd in both.'
  ),
  p(
    'baseball',
    'hockey',
    'buzz',
    55,
    'Diamond against rink. A summer ritual against a winter one.'
  ),
  p(
    'Showerthoughts',
    'CrazyIdeas',
    'topScore',
    65,
    'Thoughts that arrive in the shower against ideas that never should.'
  ),
  p(
    'bestof',
    'OutOfTheLoop',
    'size',
    60,
    'The best of the site against the questions about the site.'
  ),
  p(
    'drawing',
    'painting',
    'topScore',
    55,
    'Pencils and pens against brushes and canvas.'
  ),
  p(
    'Fantasy',
    'scifi',
    'buzz',
    50,
    'Dragons against starships. Pick a genre, pick a side.'
  ),
  p(
    'podcasts',
    'audiobooks',
    'size',
    45,
    'Voices in your ears, two ways: the chat show against the full book.'
  ),
  p(
    'AnimalsBeingBros',
    'AnimalsBeingDerps',
    'topScore',
    55,
    'Animals doing kind things against animals doing very silly things.'
  ),
  p(
    'selfhosted',
    'homelab',
    'buzz',
    50,
    'Run the apps yourself against run the whole rack yourself.'
  ),
  p(
    'raspberry_pi',
    'arduino',
    'size',
    75,
    'The little computer against the little controller board.'
  ),
  p(
    'dadjokes',
    'puns',
    'topScore',
    70,
    'Groans from the head of the household against groans from the wordplay club.'
  ),
  p(
    'iphone',
    'GooglePixel',
    'size',
    80,
    'The default phone against the pure-Android pick.'
  ),
  p(
    'Fitness',
    'yoga',
    'size',
    80,
    'Weights and routines against mats and breathing.'
  ),
  p(
    'Music',
    'vinyl',
    'size',
    85,
    'Everything that plays against everything that spins.'
  ),
];
