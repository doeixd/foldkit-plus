/**
 * Whether a value obeys one rule of a `Check` (`valueCheck.ts`), and how a
 * list's places are walked: what the step's `admits` and the lowered step's
 * whole check (`loweredWritten.ts`) share. Part of the lowered runtime: it
 * imports only the platform's functions captured at load and the one answer
 * to whether text is portable (`portable.ts`), so a page that runs a lowered
 * step holds it.
 */
import {
  apply,
  concat,
  descriptorOf,
  facts,
  hasOwn,
  create,
  isFiniteNumber,
  isSafeInteger,
  max,
  objectProto,
  ownKeys,
  put,
} from './platform.js'
import { hasNul } from './portable.js'
import type { Rule } from './valueCheck.js'

const patterns = facts<Rule, RegExp>() // state: one compiled RegExp per Pattern rule, weakly held; a second copy only compiles its own

const RegExpOf = RegExp
const regexpExec = /* @__PURE__ */ (() => RegExp.prototype.exec)() // at load

const patternOf = (rule: Extract<Rule, { readonly _tag: 'Pattern' }>): RegExp => {
  let compiled = patterns.get(rule)
  if (compiled === undefined) {
    compiled = new RegExpOf(rule.source, rule.flags)
    patterns.set(rule, compiled)
  }
  return compiled
}

/** `value` against `bound` as Effect's `Order.Number` orders them, NaN below every number: -1, 0 or 1. */
const order = (value: number, bound: number): number =>
  // `value !== value` is NaN alone.
  value === bound ? 0 : value !== value || value < bound ? -1 : 1

// The step's hot path holds its cases at module level, so a test allocates nothing: `$match` would build its cases per call.
const obeysCases: {
  readonly [Tag in Rule['_tag']]: (
    rule: Extract<Rule, { readonly _tag: Tag }>,
    value: unknown,
  ) => boolean
} = {
  Finite: (_, value) => isFiniteNumber(value),
  Int: (_, value) => isSafeInteger(value),
  Min: (rule, value) =>
    rule.exclusive
      ? order(value as number, rule.bound) === 1
      : order(value as number, rule.bound) !== -1,
  Max: (rule, value) =>
    rule.exclusive
      ? order(value as number, rule.bound) === -1
      : order(value as number, rule.bound) !== 1,
  MinLength: (rule, value) => (value as { readonly length: number }).length >= rule.length,
  MaxLength: (rule, value) => (value as { readonly length: number }).length <= rule.length,
  Pattern: (rule, value) => {
    const pattern = patternOf(rule)
    pattern.lastIndex = 0
    // `exec` captured at load: `test` reads `exec` off the pattern's prototype when it runs.
    return apply(regexpExec, pattern, [value]) !== null
  },
  NoNul: (_, value) => !hasNul(value as string),
}

/** Whether `value`, already of the rule's kind, obeys `rule`. */
export const obeys = (rule: Rule, value: unknown): boolean =>
  (obeysCases[rule._tag] as (rule: Rule, value: unknown) => boolean)(rule, value)

// Effect reads a field named after a member of `Object.prototype` only as an own property:
// those names, as the keys of a record of no prototype, so asking one runs nothing inherited.
const prototypeKeys: object = create(null)
const names = concat(ownKeys(objectProto), ['__proto__'])
for (let at = 0; at < names.length; at++) put(prototypeKeys, names[at]!, true)

/** Whether `record` holds the field `name`, as Effect's parser asks. */
export const holds = (record: object, name: PropertyKey): boolean =>
  // reads the chain: Effect's parser asks `in`, so this asks it too
  hasOwn(prototypeKeys, name) ? hasOwn(record, name) : name in record

/** Whether `owner`'s own `key` is an enumerable data property, as a decoded value's present fields are. */
export const isDataField = (owner: object, key: PropertyKey): boolean => {
  const descriptor = descriptorOf(owner, key)
  return descriptor !== undefined && descriptor.enumerable === true && hasOwn(descriptor, 'value')
}

/**
 * Whether `record` holds the declared field `name` only by inheritance,
 * which Effect's parser reads (through a getter, where it is one): asked
 * without reading it, so a check refuses it before it runs.
 */
export const inherited = (record: object, name: PropertyKey): boolean =>
  !hasOwn(record, name) && holds(record, name)

/**
 * The places of a list of `length` items, as Effect's parser walks them:
 * fixed `elements`, then `rest[0]` between, then `rest`'s others last. `at`
 * gives the check of index `index` and whether it may be left out; `end` is
 * the first index past every place a check reads.
 */
export const listPlaces = <C>(
  elements: ReadonlyArray<{ readonly check: C; readonly optional: boolean }>,
  rest: ReadonlyArray<C>,
  length: number,
): {
  readonly end: number
  readonly placeAt: (index: number) => { readonly check: C; readonly optional: boolean }
} => {
  const tail = max(0, rest.length - 1)
  const tailFrom = max(elements.length, length - tail)
  return {
    end: rest.length === 0 ? elements.length : max(length, elements.length + tail),
    placeAt: index =>
      index < elements.length
        ? elements[index]!
        : { check: rest[index >= tailFrom ? index - tailFrom + 1 : 0]!, optional: false },
  }
}
