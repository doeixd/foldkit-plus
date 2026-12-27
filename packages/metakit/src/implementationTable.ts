/**
 * The implementations of custom operations as a reader holds them: a table
 * this copy of the package made, whose entries it made too. A record written
 * by hand, a copy of a table and a table from a second copy of the package
 * answer for nothing (`made.ts`). A table is made by
 * `implementationTableMake.ts`; the code that runs an entry is on the entry
 * (`call`), so a page that only reads a term holds none of it.
 */
import type { Copying } from './copyWalk.js'
import type { CallFrame } from './foreignFrame.js'
import { type Authentic, isAuthentic, made } from './made.js'
import {
  isRefusal,
  unmadeOp,
  unmadePart,
  unsupported,
  type ForeignOp,
  type Refusal,
} from './nodeOps.js'
import { foreignName } from './foreignNames.js'
import type { ForeignImplementation, ForeignImplementations } from './foreignImplementation.js'
import { create, facts, hasOwn, listOf } from './platform.js'

/** The table of a reader that was given none. */
export const EMPTY_FOREIGN: Authentic<ForeignImplementations> = /* @__PURE__ */ made(
  'table',
  // cast: a table with no entry; every other is made in `implementationTableMake.ts`.
  /* @__PURE__ */ create(null) as ForeignImplementations,
)

/** The entry `table` holds under `name`; undefined where it holds none. The table was asked about: `askTable`, or an option read (`optionReads.ts`). */
export const foreignEntry = (
  table: Authentic<ForeignImplementations> | undefined,
  name: string,
): ForeignImplementation | undefined =>
  table !== undefined && hasOwn(table, name) ? table[name] : undefined

/** What an implementation did that is no answer of its operation: none is given, it threw, or it gave a value outside the declared result. */
export interface ForeignFault {
  /** The operation, as `id@version`. */
  readonly operation: string
  readonly fault: 'missing' | 'threw' | 'ill-typed'
}

/** Only a made table carries the authority to share the current snapshot.
 * A page without implementations never needs to construct a call frame. */
export const invocations = /* @__PURE__ */ facts<
  ForeignImplementations,
  {
    readonly atRead: (reads: Copying) => CallFrame
    readonly watch: ((fault: ForeignFault) => void) | undefined
  }
>() // state: the capabilities of each table die with it

export const frameOf = (
  table: Authentic<ForeignImplementations>,
  reads: Copying,
): CallFrame | undefined => invocations.get(table)?.atRead(reads)

/** Tells whoever watches `table` that a call of `op` met `fault`. */
export const noteFault = (
  table: ForeignImplementations,
  op: ForeignOp,
  fault: ForeignFault['fault'],
): void => invocations.get(table)?.watch?.({ operation: foreignName(op), fault })

/**
 * The implementation `table` holds for `op`, or the refusal of every call of
 * it, noted: it holds none, or one bound to another operation of that name.
 */
export const heldForeign = (
  op: ForeignOp,
  table: Authentic<ForeignImplementations>,
): ForeignImplementation | Refusal => {
  const entry = foreignEntry(table, foreignName(op))
  if (entry === undefined) {
    noteFault(table, op, 'missing')
    return unsupported(op)
  }
  return entry.misbound(op, table) ?? entry
}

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
 * operation the table does not hold is `unsupported`. The answer is a value of a term; for a caller
 * that only passes it on, `asHeld`, it is a reading of what the implementation gave.
 */
export const applyForeign = (
  op: ForeignOp,
  offered: ReadonlyArray<unknown>,
  table: ForeignImplementations,
  frame?: CallFrame,
  asHeld = false,
): unknown => {
  if (!isAuthentic('op', op)) return unmadeOp(op)
  let args: ReadonlyArray<unknown>
  try {
    args = listOf(offered)
  } catch {
    return unsupported(op, 'cannot read the argument list')
  }
  const refused = args.find(isRefusal)
  if (refused !== undefined) return refused
  if (!isAuthentic('table', table)) return unmadePart(foreignName(op), UNMADE_TABLE)
  const held = heldForeign(op, table)
  return isRefusal(held) ? held : held.call(op, args, table, frame, asHeld)
}

/** How a refusal names a table this copy did not make. */
export const UNMADE_TABLE = 'the table of implementations'
export const UNMADE_POLICY = 'the rewrite policy'
