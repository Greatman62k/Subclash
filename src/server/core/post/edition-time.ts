import { POST_HOUR_UTC, dateForEdition, editionFor } from '../../../shared/game';

/**
 * The earliest moment an edition's post can exist: midnight UTC on the edition's date. The post goes
 * up at POST_HOUR_UTC, so this is hours earlier than it needs to be, which keeps the bound safe.
 */
export const editionNotBeforeMs = (day: number): number => dateForEdition(editionFor(day)).getTime();

/** The moment the edition's post is due: POST_HOUR_UTC on the edition's date. */
export const editionPostTimeMs = (day: number): number => editionNotBeforeMs(day) + POST_HOUR_UTC * 60 * 60 * 1000;
