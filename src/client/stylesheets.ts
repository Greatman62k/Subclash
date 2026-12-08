/**
 * The game's stylesheets, in the one order they load. Both entry points
 * (game.tsx and splash.tsx) import this file and nothing else for CSS.
 *
 * ORDER MATTERS. Later rules win at equal specificity. The order is numeric,
 * as the file names suggest:
 *
 *   1. hive.css: the base styles (styles/01 to 09).
 *   2. index.css: Tailwind, then the arena theme (styles/10 to 20), which
 *      therefore overrides the base styles where the two meet.
 *
 * The two files stay separate on purpose: Tailwind processes whatever sits in
 * the same file as `@import 'tailwindcss'`, and moving the base styles in there
 * changes the built CSS (extra `color-mix` fallbacks, moved `@property` rules).
 * Tailwind's own rules sit in cascade layers, so they lose to both files
 * whichever loads first.
 *
 * History: until Dec 2026 these two loaded the other way round (index.css
 * first), so base rules such as `.chip.on` beat the arena theme at equal
 * specificity and flattened its metallic borders. Putting the arena theme last
 * restored those frames on the selected chip, your cell on the alignment chart
 * and the earned badges.
 *
 * Before changing this order again, compare the two builds' computed styles
 * (`render.py --dump-styles`, then `compare-styles.py`) and check every screen:
 * ask, reveal, result, the status screens and the splash.
 */
import './hive.css';
import './index.css';
