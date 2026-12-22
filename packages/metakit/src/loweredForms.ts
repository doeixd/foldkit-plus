/**
 * The form of absence a value keeps when a migration carries it. A read opens
 * every form of absence to `null`, so what a term built says nothing of the
 * form its source held. `migrationCarried.ts` marks the places of a term that
 * are a read of its environment; this walk holds the value at each of them
 * against what is stored where it was read. The interpreter
 * (`migrationStore.ts`) and a lowered page (`loweredCarry.ts`) both run it,
 * so it imports no Effect.
 */
import { isTable } from './loweredTable.js'
import { hasOwn, isArray, listOf, ownNames, put, same } from './platform.js'

const deleteOwn = Reflect.deleteProperty // at load

/** A carried place, by its number, and the value read there. */
interface PlaceMark {
  readonly leaf: number
  readonly value: unknown
}

/** What the marked term gave: a carried place and the value read there, a record with carried places in it (a list as one, by position), or null for a part built anew. */
export type CarriedMark =
  | PlaceMark
  | { readonly record: Readonly<Record<string, CarriedMark>> }
  | null

/** A place a term carries: where it was read, and the write plan of where it goes. */
export interface CarriedPlace<Plan> {
  readonly segments: ReadonlyArray<string>
  readonly plan: Plan
}

/** How one reader opens and holds a stored value. */
export interface CarriedHolding<Plan> {
  /** What an `Option` holds, a keyed list's rows, or the value itself. */
  readonly open: (value: unknown) => unknown
  readonly inOption: (value: unknown) => unknown
  /** `value` held against what `holder` stores at `key`; `leftOut` where the key is left out. */
  readonly hold: (value: unknown, plan: Plan, holder: object, key: string) => unknown
  readonly leftOut: unknown
  /** A whole value as the target stores it: its own forms kept, a `null` written anew. */
  readonly whole: (value: unknown) => unknown
}

const isPlace = (mark: Exclude<CarriedMark, null>): mark is PlaceMark => hasOwn(mark, 'leaf')

/** The opened value `segments` end in, or undefined where nothing on the way holds one. */
const holderOf = <Plan>(
  env: unknown,
  segments: ReadonlyArray<string>,
  holding: CarriedHolding<Plan>,
): object | undefined => {
  let current = env
  for (let at = 0; at < segments.length - 1; at++) {
    if (current === null || typeof current !== 'object' || !hasOwn(current, segments[at]!)) {
      return undefined
    }
    current = holding.open((current as Readonly<Record<string, unknown>>)[segments[at]!])
  }
  return current === null || typeof current !== 'object' ? undefined : current
}

/** The value read at a carried place in the form its source holds, or `built` where no record holds the place. */
const atPlace = <Plan>(
  built: unknown,
  mark: PlaceMark,
  places: ReadonlyArray<CarriedPlace<Plan>>,
  env: unknown,
  holding: CarriedHolding<Plan>,
): unknown => {
  const { segments, plan } = places[mark.leaf]!
  const holder = holderOf(env, segments, holding)
  return holder === undefined
    ? built
    : holding.hold(mark.value, plan, holder, segments[segments.length - 1]!)
}

const withCarried = <Plan>(
  built: unknown,
  mark: CarriedMark,
  places: ReadonlyArray<CarriedPlace<Plan>>,
  env: unknown,
  holding: CarriedHolding<Plan>,
): unknown => {
  if (mark === null) return built
  if (isPlace(mark)) return atPlace(built, mark, places, env, holding)
  const record = holding.open(built)
  if (record === null || typeof record !== 'object') return built
  let next: object | undefined
  const names = ownNames(mark.record)
  for (let at = 0; at < names.length; at++) {
    const name = names[at]!
    const before = hasOwn(record, name)
      ? (record as Readonly<Record<string, unknown>>)[name]
      : holding.leftOut
    const kept = withCarried(before, mark.record[name]!, places, env, holding)
    if (same(kept, before)) continue
    next ??= isArray(record) ? listOf(record) : { ...record }
    if (kept === holding.leftOut) deleteOwn(next, name)
    else put(next, name, kept)
  }
  if (next === undefined) return built
  // A keyed list's rows are held by key again where the whole value is.
  return record === built || isTable(built) ? next : holding.inOption(next)
}

/** What the target stores of `built`, whose carried places `mark` names. */
export const storeCarried = <Plan>(
  built: unknown,
  mark: CarriedMark,
  places: ReadonlyArray<CarriedPlace<Plan>>,
  env: unknown,
  holding: CarriedHolding<Plan>,
): unknown => {
  // A term that is one read is held against its source once: a `null` it held is not written anew.
  if (mark !== null && isPlace(mark)) {
    return atPlace(holding.whole(built), mark, places, env, holding)
  }
  return holding.whole(withCarried(built, mark, places, env, holding))
}
