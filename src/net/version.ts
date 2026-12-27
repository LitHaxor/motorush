/**
 * Which race this copy of the game builds from a seed.
 *
 * A room sends its riders a seed and nothing else about the road; every browser
 * builds the rest for itself. Two copies that would build it differently cannot
 * share a room, so each room is stamped with this and refuses anybody else.
 *
 * Raise it by one whenever a seed stops producing the same race - the road, the
 * country, where the trees and traffic stand - or whenever the frames in
 * protocol.ts change shape. tests/unit/version.test.ts fails if you forget.
 * Leave it alone for everything else: raising it splits up everybody who has
 * not reloaded yet.
 *
 * Copies from before there was a version send none at all, and count as 1.
 */
export const GAME_VERSION = 2;

/** The version a room was opened with, allowing for rooms from before the stamp. */
export const versionOf = (room: { version?: number }): number => room.version ?? 1;
