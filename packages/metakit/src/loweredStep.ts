/**
 * A lowered step's writes into a state held as plain objects and arrays, the
 * checks a write makes of a union's variant, and the outcomes the step gives
 * for a guard that is not true, a refusal, and a row machine's own step.
 */
import { matchesTag } from './portable.js'
import {
  ABSENT,
  Blocked,
  format,
  isBlocked,
  refusalOf,
  shown,
  tableRows,
  type Answer,
  type Outcome,
  type Why,
} from './loweredBase.js'
import { ill, type Refusal } from './loweredRefusal.js'
import { keyOf } from './loweredRows.js'
import { duplicate, rowKey } from './loweredKey.js'
import {
  asJson,
  asText,
  descriptorOf,
  hasOwn,
  isArray,
  listOf,
  matches,
  put as putAt,
  same,
  sliced,
  some,
} from './platform.js'

const ARRAY_INDEX = /^(0|[1-9]\d*)$/
const deleteOwn = Reflect.deleteProperty // at load: captured so runtime Reflect tampering cannot break key deletion

const store = (
  current: unknown,
  target: ReadonlyArray<string>,
  index: number,
  value: unknown,
): unknown => {
  const key = target[index]!
  const base =
    current !== null && typeof current === 'object' ? (current as Record<string, unknown>) : {}
  // A key the write's plan leaves out (`Absence`) is deleted, as the step's `putAt` deletes it.
  if (value === ABSENT && index === target.length - 1) {
    const next = { ...base }
    deleteOwn(next, key)
    return next
  }
  const child =
    index === target.length - 1
      ? value
      : store(hasOwn(base, key) ? base[key] : undefined, target, index + 1, value)
  if (isArray(current) && matches(ARRAY_INDEX, key) && +key <= current.length) {
    const next = listOf<unknown>(current)
    putAt(next, +key, child)
    return next
  }
  return { ...base, [key]: child }
}

/**
 * `state` with `value` at `target`, copied along the spine, or `state`
 * itself where it holds that value there already; null written onto an
 * absent key leaves it absent, and `ABSENT` (a key the plan leaves out)
 * deletes it; an empty target writes the whole state, as
 * `Machine.states` does entering a state. Throws `Blocked` for a write under
 * a parent that holds no value.
 */
export const put = <State>(state: State, target: ReadonlyArray<string>, value: unknown): State => {
  if (target.length === 0) {
    if (value === ABSENT) throw new Blocked(target, 'cannot be deleted: write the whole value')
    // cast: the whole state written is the state the transition's writes give
    return same(state, value) ? state : (value as State)
  }
  let current: unknown = state
  for (let index = 0; index < target.length - 1; index++) {
    const key = target[index]!
    current =
      current !== null && typeof current === 'object' && hasOwn(current, key)
        ? (current as Record<string, unknown>)[key]
        : undefined
    if (current === null || current === undefined)
      throw new Blocked(
        target,
        `is under "${format(sliced(target, 0, index + 1))}", which holds no value: write the whole value`,
      )
  }
  const last = target[target.length - 1]!
  const owned = current !== null && typeof current === 'object' && hasOwn(current, last)
  if (!owned && (value === null || value === ABSENT)) return state
  if (owned && same((current as Record<string, unknown>)[last], value)) return state
  // cast: a write copies `state`'s own shape with one value replaced
  return store(state, target, 0, value) as State
}

/** The tag the union at `at` holds in `state`, or undefined where the union holds no value. */
const heldTag = (
  state: unknown,
  at: ReadonlyArray<string>,
  tag: string,
): { tag: unknown } | undefined => {
  let current = state
  for (let each = 0; each < at.length; each++) {
    const key = at[each]!
    const rows = tableRows(current)
    if (rows !== undefined) {
      if (!matches(ARRAY_INDEX, key)) return undefined
      const index = +key
      if (index >= rows.length) return undefined
      current = rows[index]
      continue
    }
    if (current === null || typeof current !== 'object' || !hasOwn(current, key)) return undefined
    current = (current as Record<string, unknown>)[key]
  }
  if (current === null || current === undefined) return undefined
  return {
    tag:
      typeof current === 'object' && hasOwn(current, tag)
        ? (current as Record<string, unknown>)[tag]
        : undefined,
  }
}

