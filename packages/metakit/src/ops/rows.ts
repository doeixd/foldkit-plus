/**
 * What every fold (`folds.ts`) shares: the elements a `Rows` node folds, read
 * from its source, the answers its body gives for each, and the function
 * each fold combines them with, which evaluation and partial evaluation both
 * call, so the two cannot part.
 */
import { Data, Option } from 'effect'
import * as Node from '../node.js'
import { readable } from '../path.js'
import type { Pin } from '../keyedPin.js'
import { type HeldList, rowsOf } from '../pathStore.js'
import type { ForeignImplementations } from './eval.js'

/** The environment a body reads for one element: `env` with the element under `binder`'s slot. */
export const withEach = (
  env: unknown,
  element: unknown,
  binder: Node.Binder,
): Readonly<Record<PropertyKey, unknown>> =>
  env !== null && typeof env === 'object' && !Array.isArray(env)
    ? { ...(env as Record<PropertyKey, unknown>), [binder.slot]: element }
    : { [binder.slot]: element }

/** The elements a `Rows` node folds, read from its source, or the value it gives without them. */
export type Elements = Data.TaggedEnum<{
  Held: { readonly elements: ReadonlyArray<unknown>; readonly whole: boolean }
  Value: { readonly value: unknown }
  Absent: {}
}>

export const Elements = Data.taggedEnum<Elements>()

/** Where a refusal of `rows` is said to arise. */
export const at = (rows: Node.Rows): string => `rows.${rows.fold.id}`

export const isRecord = (value: unknown): value is Readonly<Record<PropertyKey, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** The `Related` variant of `Node.RowsOver`, narrowed to the fields needed for slot lookup. */
export type RelatedSlotSpec = Pick<
  Extract<Node.RowsOver, { readonly _tag: 'Related' }>,
  'relation' | 'ref' | 'id'
>

/**
 * The property key under which `over`'s related rows are attached on a parent
 * row: the live relation's unique `Symbol` slot when in-process (`ref`), the
 * full 256-bit `RelationId` segment for a wire-decoded node (`id`), or the
 * legacy `<relation>` segment when neither is set.
 */
export const relatedSlotKey = (over: RelatedSlotSpec): PropertyKey =>
  over.ref !== undefined ? over.ref.slot : Node.relatedSegment(over.id ?? over.relation)

/**
 * Look up the raw related-rows slot on `row` for `over`: none when absent or
 * `undefined`. Shared by `elementsOf`, `ops/kind.ts` (`holdsValue`), and
 * `ops/partialRows.ts` so every reader resolves related slots identically.
 */
export const readRelatedSlot = (
  row: Readonly<Record<PropertyKey, unknown>>,
  over: RelatedSlotSpec,
): Option.Option<unknown> => {
  const key = relatedSlotKey(over)
  if (!Object.hasOwn(row, key)) return Option.none()
  const slot = row[key]
  return slot === undefined ? Option.none() : Option.some(slot)
}

/**
 * The elements of `rows` from the value of its source: a list, or the row
 * the related rows point at, which holds them under `relatedSlotKey` as
 * `{ rows, whole }`. A null source gives null; a slot the row lacks is
 * `Absent`, which evaluation reads as null and partial evaluation as unknown.
 * For a partly known environment (`inPart`) a slot missing `rows` or `whole`
 * is `Absent` too: a completion may supply what it lacks.
 */
export const elementsOf = (rows: Node.Rows, source: unknown, inPart = false): Elements => {
  if (Node.isRefusal(source)) return Elements.Value({ value: source })
  const unwrapped = readable(source)
  if (unwrapped === null || unwrapped === undefined) return Elements.Value({ value: null })
  return Node.RowsOver.$match(rows.over, {
    List: () =>
      Option.match(rowsOf(unwrapped), {
        onNone: () => Elements.Value({ value: Node.illTyped(at(rows), 'a list', unwrapped) }),
        onSome: elements => Elements.Held({ elements, whole: true }),
      }),
    Related: related => {
      if (!isRecord(unwrapped)) {
        return Elements.Value({ value: Node.illTyped(at(rows), 'a row', unwrapped) })
      }
      const found = readRelatedSlot(unwrapped, related)
      if (Option.isNone(found)) return Elements.Absent()
      const slot = found.value
      if (inPart && isRecord(slot) && (slot['rows'] === undefined || slot['whole'] === undefined))
        return Elements.Absent()
      const label = Node.relatedSegment(related.id ?? related.relation)
      return isRecord(slot) && Array.isArray(slot['rows']) && typeof slot['whole'] === 'boolean'
        ? Elements.Held({ elements: slot['rows'], whole: slot['whole'] })
        : Elements.Value({
            value: Node.illTyped(at(rows), `{ rows, whole } at "${label}"`, slot),
          })
    },
  })
}

