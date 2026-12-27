/**
 * Whether a value is one a check admits (`valueCheck.ts`), in the process that
 * has the Schema and on a page alike: it imports nothing of Effect, and is told
 * how its caller reads an `Option`, which a page may hold as plain data.
 */
import { holds, listPlaces, obeys } from './loweredRules.js'
import { isHeldList } from './loweredTable.js'
import type { OptionRead } from './plainOption.js'
import { every, isArray, listOf, ownNames, protoOf, setItems, setProto, some } from './platform.js'
import type { CheckOf, PortableCheck } from './valueCheck.js'

/**
 * What a page is told of a test only a function answers: all of it that is data. It holds of every
 * value the test takes, and where `all` is false perhaps of others.
 */
export interface TestAsData {
  readonly of: CheckOf<TestAsData>
  /** What each key of a record holds, by the index signatures it falls under; every key where the first is null. */
  readonly keys: ReadonlyArray<readonly [PortableCheck | null, CheckOf<TestAsData>]>
  readonly all: boolean
}

type ListCheck<Test> = Extract<CheckOf<Test>, { readonly _tag: 'List' }>

/** Whether `value` has `Set.prototype` on its chain, as `instanceof Set` asks, without reading `Set[Symbol.hasInstance]`. */
const isSet = (value: unknown): value is object => {
  if (typeof value !== 'object' || value === null) return false
  for (let proto = protoOf(value); proto !== null; proto = protoOf(proto))
    if (proto === setProto) return true
  return false
}

type Admitters<Test> = {
  readonly [Tag in CheckOf<Test>['_tag']]: (
    check: Extract<CheckOf<Test>, { readonly _tag: Tag }>,
    value: unknown,
  ) => boolean
}

type TestOf = ((value: unknown) => boolean) | TestAsData

/**
 * The one check of a value against plain data, where `optionOf` says which values are an `Option`.
 * `unsure` is called where a value is admitted and a test given as data leaves something unasked.
 * With `stillHeld` the checks are of a value once read (`guideOnce.ts`) and are asked of one still as
 * it is held: a set or a keyed list is its list, and a key left out, or an `undefined`, is null.
 */
export const admitsBy = <Test extends TestOf>(
  optionOf: (value: unknown) => OptionRead | undefined,
  unsure: () => void = () => {},
  stillHeld = false,
): ((check: CheckOf<Test>, value: unknown) => boolean) => {
  /** A list's elements as Effect's parser walks them (`listPlaces`); a place past the end refuses unless optional. */
  const admitsList = (check: ListCheck<Test>, value: ReadonlyArray<unknown>): boolean => {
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

  const admitsData = ({ of, keys, all }: TestAsData, value: unknown): boolean => {
    // cast: a check of data is asked by the same admitters, whose `Tested` takes either form of a test
    const asks = admits as (check: CheckOf<TestAsData>, value: unknown) => boolean
    if (!asks(of, value)) return false
    if (keys.length > 0) {
      if (typeof value !== 'object' || value === null) return false
      const names = ownNames(value)
      for (let at = 0; at < names.length; at++)
        for (let each = 0; each < keys.length; each++) {
          const key = keys[each]![0]
          if (key === null || asks(key, names[at]))
            if (!asks(keys[each]![1], (value as Readonly<Record<string, unknown>>)[names[at]!]))
              return false
        }
    }
    if (!all) unsure()
    return true
  }

  const admitters: Admitters<Test> = {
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
            : field.optional || (stillHeld && admits(field.check, null)),
        )
      )
    },
    List: (check, value) =>
      check.keyed === undefined
        ? isArray(value)
          ? admitsList(check, value)
          : stillHeld &&
            (isSet(value)
              ? admitsList(check, listOf(setItems(value)))
              : isHeldList(value) && admitsList(check, value.toArray()))
        : isHeldList(value) && value.keyField === check.keyed && admitsList(check, value.toArray()),
    Union: (check, value) => some(check.members, member => admits(member, value)),
    Option: (check, value) => {
      const option = optionOf(value)
      return (
        option?.read === 'none' || (option?.read === 'some' && admits(check.value, option.held))
      )
    },
    Set: (check, value) => {
      if (!isSet(value)) return false
      const elements = setItems(value)
      for (let at = 0; at < elements.length; at++)
        if (!admits(check.element, elements[at])) return false
      return true
    },
    Tested: (check, value) => {
      // the test is an own function the check holds, called as itself
      const { test } = check
      if (typeof test === 'function') return test(value)
      return admitsData(test, value)
    },
  }

  const admits = (check: CheckOf<Test>, value: unknown): boolean =>
    // cast: the entry of a check's own tag takes that check
    (admitters[check._tag] as (check: CheckOf<Test>, value: unknown) => boolean)(
      check,
      stillHeld && value === undefined ? null : value,
    )
  return admits
}