/** Refuses writing `value` to the tag at `at` where the state holds another variant there. */
export const keepsTag = (
  before: unknown,
  target: ReadonlyArray<string>,
  value: unknown,
  at: ReadonlyArray<string>,
  tag: string,
): void => {
  const held = heldTag(before, at, tag)
  if (held !== undefined && !matchesTag(held.tag, value))
    throw new Blocked(
      target,
      `changes the variant of "${format(at)}" from ${shown(held.tag)} to ${shown(value)}: write the whole value`,
    )
}

/** Refuses a write to a field only the `allowed` variants of the union at `at` declare, where it holds another. */
export const variant = (
  before: unknown,
  target: ReadonlyArray<string>,
  at: ReadonlyArray<string>,
  tag: string,
  allowed: ReadonlyArray<unknown>,
): void => {
  const held = heldTag(before, at, tag)
  if (held === undefined || some(allowed, each => matchesTag(each, held.tag))) return
  let names = ''
  for (let each = 0; each < allowed.length; each++)
    names += `${each === 0 ? '' : ', '}${asJson(allowed[each])}`
  const owners =
    allowed.length === 0
      ? 'a field of no variant'
      : `a field of the variant${allowed.length > 1 ? 's' : ''} ${names} only`
  throw new Blocked(
    target,
    `is ${owners}, and "${format(at)}" holds the variant ${asJson(held.tag)}: write the whole value`,
  )
}

// The step --------------------------------------------------------------

/** What a guard that is not true gives: `Guard` for false or null, and the refusal of anything else. */
export const unguarded = (answer: unknown): Outcome<never, never> =>
  answer === false || answer === null || answer === undefined
    ? { ok: false, why: { _tag: 'Guard', answer: answer ?? null } }
    : {
        ok: false,
        why: { _tag: 'GuardRefused', refusal: ill('transition guard', 'a boolean', answer) },
      }

/** Guard fold for `Machine.each`: finds the single matching row (refusing duplicate keys) and returns its raw guard answer. */
export const eachGuard = (
  elements: ReadonlyArray<unknown> | null,
  keyField: string,
  matches: (row: unknown) => unknown,
  check: (row: unknown) => unknown,
): unknown => {
  if (elements === null) return null
  let matched: unknown
  let count = 0
  let refused: Refusal | undefined
  for (let each = 0; each < elements.length; each++) {
    const row = elements[each]
    let hit: unknown
    try {
      hit = matches(row)
    } catch (error) {
      refused ??= refusalOf(error)
      continue
    }
    if (hit !== true) continue
    if (++count === 1) matched = row
    else throw duplicate(keyField, rowKey(row, keyField))
  }
  if (refused !== undefined) throw refused
  return count === 0 ? false : check(matched)
}

/** What a guard that threw gives: the refusal of a row machine's step where it carries one. */
export const guardRefused = (error: unknown): Outcome<never, never> => {
  const refusal = refusalOf(error)
  return { ok: false, why: refusal.cause ?? { _tag: 'GuardRefused', refusal } }
}

/** What a write, an emitted value or a row machine's step that threw gives. */
export const refused = (error: unknown): Outcome<never, never> => {
  if (isBlocked(error))
    return { ok: false, why: { _tag: 'Unwritable', target: error.target, detail: error.detail } }
  const refusal = refusalOf(error)
  return {
    ok: false,
    why: refusal.cause === undefined ? { _tag: 'Evaluation', refusal } : refusal.cause,
  }
}

/** Throws the refusal of a write whose place the state cannot hold, known when the step was written. */
export const blocked = (target: ReadonlyArray<string>, detail: string): never => {
  throw new Blocked(target, detail)
}

/** The key a fold's pinned test names, or undefined where its value is refused or no key a row may hold. */
export const pin = (value: () => unknown): unknown => {
  try {
    return keyOf(value())
  } catch (error) {
    refusalOf(error)
    return undefined
  }
}

