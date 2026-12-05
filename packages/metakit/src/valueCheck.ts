/**
 * What a value must be, written as plain data: the record a transition keeps
 * of its input and supplied Schemas, so a step tests a value with `admits`
 * and reads no Schema (W12 item 41, rule 5). `checkOf` (`checkOf.ts`) reads
 * a Schema into a `Check` once, when the transition is built; this module
 * imports nothing of Effect's Schema.
 */
import { Option } from 'effect'

/**
 * A rule a number, a text or a list obeys, as Effect's Schema identifies it.
 * `Min` and `Max` compare as Effect's `Order.Number` does, NaN below every
 * number: NaN obeys a `Max` and no `Min`. A length counts UTF-16 code units.
 */
export type Rule =
  | { readonly _tag: 'Finite' }
  | { readonly _tag: 'Int' }
  | { readonly _tag: 'Min'; readonly bound: number; readonly exclusive: boolean }
  | { readonly _tag: 'Max'; readonly bound: number; readonly exclusive: boolean }
  | { readonly _tag: 'MinLength'; readonly length: number }
  | { readonly _tag: 'MaxLength'; readonly length: number }
  | { readonly _tag: 'Pattern'; readonly source: string; readonly flags: string }
  | { readonly _tag: 'NoNul' }

/** A value one literal of a Schema can be. */
export type LiteralValue = string | number | boolean | bigint | null | undefined

/** A struct's field: its name, its check, and whether the key may be left out. */
export interface FieldOf<Leaf> {
  readonly name: string
  readonly check: CheckOf<Leaf>
  readonly optional: boolean
}

