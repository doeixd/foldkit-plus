/**
 * What a value must be, written as plain data: the record a transition keeps
 * of its input and supplied Schemas, so a step tests a value with `admits`
 * and reads no Schema. `checkOf` (`checkOf.ts`) reads
 * a Schema into a `Check` once, when the transition is built; this module
 * imports nothing of Effect's Schema.
 */
import { Data, Option } from 'effect'
import { isHeldList } from './pathStore.js'

/**
 * A rule a number, a text or a list obeys, as Effect's Schema identifies it.
 * `Min` and `Max` compare as Effect's `Order.Number` does, NaN below every
 * number: NaN obeys a `Max` and no `Min`. A length counts UTF-16 code units.
 */
export type Rule = Data.TaggedEnum<{
  Finite: {}
  Int: {}
  Min: { readonly bound: number; readonly exclusive: boolean }
  Max: { readonly bound: number; readonly exclusive: boolean }
  MinLength: { readonly length: number }
  MaxLength: { readonly length: number }
  Pattern: { readonly source: string; readonly flags: string }
  NoNul: {}
}>

/** The constructors, guards and `$match` of a `Rule`. */
export const Rule = Data.taggedEnum<Rule>()

/** A value one literal of a Schema can be. */
export type LiteralValue = string | number | boolean | bigint | null | undefined

/** A struct's field: its name, its check, and whether the key may be left out. */
export interface FieldOf<Test> {
  readonly name: string
  readonly check: CheckOf<Test>
  readonly optional: boolean
}

/** A list's element at a fixed place, and whether it may be left out. */
export interface ElementOf<Test> {
  readonly check: CheckOf<Test>
  readonly optional: boolean
}

/** Every value: `Schema.Unknown`, `Schema.Any`, or a transition with no Schema for it. */
export interface Anything {
  readonly _tag: 'Anything'
}

/** One of a set of values, compared with `===`: literals, `null`, `undefined`, a boolean, an enum. */
export interface Literals {
  readonly _tag: 'Literals'
  readonly values: ReadonlyArray<LiteralValue>
}

/** A number obeying every rule. */
export interface NumberCheck {
  readonly _tag: 'Number'
  readonly rules: ReadonlyArray<Rule>
}

/** A text obeying every rule. */
export interface TextCheck {
  readonly _tag: 'Text'
  readonly rules: ReadonlyArray<Rule>
}

/**
 * A record that is not an array, each field present unless optional and
 * admitted by its check; a key no field names is ignored. With no field, any
 * value but null and undefined, as `Schema.Struct({})` takes.
 */
export interface StructOf<Test> {
  readonly _tag: 'Struct'
  readonly fields: ReadonlyArray<FieldOf<Test>>
}

/**
 * An array: its fixed `elements`, then `rest` (the first for every element between, the others the last ones), and its length rules.
 * With `keyed`, the list of a keyed list (`Arr.keyed`) held by that key field: a `Keyed` of it, and no array.
 */
export interface ListOf<Test> {
  readonly _tag: 'List'
  readonly keyed?: string
  readonly elements: ReadonlyArray<ElementOf<Test>>
  readonly rest: ReadonlyArray<CheckOf<Test>>
  readonly rules: ReadonlyArray<Rule>
}

/** A value some member admits. */
export interface UnionOf<Test> {
  readonly _tag: 'Union'
  readonly members: ReadonlyArray<CheckOf<Test>>
}

/** An Effect `Option`: none, or some of a value `value` admits. */
export interface OptionOf<Test> {
  readonly _tag: 'Option'
  readonly value: CheckOf<Test>
}

/**
 * What the vocabulary cannot state (a filter with no identity, a class, a
 * declaration other than `Option`, a recursive Schema): the test `Schema.is`
 * made when the transition was built. A function cannot cross the wire, so a
 * check holding one has no `PortableCheck` form.
 */
export interface Tested<Test> {
  readonly _tag: 'Tested'
  readonly test: Test
}

/** A check whose `Tested` variant holds a `Test`: a function in a `Check`, nothing in a `PortableCheck`. */
export type CheckOf<Test> =
  | Anything
  | Literals
  | NumberCheck
  | TextCheck
  | StructOf<Test>
  | ListOf<Test>
  | UnionOf<Test>
  | OptionOf<Test>
  | Tested<Test>

interface CheckDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: CheckOf<this['A']>
}

/** The constructors, guards and `$match` of a `Check`. */
export const Check = Data.taggedEnum<CheckDefinition>()

type TestFn = (value: unknown) => boolean

/** What a value must be, as a transition records it of a Schema. */
export type Check = CheckOf<TestFn>

/** A check of plain data only, with no test function: the form a trusted bundle can carry. */
export type PortableCheck = CheckOf<never>

const patterns = new WeakMap<Rule, RegExp>() // state: one compiled RegExp per Pattern rule, weakly held; a second copy only compiles its own