/** What an expression that threw gives. */
export const answerRefused = (error: unknown): Answer<never> => ({
  ok: false,
  refusal: refusalOf(error),
})
/** Why a machine step refuses the message or host options it is given before its arm runs. */
export type MessageWhy = Extract<
  Why,
  { readonly _tag: 'Supplied' | 'Input' | 'UnknownMessage' | 'Unreadable' }
>

/** The arm a machine message names, its input and the host's supplied values, each read once; or why the step is refused. */
type Dispatched<A> =
  | { readonly ok: true; readonly arm: A; readonly input: unknown; readonly supplied: unknown }
  | { readonly ok: false; readonly why: MessageWhy }

const ACCESSOR: unique symbol = Symbol('accessor')

/** `from`'s own property `key` as data: its value, undefined where it has none, `ACCESSOR` for a getter or setter. */
const ownData = (from: object, key: string): unknown => {
  const descriptor = descriptorOf(from, key)
  if (descriptor === undefined) return undefined
  return hasOwn(descriptor, 'value') ? descriptor.value : ACCESSOR
}

const unreadable = (stage: 'Input' | 'Supplied'): MessageWhy => ({
  _tag: 'Unreadable',
  stage,
  at: [],
  kind: 'a value whose reading throws',
})

/**
 * What a machine step reads of a wire `message` and the host's `options`,
 * in this order, each once and by its own data properties, so nothing the
 * caller built is read again: a message carrying `supplied` (own or
 * inherited) is refused as `Supplied`; its `_tag`, which must be a string or
 * number naming an own arm of `table` that `admits`, else `UnknownMessage`
 * (missing, `null`, boolean, symbol, object or getter tags fail with `''`); its
 * `input`; the host's `options.supplied`,
 * never a message's. A read that throws is refused as `Unreadable` at the
 * stage it feeds (`Input` for the message's input, `Supplied` for supplied
 * values), and a getter in their place, or supplied values the options only
 * inherit, as `Input` or `Supplied`.
 */
export const dispatched = <A>(
  table: Readonly<Record<string, A>>,
  message: unknown,
  options: unknown,
  admits: (arm: A) => boolean = () => true,
): Dispatched<A> => {
  const no = (why: MessageWhy): Dispatched<A> => ({ ok: false, why })
  if (message === null || typeof message !== 'object') return no(unknownTag(''))
  try {
    // reads the chain: an inherited `supplied` is refused too
    if ('supplied' in message) return no({ _tag: 'Supplied' })
  } catch {
    return no(unreadable('Supplied'))
  }
  let held: unknown
  try {
    held = ownData(message, '_tag')
  } catch {
    return no(unknownTag(''))
  }
  if (typeof held !== 'string' && typeof held !== 'number') return no(unknownTag(''))
  const tag = typeof held === 'string' ? held : asText(held)
  // tag-check: open — the message comes off the wire, and its tag is looked up in the arm table, not branched on
  if (!hasOwn(table, tag) || !admits(table[tag]!)) return no(unknownTag(tag))
  let input: unknown
  try {
    input = ownData(message, 'input')
  } catch {
    return no(unreadable('Input'))
  }
  if (input === ACCESSOR) return no({ _tag: 'Input' })
  let supplied: unknown
  try {
    if (options !== null && typeof options === 'object') {
      // reads the chain: supplied values the options only inherit, and options that throw when asked, are refused
      const given = 'supplied' in options
      supplied = ownData(options, 'supplied')
      if (given && supplied === undefined && !hasOwn(options, 'supplied')) {
        return no({ _tag: 'Supplied' })
      }
    }
  } catch {
    return no(unreadable('Supplied'))
  }
  if (supplied === ACCESSOR) return no({ _tag: 'Supplied' })
  return { ok: true, arm: table[tag]!, input, supplied }
}

const unknownTag = (tag: string): MessageWhy => ({ _tag: 'UnknownMessage', tag })

/** Steps a lowered machine's arm table by the message and host options `dispatched` reads. */
export const stepMachine = (
  table: Readonly<
    Record<string, (state: unknown, input: unknown, supplied: unknown) => Outcome<unknown, unknown>>
  >,
  state: unknown,
  message: unknown,
  options?: unknown,
): Outcome<unknown, unknown> => {
  const read = dispatched(table, message, options)
  return read.ok ? read.arm(state, read.input, read.supplied) : read
}