/** A list's element at a fixed place, and whether it may be left out. */
export interface ElementOf<Leaf> {
  readonly check: CheckOf<Leaf>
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
export interface StructOf<Leaf> {
  readonly _tag: 'Struct'
  readonly fields: ReadonlyArray<FieldOf<Leaf>>
}

/** An array: its fixed `elements`, then `rest` (the first for every element between, the others the last ones), and its length rules. */
export interface ListOf<Leaf> {
  readonly _tag: 'List'
  readonly elements: ReadonlyArray<ElementOf<Leaf>>
  readonly rest: ReadonlyArray<CheckOf<Leaf>>
  readonly rules: ReadonlyArray<Rule>
}

/** A value some member admits. */
export interface UnionOf<Leaf> {
  readonly _tag: 'Union'
  readonly members: ReadonlyArray<CheckOf<Leaf>>
}

/** An Effect `Option`: none, or some of a value `value` admits. */
export interface OptionOf<Leaf> {
  readonly _tag: 'Option'
  readonly value: CheckOf<Leaf>
}

/**
 * What the vocabulary cannot state (a filter with no identity, a class, a
 * declaration other than `Option`, a recursive Schema): the test `Schema.is`
 * made when the transition was built. A function cannot cross the wire, so a
 * check holding one has no `PortableCheck` form.
 */
export interface Tested {
  readonly _tag: 'Tested'
  readonly test: (value: unknown) => boolean
}

/** A check whose leaves may be `Leaf` besides the vocabulary's own. */
export type CheckOf<Leaf> =
  | Anything
  | Literals
  | NumberCheck
  | TextCheck
  | StructOf<Leaf>
  | ListOf<Leaf>
  | UnionOf<Leaf>
  | OptionOf<Leaf>
  | Leaf

/** What a value must be, as a transition records it of a Schema. */
export type Check = CheckOf<Tested>

/** A check of plain data only, with no `Tested`: the form a trusted bundle can carry. */
export type PortableCheck = CheckOf<never>

/** The constructors of a `Check`. */
export const Check = {
  Anything: { _tag: 'Anything' } satisfies Anything,
  Literals: (values: ReadonlyArray<LiteralValue>): Literals => ({ _tag: 'Literals', values }),
  Number: (rules: ReadonlyArray<Rule>): NumberCheck => ({ _tag: 'Number', rules }),
  Text: (rules: ReadonlyArray<Rule>): TextCheck => ({ _tag: 'Text', rules }),
  Struct: <Leaf>(fields: ReadonlyArray<FieldOf<Leaf>>): StructOf<Leaf> => ({
    _tag: 'Struct',
    fields,
  }),
  List: <Leaf>(
    elements: ReadonlyArray<ElementOf<Leaf>>,
    rest: ReadonlyArray<CheckOf<Leaf>>,
    rules: ReadonlyArray<Rule>,
  ): ListOf<Leaf> => ({ _tag: 'List', elements, rest, rules }),
  Union: <Leaf>(members: ReadonlyArray<CheckOf<Leaf>>): UnionOf<Leaf> => ({
    _tag: 'Union',
    members,
  }),
  Option: <Leaf>(value: CheckOf<Leaf>): OptionOf<Leaf> => ({ _tag: 'Option', value }),
  Tested: (test: (value: unknown) => boolean): Tested => ({ _tag: 'Tested', test }),
} as const

/** The constructors of a `Rule`. */
export const Rule = {
  Finite: { _tag: 'Finite' } satisfies Rule,
  Int: { _tag: 'Int' } satisfies Rule,
  Min: (bound: number, exclusive: boolean): Rule => ({ _tag: 'Min', bound, exclusive }),
  Max: (bound: number, exclusive: boolean): Rule => ({ _tag: 'Max', bound, exclusive }),
  MinLength: (length: number): Rule => ({ _tag: 'MinLength', length }),
  MaxLength: (length: number): Rule => ({ _tag: 'MaxLength', length }),
  Pattern: (source: string, flags: string): Rule => ({ _tag: 'Pattern', source, flags }),
  NoNul: { _tag: 'NoNul' } satisfies Rule,
} as const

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

const obeys = (rule: Rule, value: unknown): boolean => {
  switch (rule._tag) {
    case 'Finite':
      return Number.isFinite(value)
    case 'Int':
      return Number.isSafeInteger(value)
    case 'Min':
      return rule.exclusive
        ? order(value as number, rule.bound) === 1
        : order(value as number, rule.bound) !== -1
    case 'Max':
      return rule.exclusive
        ? order(value as number, rule.bound) === -1
        : order(value as number, rule.bound) !== 1
    case 'MinLength':
      return (value as { readonly length: number }).length >= rule.length
    case 'MaxLength':
      return (value as { readonly length: number }).length <= rule.length
    case 'Pattern': {
      const pattern = patternOf(rule)
      pattern.lastIndex = 0
      return pattern.test(value as string)
    }
    case 'NoNul':
      return !(value as string).includes('\u0000')
  }
}

// Effect reads a field named after a member of `Object.prototype` only as an own property.
const prototypeKeys: ReadonlySet<PropertyKey> = new Set<PropertyKey>(
  Reflect.ownKeys(Object.prototype),
).add('__proto__') // state: a fixed set read once, never written

const holds = (record: object, name: string): boolean =>
  prototypeKeys.has(name) ? Object.hasOwn(record, name) : name in record

/** A list's elements as Effect's parser walks them: fixed elements, then `rest[0]` between, then `rest`'s others last; a place past the end refuses unless optional. */
const admitsList = (check: ListOf<Tested>, value: ReadonlyArray<unknown>): boolean => {
  const { elements, rest } = check
  const length = value.length
  if (rest.length === 0 && length > elements.length) return false
  const tail = Math.max(0, rest.length - 1)
  const tailFrom = Math.max(elements.length, length - tail)
  const end = rest.length === 0 ? elements.length : Math.max(length, elements.length + tail)
  for (let index = 0; index < end; index++) {
    const place: ElementOf<Tested> =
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

/**
 * Whether `value` is one `check` admits: the step's only test of its input
 * and supplied values. It agrees with `Schema.is` of the Schema the check was
 * read from (`checkOf`); a test holds that over the corpus's Schemas.
 */
export const admits = (check: Check, value: unknown): boolean => {
  switch (check._tag) {
    case 'Anything':
      return true
    case 'Literals':
      return check.values.some(each => each === value)
    case 'Number':
      return typeof value === 'number' && check.rules.every(rule => obeys(rule, value))
    case 'Text':
      return typeof value === 'string' && check.rules.every(rule => obeys(rule, value))
    case 'Struct':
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
    case 'List':
      return Array.isArray(value) && admitsList(check, value)
    case 'Union':
      return check.members.some(member => admits(member, value))
    case 'Option':
      return Option.isOption(value) && (Option.isNone(value) || admits(check.value, value.value))
    case 'Tested':
      return check.test(value)
  }
}

/** `check` as plain data, or none where it holds a `Tested`: a definition that has no trusted bundle form. */
export const portableCheck = (check: Check): Option.Option<PortableCheck> => {
  const portable = (each: Check): boolean => {
    switch (each._tag) {
      case 'Anything':
      case 'Literals':
      case 'Number':
      case 'Text':
        return true
      case 'Struct':
        return each.fields.every(field => portable(field.check))
      case 'List':
        return each.elements.every(element => portable(element.check)) && each.rest.every(portable)
      case 'Union':
        return each.members.every(portable)
      case 'Option':
        return portable(each.value)
      case 'Tested':
        return false
    }
  }
  // cast: a check that holds no Tested anywhere is a CheckOf<never>, which `portable` has walked
  return portable(check) ? Option.some(check as PortableCheck) : Option.none()
}