/**
 * The key `rows`'s test pins on `list` and the pin: its value is read by
 * `valueOf` (evaluated, or judged and known), and none where the test pins no
 * key, pins another field, or the value is no key a row may hold. Both
 * evaluation and the judge of a partly known list find the row through it.
 */
export const pinnedAt = (
  rows: Node.Rows,
  list: HeldList,
  valueOf: (node: Node.Node) => Option.Option<unknown>,
): Option.Option<{ readonly pin: Pin; readonly key: unknown }> =>
  Option.flatMap(list.pinOf(rows), pin =>
    pin.field !== list.keyField
      ? Option.none()
      : Option.flatMap(valueOf(pin.value), value =>
          Option.map(list.keyOf(value), key => ({ pin, key })),
        ),
  )

/** What the body gives for element `index`, asked only when the fold needs it. */
export interface Answers {
  readonly where: (index: number) => unknown
  readonly value: (index: number) => unknown
  readonly set: (index: number, field: string) => unknown
}

/** What one fold gives over `elements`, from the body's answers for each. */
export type Combine = (
  rows: Node.Rows,
  elements: ReadonlyArray<unknown>,
  answers: Answers,
  foreign: ForeignImplementations,
) => unknown

/** Whether an element passes: true only where its test is true; a refusal passes on. */
export const passing = (test: unknown): boolean | Node.Refusal => {
  if (Node.isRefusal(test)) return test
  return test === true
}

/** The indices of `elements`, in the order every fold reads them. */
export const indicesOf = (elements: ReadonlyArray<unknown>): ReadonlyArray<number> =>
  elements.map((_, index) => index)

/** Whether element `index` passes `rows`'s test: every element does where it has none. */
export const passesOf =
  (rows: Node.Rows, answers: Answers) =>
  (index: number): boolean | Node.Refusal =>
    Option.isNone(rows.where) ? true : passing(answers.where(index))

/** Canonical key for a `countDistinct` value: `null` if skipped, `Refusal` if invalid, or tagged string. */
export const canonicalDistinctKey = (
  value: unknown,
  where: string,
): string | null | Node.Refusal => {
  if (value === null || value === undefined || Node.isRefusal(value)) return value ?? null
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? `n:${value === 0 ? 0 : value}`
      : new Node.Refusal({ reason: 'non-finite', at: where, detail: `a value is ${value}` })
  }
  if (typeof value === 'string') {
    return Node.holdsNul([value]) ? Node.unportable(where) : `s:${Node.wellFormed(value)}`
  }
  if (typeof value === 'boolean') return value ? 'b:1' : 'b:0'
  return Node.illTyped(where, 'a string, number, or boolean', value)
}

/** The answers of `rows`'s body for each element, by evaluating it with the element under its binder. */
export const answersBy = (
  rows: Node.Rows,
  elements: ReadonlyArray<unknown>,
  env: unknown,
  run: (node: Node.Node, env: unknown) => unknown,
  pinned?: boolean,
): Answers => {
  const envs = new Map<number, unknown>()
  const envOf = (index: number): unknown => {
    let known = envs.get(index)
    if (known === undefined) {
      known = withEach(env, elements[index], rows.binder)
      envs.set(index, known)
    }
    return known
  }
  const sets = new Map(rows.set)
  return {
    where: index =>
      pinned ?? Option.match(rows.where, { onNone: () => true, onSome: n => run(n, envOf(index)) }),
    value: index =>
      Option.match(rows.value, { onNone: () => null, onSome: n => run(n, envOf(index)) }),
    set: (index, field) => run(sets.get(field)!, envOf(index)),
  }
}
