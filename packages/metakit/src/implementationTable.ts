/**
 * The implementations of custom operations as a reader holds them: a table
 * this copy of the package made, whose entries it made too. A record written
 * by hand, a copy of a table and a table from a second copy of the package
 * answer for nothing (`made.ts`). A table is made by
 * `implementationTableMake.ts`; the code that runs an entry is on the entry
 * (`call`), so a page that only reads a term holds none of it.
 */
import { type Authentic, isAuthentic, made } from './made.js'
import { isRefusal, unmadeOp, unmadePart, unsupported, type ForeignOp } from './nodeOps.js'
import { foreignName } from './foreignNames.js'
import type { ForeignImplementation, ForeignImplementations } from './nodeTree.js'
import { create, freeze, hasOwn } from './platform.js'

/** The table of a reader that was given none. */
export const EMPTY_FOREIGN: Authentic<ForeignImplementations> = /* @__PURE__ */ made(
  'table',
  // cast: a table with no entry; every other is made in `implementationTableMake.ts`.
  /* @__PURE__ */ freeze(/* @__PURE__ */ create(null)) as ForeignImplementations,
)

/** The entry `table` holds under `name`; undefined where it holds none. The table was asked about: `askTable`, or an option read (`optionReads.ts`). */
export const foreignEntry = (
  table: Authentic<ForeignImplementations> | undefined,
  name: string,
): ForeignImplementation | undefined =>
  table !== undefined && hasOwn(table, name) ? table[name] : undefined

/** `table`, once it is found to be one this copy made; throws the refusal that names it and `caller`. */
export const askTable = (
  table: ForeignImplementations | undefined,
  caller: string,
): Authentic<ForeignImplementations> => {
  if (!isAuthentic('table', table)) throw unmadePart(caller, UNMADE_TABLE)
  return table
}

/**
 * What a call of a custom operation answers for argument values, as
 * `Node.applying` says for a core one: every reader that meets one (the
 * evaluator, the judge, partial evaluation, the `reduce` fold, the claim
 * attester) applies it through this, so they agree on its refusals. A refused
 * argument comes back before anything is looked up, even for `nulls: 'own'`.
 * An operation or a table this copy did not make is refused by name, and an
 * operation the table does not hold is `unsupported`.
 */
export const applyForeign = (
  op: ForeignOp,
  args: ReadonlyArray<unknown>,
  table: ForeignImplementations,
): unknown => {
  if (!isAuthentic('op', op)) return unmadeOp(op)
  const refused = args.find(isRefusal)
  if (refused !== undefined) return refused
  const name = foreignName(op)
  if (!isAuthentic('table', table)) return unmadePart(name, UNMADE_TABLE)
  const entry = foreignEntry(table, name)
  return entry === undefined ? unsupported(op) : entry.call(op, args, table)
}

/** How a refusal names a table this copy did not make. */
export const UNMADE_TABLE = 'the table of implementations'
export const UNMADE_POLICY = 'the rewrite policy'
