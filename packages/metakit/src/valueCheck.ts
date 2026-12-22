/**
 * What a value must be, written as plain data: the record a transition keeps
 * of its input and supplied Schemas, so a step tests a value with `admits`
 * and reads no Schema. `checkOf` (`checkOf.ts`) reads
 * a Schema into a `Check` once, when the transition is built; this module
 * imports nothing of Effect's Schema.
 */
import { Data, Option } from 'effect'
import { isEffectOption } from './effectValue.js'
import { holds, listPlaces, obeys } from './loweredRules.js'
import { isHeldList } from './pathStore.js'
import { every, isArray, protoOf, setItems, setProto, some } from './platform.js'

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
interface NumberCheck {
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
interface StructOf<Test> {
  readonly _tag: 'Struct'
  readonly fields: ReadonlyArray<FieldOf<Test>>
}

/**
 * An array: its fixed `elements`, then `rest` (the first for every element between, the others the last ones), and its length rules.
 * With `keyed`, the list of a keyed list (`Arr.keyed`) held by that key field: a `Keyed` of it, and no array,
 * whose rows hold distinct keys. With `selected` too, the key is a `Key.by` selection, which `keyed`
 * names by its shape and only the declaration's codec reads.
 */
interface ListOf<Test> {
  readonly _tag: 'List'
  readonly keyed?: string
  readonly selected?: true
  readonly elements: ReadonlyArray<ElementOf<Test>>
  readonly rest: ReadonlyArray<CheckOf<Test>>
  readonly rules: ReadonlyArray<Rule>
}

/** A value some member admits. */
interface UnionOf<Test> {
  readonly _tag: 'Union'
  readonly members: ReadonlyArray<CheckOf<Test>>
}

/** An Effect `Option`: none, or some of a value `value` admits. */
interface OptionOf<Test> {
  readonly _tag: 'Option'
  readonly value: CheckOf<Test>
}

/** A set declared with `Sets.of`: a JavaScript `Set` each of whose elements `element` admits. */
export interface SetOf<Test> {
  readonly _tag: 'Set'
  readonly element: CheckOf<Test>
}

/**
 * What the vocabulary cannot state (a filter with no identity, a class, a
 * declaration other than `Option`, a keyed list or a declared set, a
 * recursive Schema): the test `Schema.is` made when the transition was built. A function cannot cross the wire, so a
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
  | SetOf<Test>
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

/** A list's elements as Effect's parser walks them (`listPlaces`); a place past the end refuses unless optional. */
const admitsList = (check: ListOf<TestFn>, value: ReadonlyArray<unknown>): boolean => {
  const { elements, rest } = check
  const length = value.length
  if (rest.length === 0 && length > elements.length) return false
  const places = listPlaces(elements, rest, length)
  for (let index = 0; index < places.end; index++) {
    const place = places.placeAt(index)
    if (index >= length) {
      if (place.optional) continue
      return false
    }
    if (!admits(place.check, value[index])) return false
  }
  return every(check.rules, rule => obeys(rule, value))
}

/** Whether `value` has `Set.prototype` on its chain, as `instanceof Set` asks, without reading `Set[Symbol.hasInstance]`. */
const isSet = (value: unknown): value is object => {
  if (typeof value !== 'object' || value === null) return false
  for (let proto = protoOf(value); proto !== null; proto = protoOf(proto))
    if (proto === setProto) return true
  return false
}

type Admitters = {
  readonly [Tag in Check['_tag']]: (
    check: Extract<Check, { readonly _tag: Tag }>,
    value: unknown,
  ) => boolean
}

const admitters: Admitters = {
  Anything: () => true,
  Literals: (check, value) => some(check.values, each => each === value),
  Number: (check, value) =>
    typeof value === 'number' && every(check.rules, rule => obeys(rule, value)),
  Text: (check, value) =>
    typeof value === 'string' && every(check.rules, rule => obeys(rule, value)),
  Struct: (check, value) => {
    if (check.fields.length === 0) return value !== null && value !== undefined
    return (
      typeof value === 'object' &&
      value !== null &&
      !isArray(value) &&
      every(check.fields, field =>
        holds(value, field.name)
          ? admits(field.check, (value as Readonly<Record<string, unknown>>)[field.name])
          : field.optional,
      )
    )
  },
  List: (check, value) =>
    check.keyed === undefined
      ? isArray(value) && admitsList(check, value)
      : isHeldList(value) && value.keyField === check.keyed && admitsList(check, value.toArray()),
  Union: (check, value) => some(check.members, member => admits(member, value)),
  Option: (check, value) =>
    isEffectOption(value) && (Option.isNone(value) || admits(check.value, value.value)),
  Set: (check, value) => {
    if (!isSet(value)) return false
    const elements = setItems(value)
    for (let at = 0; at < elements.length; at++)
      if (!admits(check.element, elements[at])) return false
    return true
  },
  Tested: (check, value) => {
    // the test is an own function the check holds, called as itself
    const test = check.test
    return test(value)
  },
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
      Struct: ({ fields }) => every(fields, field => portable(field.check)),
      List: ({ elements, rest }) =>
        every(elements, element => portable(element.check)) && every(rest, portable),
      Union: ({ members }) => every(members, portable),
      Option: ({ value }) => portable(value),
      Set: ({ element }) => portable(element),
      Tested: () => false,
    })
  // cast: a check that holds no Tested anywhere is a CheckOf<never>, which `portable` has walked
  return portable(check) ? Option.some(check as PortableCheck) : Option.none()
}