const patternOf = (rule: Extract<Rule, { readonly _tag: 'Pattern' }>): RegExp => {
  let compiled = patterns.get(rule)
  if (compiled === undefined) {
    compiled = new RegExp(rule.source, rule.flags)
    patterns.set(rule, compiled)
  }
  return compiled
}

/** `value` against `bound` as Effect's `Order.Number` orders them, NaN below every number: -1, 0 or 1. */
const order = (value: number, bound: number): number =>
  value === bound ? 0 : Number.isNaN(value) || value < bound ? -1 : 1

// The step's hot path holds its cases at module level, so a test allocates nothing: `$match` would build its cases per call.
const obeysCases: {
  readonly [Tag in Rule['_tag']]: (
    rule: Extract<Rule, { readonly _tag: Tag }>,
    value: unknown,
  ) => boolean
} = {
  Finite: (_, value) => Number.isFinite(value),
  Int: (_, value) => Number.isSafeInteger(value),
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
    return pattern.test(value as string)
  },
  NoNul: (_, value) => !(value as string).includes('\u0000'),
}

const obeys = (rule: Rule, value: unknown): boolean =>
  (obeysCases[rule._tag] as (rule: Rule, value: unknown) => boolean)(rule, value)

// Effect reads a field named after a member of `Object.prototype` only as an own property.
const prototypeKeys: ReadonlySet<PropertyKey> = new Set<PropertyKey>(
  Reflect.ownKeys(Object.prototype),
).add('__proto__') // state: a fixed set read once, never written

const holds = (record: object, name: string): boolean =>
  prototypeKeys.has(name) ? Object.hasOwn(record, name) : name in record

/** A list's elements as Effect's parser walks them: fixed elements, then `rest[0]` between, then `rest`'s others last; a place past the end refuses unless optional. */
const admitsList = (check: ListOf<TestFn>, value: ReadonlyArray<unknown>): boolean => {
  const { elements, rest } = check
  const length = value.length
  if (rest.length === 0 && length > elements.length) return false
  const tail = Math.max(0, rest.length - 1)
  const tailFrom = Math.max(elements.length, length - tail)
  const end = rest.length === 0 ? elements.length : Math.max(length, elements.length + tail)
  for (let index = 0; index < end; index++) {
    const place: ElementOf<TestFn> =
      index < elements.length
        ? elements[index]!
        : { check: rest[index >= tailFrom ? index - tailFrom + 1 : 0]!, optional: false }
    if (index >= length) {
      if (place.optional) continue
      return false
    }
    if (!admits(place.check, value[index])) return false
  }
  return check.rules.every(rule => obeys(rule, value))
}

type Admitters = {
  readonly [Tag in Check['_tag']]: (
    check: Extract<Check, { readonly _tag: Tag }>,
    value: unknown,
  ) => boolean
}

const admitters: Admitters = {
  Anything: () => true,
  Literals: (check, value) => check.values.some(each => each === value),
  Number: (check, value) =>
    typeof value === 'number' && check.rules.every(rule => obeys(rule, value)),
  Text: (check, value) =>
    typeof value === 'string' && check.rules.every(rule => obeys(rule, value)),
  Struct: (check, value) => {
    if (check.fields.length === 0) return value !== null && value !== undefined
    return (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      check.fields.every(field =>
        holds(value, field.name)
          ? admits(field.check, (value as Readonly<Record<string, unknown>>)[field.name])
          : field.optional,
      )
    )
  },
  List: (check, value) =>
    check.keyed === undefined
      ? Array.isArray(value) && admitsList(check, value)
      : isHeldList(value) && value.keyField === check.keyed && admitsList(check, value.toArray()),
  Union: (check, value) => check.members.some(member => admits(member, value)),
  Option: (check, value) =>
    Option.isOption(value) && (Option.isNone(value) || admits(check.value, value.value)),
  Tested: (check, value) => check.test(value),
}

/**
 * Whether `value` is one `check` admits: the step's only test of its input
 * and supplied values. It agrees with `Schema.is` of the Schema the check was
 * read from (`checkOf`); a test holds that over the corpus's Schemas.
 */
export const admits = (check: Check, value: unknown): boolean =>
  (admitters[check._tag] as (check: Check, value: unknown) => boolean)(check, value)

/** `check` as plain data, or none where it holds a `Tested`: a definition that has no trusted bundle form. */
export const portableCheck = (check: Check): Option.Option<PortableCheck> => {
  const portable = (each: Check): boolean =>
    Check.$match(each, {
      Anything: () => true,
      Literals: () => true,
      Number: () => true,
      Text: () => true,
      Struct: ({ fields }) => fields.every(field => portable(field.check)),
      List: ({ elements, rest }) =>
        elements.every(element => portable(element.check)) && rest.every(portable),
      Union: ({ members }) => members.every(portable),
      Option: ({ value }) => portable(value),
      Tested: () => false,
    })
  // cast: a check that holds no Tested anywhere is a CheckOf<never>, which `portable` has walked
  return portable(check) ? Option.some(check as PortableCheck) : Option.none()
}
