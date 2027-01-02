/**
 * The form of absence a value keeps when a migration carries it. A read opens
 * every form of absence to `null`, so what a term built says nothing of the
 * form its source held. `migrationCarried.ts` marks the places of a term that
 * are a read of its environment; this walk holds what the term gave at each of
 * them against what is stored where it was read. The interpreter
 * (`migrationStore.ts`) and a lowered page (`loweredCarry.ts`) both run it,
 * so it imports no Effect.
 */
import { isTable } from './loweredTable.js'
import { hasOwn, isArray, listOf, ownNames, put, same } from './platform.js'

const deleteOwn = Reflect.deleteProperty // at load

/** A carried place, by its number. */
interface PlaceMark {
  readonly leaf: number
}

/** What the marked term gave: a carried place, a record with carried places in it (a list as one, by position), or null for a part built anew. */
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
export interface CarriedHolding<Plan, Place extends CarriedPlace<Plan> = CarriedPlace<Plan>> {
  /** What an `Option` holds, a keyed list's rows, or the value itself. */
  readonly open: (value: unknown) => unknown
  readonly inOption: (value: unknown) => unknown
  /** `value`, read at `key` of `holder`, held against what is stored there; `leftOut` where the key is left out. */
  readonly hold: (value: unknown, place: Place, holder: object, key: string) => unknown
  readonly leftOut: unknown
  /** A value of the term as the target stores it, each absence in it written anew. */
  readonly anew: (value: unknown) => unknown
  /** A stored value some place of which was replaced, as the target stores it: its own forms kept. */
  readonly again: (value: unknown) => unknown
}

/** What a record or a list of the term holds under `name`; null where it holds nothing there. */
const partOf = (given: unknown, name: string): unknown =>
  typeof given === 'object' && given !== null && hasOwn(given, name)
    ? (given as Readonly<Record<string, unknown>>)[name]
    : null

const isPlace = (mark: Exclude<CarriedMark, null>): mark is PlaceMark => hasOwn(mark, 'leaf')

/** The opened value `segments` end in, or undefined where nothing on the way holds one. */
const holderOf = (
  env: unknown,
  segments: ReadonlyArray<string>,
  holding: Pick<CarriedHolding<unknown>, 'open'>,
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

/** What the term `gave` at a carried place in the form its source holds, or `built` where no record holds the place. */
const atPlace = <Plan, Place extends CarriedPlace<Plan>>(
  built: unknown,
  gave: unknown,
  mark: PlaceMark,
  places: ReadonlyArray<Place>,
  env: unknown,
  holding: CarriedHolding<Plan, Place>,
): unknown => {
  const place = places[mark.leaf]!
  const { segments } = place
  const holder = holderOf(env, segments, holding)
  return holder === undefined
    ? built
    : holding.hold(gave, place, holder, segments[segments.length - 1]!)
}

/** `built`, stored of what the term `gave`, with each place `mark` names held again. */
const withCarried = <Plan, Place extends CarriedPlace<Plan>>(
  built: unknown,
  gave: unknown,
  mark: CarriedMark,
  places: ReadonlyArray<Place>,
  env: unknown,
  holding: CarriedHolding<Plan, Place>,
): unknown => {
  if (mark === null) return built
  if (isPlace(mark)) return atPlace(built, gave, mark, places, env, holding)
  const record = holding.open(built)
  if (record === null || typeof record !== 'object') return built
  const given = holding.open(gave)
  let next: object | undefined
  const names = ownNames(mark.record)
  for (let at = 0; at < names.length; at++) {
    const name = names[at]!
    const before = hasOwn(record, name)
      ? (record as Readonly<Record<string, unknown>>)[name]
      : holding.leftOut
    const kept = withCarried(before, partOf(given, name), mark.record[name]!, places, env, holding)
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
export const storeCarried = <Plan, Place extends CarriedPlace<Plan>>(
  built: unknown,
  mark: CarriedMark,
  places: ReadonlyArray<Place>,
  env: unknown,
  holding: CarriedHolding<Plan, Place>,
): unknown => {
  // Stored first, so an absence the term wrote and one it carried cannot be taken for each other.
  const stored = holding.anew(built)
  const kept = withCarried(stored, built, mark, places, env, holding)
  // A term that is one read was held where it was read; else the whole is held once more, by its keys.
  return same(kept, stored) || (mark !== null && isPlace(mark)) ? kept : holding.again(kept)
}
