/** How a custom operation is named, and the lists and tables a reader keys by that name. */
import type { ForeignOp } from './nodeOps.js'

// Captured here, not from `platform.ts`, which a page reading terms keeps off. A member read may run
// a getter, so a bundler keeps a bare one on a page that uses none: each is the answer of a pure call.

const reflectApply = Reflect.apply // at load
const SetOf = Set // at load
const setHas = /* @__PURE__ */ (() => Set.prototype.has)() // at load
const setAdd = /* @__PURE__ */ (() => Set.prototype.add)() // at load
const MapOf = Map // at load
const mapHas = /* @__PURE__ */ (() => Map.prototype.has)() // at load
const mapSet = /* @__PURE__ */ (() => Map.prototype.set)() // at load

/** The prefixes of the core operators' ids, which a foreign operation may not take. */
export const RESERVED_PREFIXES = [
  'bool.',
  'eq.',
  'null.',
  'ord.',
  'num.',
  'time.',
  'str.',
  'arr.',
  'set.',
  'rec.',
  'rows.',
] as const

/**
 * A foreign operation's name in every reader's table of implementations:
 * `id@version`, so two versions of one operation are two entries.
 */
export const foreignName = (op: Pick<ForeignOp, 'id' | 'version'>): string =>
  `${op.id}@${op.version}`

/** The names of `ops`, as `isForeignAllowed` tests them. */
export const foreignAllowlist = (
  ops: ReadonlyArray<Pick<ForeignOp, 'id' | 'version'>>,
): ReadonlySet<string> => {
  const names = new SetOf<string>()
  for (let at = 0, length = ops.length; at < length; at++)
    reflectApply(setAdd, names, [foreignName(ops[at]!)])
  return names
}

/**
 * An operation as `Operation.define` returns it, named by the descriptor it
 * holds: what a table of `[operation, value]` pairs names each entry by. Only
 * the name is read, so a generic operation is named by its id and version.
 */
export interface ForeignOperation {
  readonly descriptor: Pick<ForeignOp, 'id' | 'version'>
}

/**
 * The entries of a list of `[operation, value]` pairs by `id@version`.
 * An operation listed twice throws, naming `table`.
 */
export const foreignTable = <V>(
  pairs: ReadonlyArray<readonly [ForeignOperation, V]>,
  table: string,
): ReadonlyMap<string, V> => {
  const entries = new MapOf<string, V>()
  for (let at = 0, length = pairs.length; at < length; at++) {
    const pair = pairs[at]!
    const name = foreignName(pair[0].descriptor)
    if (reflectApply(mapHas, entries, [name])) {
      throw new Error(`[metakit] ${table}: ${name} is listed twice; list each operation once.`)
    }
    reflectApply(mapSet, entries, [name, pair[1]])
  }
  return entries
}

/**
 * Whether a foreign operation's `id@version` name is permitted by `allowlist`.
 * Matches exact `id@version` names; `undefined` permits every operation.
 */
export const isForeignAllowed = (
  name: string,
  allowlist: ReadonlySet<string> | undefined,
): boolean => allowlist === undefined || reflectApply(setHas, allowlist, [name])
