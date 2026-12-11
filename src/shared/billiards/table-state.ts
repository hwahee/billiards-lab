/**
 * What is on the table — the balls, the sim clock and the collision log —
 * as a pure value that belongs to no room.
 *
 * A room (lab or game) holds one of these as its current layout, but the
 * value itself knows nothing about rooms, players or settings: it can be
 * copied out of one room and loaded into another. The only thing it carries
 * besides the game state is the kind of table it was laid out on, because a
 * pocket-table layout (15 balls + cue) means nothing on a carom table and
 * vice versa. Rooms refuse a table state whose kind does not match their
 * game variant ({@link fitsVariant}).
 */
import { GAME_PRESETS, type BilliardsGameState, type BilliardsVariant } from './game-state';

/**
 * The physical table a layout belongs to. Distinct from the game variant:
 * several games can later share one table (e.g. 3-cushion and 4-ball on the
 * carom table), and they can then share layouts too.
 */
export type TableKind = 'carom' | 'pocket';

export interface TableState {
  table: TableKind;
  game: BilliardsGameState;
}

const TABLE_KIND_OF: Record<BilliardsVariant, TableKind> = {
  carom: 'carom',
  pool: 'pocket',
};

/** The opening rack of `variant`, tagged with its table. */
export function createTableState(variant: BilliardsVariant): TableState {
  return { table: TABLE_KIND_OF[variant], game: GAME_PRESETS[variant].createState() };
}

/** Whether `state` was laid out on the table that `variant` is played on. */
export function fitsVariant(state: TableState, variant: BilliardsVariant): boolean {
  return state.table === TABLE_KIND_OF[variant];
}
