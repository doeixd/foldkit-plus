/**
 * The laws of `any` and `every` that decide either before every element is
 * known: a fact of the two folds, apart from both readers of it (partial
 * evaluation's `partialRows` and the property table in `properties.ts`), so
 * the table imports no reader, and no module a page keeps lists every
 * operator's facts.
 */
import type { Direction } from '../properties.js'

/** What partial evaluation reads of `any` and `every`: the answer that decides each. */
export interface FoldLaws {
  /** One element whose test gives `value` decides the answer, `result`, whatever the others give. */
  readonly absorbing?: { readonly value: boolean; readonly result: unknown }
  /** More elements never give a smaller answer (`up`), or never a larger one (`down`), where neither is refused. */
  readonly monotone: Direction
}

/**
 * `any` and `every` absorb on true and false respectively, stated directly so
 * `partialRows` does not pull `bool.or` and `bool.and` (whose `absorbing` it
 * repeats) onto a page that runs a list fold without them.
 */
export const foldLaws: { readonly any: FoldLaws; readonly every: FoldLaws } = {
  any: { absorbing: { value: true, result: true }, monotone: 'up' },
  every: { absorbing: { value: false, result: false }, monotone: 'down' },
}
