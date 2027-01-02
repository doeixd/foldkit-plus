/**
 * Whether a value is one a check admits (`valueCheck.ts`), in the process that
 * has the Schema and on a page alike: it imports nothing of Effect, and is told
 * how its caller reads an `Option`, which a page may hold as plain data.
 */
import { onPrototypeChain } from './effectValue.js'
import { denseLayout } from './arrayLayout.js'
import { holds, listPlaces, obeys } from './loweredRules.js'
import { isHeldList } from './loweredTable.js'
import { directShape, type OptionRead, type OwnShape } from './plainOption.js'
import { isObject, every, isArray, listOf, ownNames, setItems, setProto, some } from './platform.js'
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

const matchesPrototype = (at: object, sought: object): true | undefined =>
  at === sought ? true : undefined

/** Whether `value` has `Set.prototype` on its chain, as `instanceof Set` asks, without reading `Set[Symbol.hasInstance]`. */
const isSet = (value: unknown, shape = directShape): value is object => {
  if (!isObject(value)) return false
  const { prototypeOf } = shape
  return onPrototypeChain(prototypeOf(value), setProto, matchesPrototype, prototypeOf) === true
}

type Admitters<Test> = {
  readonly [Tag in CheckOf<Test>['_tag']]: (
    check: Extract<CheckOf<Test>, { readonly _tag: Tag }>,
    value: unknown,
    shape?: OwnShape,
  ) => boolean
}

type TestOf = ((value: unknown) => boolean) | TestAsData

/** Test every matching signature, asking for a value only if a signature takes its key. */
export const admitsIndexed = (
  keys: TestAsData['keys'],
  name: string,
  record: object,
  asks: (check: CheckOf<TestAsData>, value: unknown, shape?: OwnShape) => boolean,
  shape?: OwnShape,
): boolean => {
  for (let each = 0; each < keys.length; each++) {
    const key = keys[each]![0]
    if (key !== null && !asks(key, name)) continue
    const field =
      shape === undefined
        ? (record as Readonly<Record<string, unknown>>)[name]
        : shape.descriptor(record, name)?.value
    if (!asks(keys[each]![1], field, shape)) return false
  }
  return true
}

/**
 * The one check of a value against plain data, where `optionOf` says which values are an `Option`.
 * `unsure` is called where a value is admitted and a test given as data leaves something unasked.
 * With `stillHeld` the checks are of a value once read (`guideOnce.ts`) and are asked of one still as
 * it is held: a set or a keyed list is its list, and a key left out, or an `undefined`, is null.
 */
export const admitsBy = <Test extends TestOf>(
  optionOf: (value: unknown, shape?: OwnShape) => OptionRead | undefined,
  unsure: () => void = () => {},
  stillHeld = false,
): ((check: CheckOf<Test>, value: unknown, shape?: OwnShape) => boolean) => {
  /** A list's elements as Effect's parser walks them (`listPlaces`); a place past the end refuses unless optional. */
  const admitsList = (
    check: ListCheck<Test>,
    value: ReadonlyArray<unknown>,
    shape?: OwnShape,
  ): boolean => {
    const { elements, rest } = check
    const list = shape === undefined ? value : denseLayout(value, shape)
    if (list === undefined) return false
    const { length } = list
    if (rest.length === 0 && length > elements.length) return false
    const places = listPlaces(elements, rest, length)
    for (let index = 0; index < places.end; index++) {
      const place = places.placeAt(index)
      if (index >= length) {
        if (place.optional) continue
        return false
      }
      if (
        !admits(
          place.check,
          shape === undefined ? value[index] : shape.descriptor(value, index)?.value,
          shape,
        )
      )
        return false
    }
    // Length rules must see the same list size as the position checks.
    return every(check.rules, rule => obeys(rule, list))
  }

  const admitsData = ({ of, keys, all }: TestAsData, value: unknown, shape?: OwnShape): boolean => {
    // cast: a check of data is asked by the same admitters, whose `Tested` takes either form of a test
    const asks = admits as (check: CheckOf<TestAsData>, value: unknown, shape?: OwnShape) => boolean
    if (!asks(of, value, shape)) return false
    if (keys.length > 0) {
      if (!isObject(value)) return false
      const names = shape === undefined ? ownNames(value) : shape.ownKeys(value)
      for (let at = 0; at < names.length; at++) {
        const name = names[at]!
        if (typeof name === 'string' && !admitsIndexed(keys, name, value, asks, shape)) return false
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
    Struct: (check, value, shape) => {
      if (check.fields.length === 0) return value !== null && value !== undefined
      return (
        isObject(value) &&
        !isArray(value) &&
        every(check.fields, field => {
          // A union read must admit the same own data its logical walk sees.
          // A whole check without a read shape follows Effect's inherited fields.
          if (shape !== undefined) {
            const part = shape.descriptor(value, field.name)
            if (part !== undefined) return admits(field.check, part.value, shape)
          } else if (holds(value, field.name))
            return admits(field.check, (value as Readonly<Record<string, unknown>>)[field.name])
          return field.optional || (stillHeld && admits(field.check, null))
        })
      )
    },
    List: (check, value, shape) =>
      check.keyed === undefined
        ? isArray(value)
          ? admitsList(check, value, shape)
          : stillHeld &&
            (isSet(value, shape)
              ? admitsList(check, listOf(setItems(value)), shape)
              : isHeldList(value) && admitsList(check, value.toArray(), shape))
        : isHeldList(value) &&
          value.keyField === check.keyed &&
          admitsList(check, value.toArray(), shape),
    Union: (check, value, shape) => some(check.members, member => admits(member, value, shape)),
    Option: (check, value, shape) => {
      const option = optionOf(value, shape)
      return (
        option?.read === 'none' ||
        (option?.read === 'some' && admits(check.value, option.held, shape))
      )
    },
    Set: (check, value, shape) => {
      if (!isSet(value, shape)) return false
      const elements = setItems(value)
      for (let at = 0; at < elements.length; at++)
        if (!admits(check.element, elements[at], shape)) return false
      return true
    },
    Tested: (check, value, shape) => {
      // the test is an own function the check holds, called as itself
      const { test } = check
      if (typeof test === 'function') return test(value)
      return admitsData(test, value, shape)
    },
  }

  const admits = (check: CheckOf<Test>, value: unknown, shape?: OwnShape): boolean =>
    // cast: the entry of a check's own tag takes that check
    (admitters[check._tag] as (check: CheckOf<Test>, value: unknown, shape?: OwnShape) => boolean)(
      check,
      stillHeld && value === undefined ? null : value,
      shape,
    )
  return admits
}
