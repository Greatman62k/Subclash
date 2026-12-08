/**
 * Communities offered as suggestions while a player types a pitch. They are the
 * game's own curated rivalries (src/server/pairings.ts), so suggesting one costs
 * no Reddit call and no polling: matching happens on the device as they type.
 */
export const SUGGESTED_COMMUNITIES: readonly string[] = [
  'cats',
  'dogs',
  'AskReddit',
  'explainlikeimfive',
  'pcmasterrace',
  'consoles',
  'apple',
  'Android',
  'movies',
  'television',
  'gaming',
  'pcgaming',
  'aww',
  'eyebleach',
  'memes',
  'dankmemes',
  'mildlyinteresting',
  'interestingasfuck',
  'science',
  'askscience',
  'nottheonion',
  'TheOnion',
  'coffee',
  'tea',
  'cooking',
  'recipes',
  'food',
  'MealPrepSunday',
  'nba',
  'soccer',
  'nfl',
  'formula1',
  'MadeMeSmile',
  'wholesomememes',
  'unpopularopinion',
  'AmItheAsshole',
  'linux',
  'windows',
  'vim',
  'emacs',
  'Python',
  'javascript',
  'rust',
  'golang',
  'programming',
  'webdev',
  'books',
  'lotr',
  'harrypotter',
  'StarWars',
  'startrek',
  'marvelstudios',
  'DC_Cinematic',
  'anime',
  'manga',
  'hiphopheads',
  'indieheads',
  'todayilearned',
  'Damnthatsinteresting',
  'mildlyinfuriating',
  'CrappyDesign',
  'oddlysatisfying',
  'BeAmazed',
  'technology',
  'Futurology',
  'CasualConversation',
  'NoStupidQuestions',
  'ProgrammerHumor',
  'cscareerquestions',
  'boardgames',
  'chess',
  'woodworking',
  'DIY',
  'personalfinance',
  'Frugal',
  'Art',
  'photography',
  'space',
  'astronomy',
  'gardening',
  'houseplants',
  'camping',
  'hiking',
  'running',
  'bodyweightfitness',
  'tifu',
  'trueoffmychest',
  'pics',
  'videos',
  'funny',
  'Jokes',
  'relationship_advice',
  'LifeProTips',
  'ShittyLifeProTips',
  'linuxmemes',
  'AskHistorians',
  'history',
  'moviedetails',
  'shittymoviedetails',
  'NintendoSwitch',
  'PS5',
  'pizza',
  'burgers',
  'Baking',
  'Breadit',
  'guitar',
  'piano',
  'puppies',
  'kittens',
  'learnprogramming',
  'learnpython',
  'travel',
  'solotravel',
  'physics',
  'chemistry',
  'DnD',
  'rpg',
  'Minecraft',
  'Terraria',
  'leagueoflegends',
  'DotA2',
  'pokemon',
  'zelda',
  'aquariums',
  'reptiles',
  'MechanicalKeyboards',
  'battlestations',
  'cars',
  'motorcycles',
  'tennis',
  'golf',
  'baseball',
  'hockey',
  'Showerthoughts',
  'CrazyIdeas',
  'bestof',
  'OutOfTheLoop',
  'drawing',
  'painting',
  'Fantasy',
  'scifi',
  'podcasts',
  'audiobooks',
  'AnimalsBeingBros',
  'AnimalsBeingDerps',
  'selfhosted',
  'homelab',
  'raspberry_pi',
  'arduino',
  'dadjokes',
  'puns',
  'iphone',
  'GooglePixel',
  'Fitness',
  'yoga',
  'Music',
  'vinyl',
];

import type { CommunityReason } from './types';

/** What to tell a player whose community can't be pitched. */
export const communityReasonText = (reason: CommunityReason): string =>
  reason === 'not_found'
    ? "Can't find that community. Check the spelling."
    : reason === 'private'
      ? "Private communities can't fight."
      : "NSFW communities can't fight.";

const bare = (raw: string): string => raw.trim().replace(/^\/?r\//i, '').toLowerCase();

/**
 * Names from `pool` that match what the player has typed so far: prefix matches
 * first, then names that merely contain it. Nothing is offered for an empty
 * query, for a name already typed in full, or for the community already
 * chosen in the other field.
 */
export const suggestCommunities = (
  query: string,
  pool: readonly string[],
  other = '',
  limit = 5
): string[] => {
  const q = bare(query);
  const o = bare(other);
  if (q.length === 0) return [];
  const seen = new Set<string>();
  const unique = pool.filter((name) => {
    const key = name.toLowerCase();
    if (seen.has(key) || key === o) return false;
    seen.add(key);
    return true;
  });
  if (unique.some((name) => name.toLowerCase() === q)) return [];
  const starts = unique.filter((name) => name.toLowerCase().startsWith(q));
  const contains = unique.filter((name) => !name.toLowerCase().startsWith(q) && name.toLowerCase().includes(q));
  return [...starts, ...contains].slice(0, limit);
};
