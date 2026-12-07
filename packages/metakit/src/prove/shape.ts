import { Option, Schema, SchemaAST } from 'effect'
import type { Slice } from '../abstract/check.js'
import { absentForms, type Absent } from '../abstract/readers.js'
import { absenceOf } from '../absence.js'
import * as Node from '../node.js'
import { isFiniteNumber, isInteger } from '../schemaAdmits.js'
import { NumericCheck, readNumericCheck, readTextCheck, TextCheck } from '../schemaNumericChecks.js'
import { textChecksOf, type TextChecks } from '../ops/textChecks.js'
import * as Path from '../path.js'
import { taggedUnion } from '../variantWrite.js'

/** What a Schema says of each path. */
export type Sort = 'int' | 'real' | 'bool' | 'text' | 'struct' | 'other'

export interface PathInfo {
  readonly segments: ReadonlyArray<string>
  readonly sort: Sort
  readonly ast: SchemaAST.AST
  /** The flags any of which makes a read of this path null: its ancestors' and its own. */
  readonly flags: ReadonlyArray<string>
  /**
   * What a write of null here leaves (`writeAt`): `fits` where the Schema takes
   * null or stores an `Option`; `whereAbsent` on an optional key that takes
   * neither null nor undefined, where null written onto an absent key leaves
   * it out and onto a held one stays and is refused; `refused` otherwise.
   */
  readonly nullWrite: NullWrite
  /** The ways the field itself, not a parent, holds no value. */
  readonly absent: Absent
  readonly literals: ReadonlyArray<string | number | boolean>
  /** Inclusive bounds and exclusive ones, each the tightest declared. */
  readonly min: Option.Option<number>
  readonly max: Option.Option<number>
  readonly exclusiveMin: Option.Option<number>
  readonly exclusiveMax: Option.Option<number>
  /** A number whose Schema accepts NaN, which has no order. */
  readonly nan: boolean
  /** A number whose Schema rejects NaN, +Infinity, and -Infinity (`Schema.Finite` / bounded). */
  readonly finite: boolean
  /** What the checks on text ask of it (none for any other sort); `nulFree` of `Text.schema`. */
  readonly text: TextChecks
  /** The declaration of a list the state holds as a `Keyed` (`Arr.keyed`) or set (`ReadonlySet`, `HashSet`), whose list `ast` is. */
  readonly held?: SchemaAST.AST
  /** True when the list holds distinct elements (a declared `ReadonlySet` or `HashSet`). */
  readonly distinct?: boolean
  /** True when the Schema stores this field as an Effect `Option`. */
  readonly isOption?: boolean
  /** Element kind when this path is a scalar array (`Schema.Array(Int | Text | Literals)`). */
  readonly setElement?: 'int' | 'text'
  /** True when every element admitted by the array's element Schema is guaranteed finite & NUL-free. */
  readonly setValid?: boolean
  /** Exact literal elements when the array's element Schema is a finite literal union. */
  readonly setLiterals?: ReadonlyArray<string | number>
  /** A list whose Schema bounds its length (`BoundedList`): the solver holds an element at each position. */
  readonly positions?: BoundedList
  /** The bounded list this path is an element of, or lies inside an element of, and at which index. */
  readonly element?: ListElement
}

/**
 * A list whose Schema bounds its length to at most `MAX_POSITIONS`: a tuple,
 * or an array whose `isMaxLength` (or `isBetweenLength`) says so. Its length
 * lies in `min..max`, and position `i` is the path `<list>.<i>`, read by the
 * Schema of that position (a tuple's own, or the rest's).
 */
export interface BoundedList {
  readonly min: number
  readonly max: number
  /** Position-absence flags for optional positions (`min <= index < max`): true iff `count <= index`. */
  readonly positionFlags: ReadonlyArray<readonly [index: number, flag: string]>
}

export interface ListElement {
  readonly list: string
  readonly index: number
}

/** The most positions the solver holds for one list; a longer bound is left as an unbounded list. */
export const MAX_POSITIONS = 64

/** The position `index` of the list whose path is `segments`. */
export const positionSegments = (
  segments: ReadonlyArray<string>,
  index: number,
): ReadonlyArray<string> => [...segments, String(index)]

/** What the checks on a list say of its length: the tightest least and greatest. */
const lengthChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>>,
  into: { min: number; max: number },
): void => {
  for (const check of checks) {
    const text = readTextCheck(check)
    if (Option.isSome(text) && TextCheck.$is('Length')(text.value)) {
      if (Option.isSome(text.value.min)) into.min = Math.max(into.min, text.value.min.value)
      if (Option.isSome(text.value.max)) into.max = Math.min(into.max, text.value.max.value)
    }
    if (check._tag === 'FilterGroup') lengthChecks(check.checks, into)
  }
}

/**
 * The bounds of a list's length, where its Schema gives a greatest one of at
 * most `MAX_POSITIONS`: a tuple's is its positions, a rest's its checks'. A
 * list with elements after its rest is not read.
 */
const listBounds = (
  list: SchemaAST.Arrays,
  segments: ReadonlyArray<string>,
  trackPositions: boolean,
): Option.Option<BoundedList> => {
  if (list.rest.length > 1) return Option.none()
  const required = list.elements.filter(element => !SchemaAST.isOptional(element)).length
  const into = { min: required, max: list.rest.length === 0 ? list.elements.length : Infinity }
  lengthChecks(list.checks ?? [], into)
  if (into.max > MAX_POSITIONS) return Option.none()
  const positionFlags: Array<readonly [index: number, flag: string]> = []
  if (trackPositions) {
    for (let index = into.min; index < into.max; index++) {
      positionFlags.push([index, `pos:${Path.format(positionSegments(segments, index))}`])
    }
  }
  return Option.some({ ...into, positionFlags })
}

/** A list with no length bound held as one row that may be absent (`Shape.perRow`). */
const oneRow = (segments: ReadonlyArray<string>): Option.Option<BoundedList> =>
  Option.some({
    min: 0,
    max: 1,
    positionFlags: [[0, `pos:${Path.format(positionSegments(segments, 0))}`]],
  })

export type NullWrite = 'fits' | 'whereAbsent' | 'refused'

/** A path that may read as null, and what a witness writes there: null, undefined, omitted, or Option.none(). */
export interface Absence {
  readonly segments: ReadonlyArray<string>
  readonly as: 'null' | 'undefined' | 'omitted' | 'none'
  readonly always: boolean
}

/**
 * A field of some members of a tagged union: its absence `flag` is set
 * exactly where the union holds a value and its `tag` (a path's name) is
 * none of `tags`, the members that declare it.
 */
export interface VariantField {
  readonly flag: string
  readonly tag: string
  readonly tags: ReadonlyArray<string>
  /** The union's own flags, any of which makes it hold no value. */
  readonly above: ReadonlyArray<string>
}

export interface Shape {
  readonly paths: Map<string, PathInfo>
  readonly absences: Map<string, Absence>
  readonly variants: Array<VariantField>
  /**
   * The lists with no length bound held as one row (`shapeOf`), each a row that
   * stands for every row of the list: the caller has seen that nothing it asks
   * reads the list but a goal that reads one row at a time.
   */
  readonly perRow: ReadonlySet<string>
}

interface Bounds {
  min: Option.Option<number>
  max: Option.Option<number>
  exclusiveMin: Option.Option<number>
  exclusiveMax: Option.Option<number>
  int: boolean
}

const tighter = (
  prior: Option.Option<number>,
  value: number,
  pick: (a: number, b: number) => number,
): Option.Option<number> =>
  Option.some(Option.match(prior, { onNone: () => value, onSome: p => pick(p, value) }))

const readChecks = (checks: ReadonlyArray<SchemaAST.Check<unknown>>, bounds: Bounds): void => {
  for (const check of checks) {
    const numeric = readNumericCheck(check)
    if (Option.isSome(numeric)) {
      NumericCheck.$match(numeric.value, {
        Kind: ({ kind }) => {
          if (kind === 'int') bounds.int = true
        },
        Bound: ({ comparison, value }) => {
          if (comparison === '>=') bounds.min = tighter(bounds.min, value, Math.max)
          else if (comparison === '>')
            bounds.exclusiveMin = tighter(bounds.exclusiveMin, value, Math.max)
          else if (comparison === '<=') bounds.max = tighter(bounds.max, value, Math.min)
          else bounds.exclusiveMax = tighter(bounds.exclusiveMax, value, Math.min)
        },
        Between: ({ min, max, exclusiveMin, exclusiveMax }) => {
          if (exclusiveMin) bounds.exclusiveMin = tighter(bounds.exclusiveMin, min, Math.max)
          else bounds.min = tighter(bounds.min, min, Math.max)
          if (exclusiveMax) bounds.exclusiveMax = tighter(bounds.exclusiveMax, max, Math.min)
          else bounds.max = tighter(bounds.max, max, Math.min)
        },
        Refused: () => {},
      })
    }
    if (check._tag === 'FilterGroup') readChecks(check.checks, bounds)
  }
}

const scalarLiteral = (ast: SchemaAST.AST): Option.Option<string | number | boolean> =>
  SchemaAST.isLiteral(ast) &&
  (typeof ast.literal === 'string' ||
    typeof ast.literal === 'number' ||
    typeof ast.literal === 'boolean')
    ? Option.some(ast.literal)
    : Option.none()

const noBounds = {
  min: Option.none<number>(),
  max: Option.none<number>(),
  exclusiveMin: Option.none<number>(),
  exclusiveMax: Option.none<number>(),
}

/** Whether any value `ast` admits (recursing into structs, unions, options, and arrays) may hold NaN. */
const astMayHoldNaN = (
  ast: SchemaAST.AST,
  visiting = new Set<SchemaAST.AST>(),
  memo = new Map<SchemaAST.AST, boolean>(),
): boolean => {
  const cached = memo.get(ast)
  if (cached !== undefined) return cached
  if (visiting.has(ast)) return true
  visiting.add(ast)
  try {
    const kernel = absenceOf(ast)
    const result = kernel.present.some(raw => {
      const member = Option.getOrElse(
        Option.map(Path.keyedListOf(raw), k => k.list as SchemaAST.AST),
        () =>
          Option.getOrElse(
            Option.map(Path.setListOf(raw), s => s.list as SchemaAST.AST),
            () => raw,
          ),
      )
      if (SchemaAST.isBoolean(member) || SchemaAST.isString(member)) return false
      if (SchemaAST.isLiteral(member)) {
        return typeof member.literal === 'number' && Number.isNaN(member.literal)
      }
      if (SchemaAST.isNumber(member)) {
        return !isFiniteNumber(member) && Schema.is(Schema.make<Schema.Top>(member))(Number.NaN)
      }
      if (SchemaAST.isObjects(member)) {
        return (
          member.indexSignatures.length > 0 ||
          member.propertySignatures.some(prop => astMayHoldNaN(prop.type, visiting, memo))
        )
      }
      if (SchemaAST.isArrays(member)) {
        return (
          member.elements.some(el => astMayHoldNaN(el, visiting, memo)) ||
          member.rest.some(el => astMayHoldNaN(el, visiting, memo))
        )
      }
      if (SchemaAST.isUnion(member)) return member.types.some(t => astMayHoldNaN(t, visiting, memo))
      return true
    })
    memo.set(ast, result)
    return result
  } finally {
    visiting.delete(ast)
  }
}

/** Whether every value `ast` admits (recursing into structs, unions, options, and arrays) is free of NUL text. */
const astNulFree = (
  ast: SchemaAST.AST,
  visiting = new Set<SchemaAST.AST>(),
  memo = new Map<SchemaAST.AST, boolean>(),
): boolean => {
  const cached = memo.get(ast)
  if (cached !== undefined) return cached
  if (visiting.has(ast)) return false
  visiting.add(ast)
  try {
    const kernel = absenceOf(ast)
    const result = kernel.present.every(raw => {
      const member = Option.getOrElse(
        Option.map(Path.keyedListOf(raw), k => k.list as SchemaAST.AST),
        () =>
          Option.getOrElse(
            Option.map(Path.setListOf(raw), s => s.list as SchemaAST.AST),
            () => raw,
          ),
      )
      if (SchemaAST.isNumber(member) || SchemaAST.isBoolean(member)) return true
      if (SchemaAST.isString(member)) return textChecksOf(member).nulFree
      if (SchemaAST.isLiteral(member)) return !Node.holdsNul([member.literal])
      if (SchemaAST.isObjects(member)) {
        return (
          member.indexSignatures.length === 0 &&
          member.propertySignatures.every(prop => astNulFree(prop.type, visiting, memo))
        )
      }
      if (SchemaAST.isArrays(member)) {
        return (
          member.elements.every(el => astNulFree(el, visiting, memo)) &&
          member.rest.every(el => astNulFree(el, visiting, memo))
        )
      }
      if (SchemaAST.isUnion(member)) return member.types.every(t => astNulFree(t, visiting, memo))
      return false
    })
    memo.set(ast, result)
    return result
  } finally {
    visiting.delete(ast)
  }
}

/** Read `ast` at `segments` into `shape`: every struct and field under it, with what may be null. */
const readShape = (
  ast: SchemaAST.AST,
  segments: ReadonlyArray<string>,
  above: ReadonlyArray<string>,
  optional: boolean,
  shape: Shape,
  element?: ListElement,
): void => {
  const name = Path.format(segments)
  const absent = absentForms(ast)
  const kernel = absenceOf(ast)
  const admitsNull = kernel.forms.null
  const admitsUndefined = kernel.forms.undefined
  const isOption = kernel.isOption
  let current = kernel.inner
  let present = kernel.present
  // The declaration of a keyed list or set, which `current` then is the list of.
  let held: SchemaAST.AST | undefined
  let distinct = false
  if (!kernel.isNestedOption && present.length === 1) {
    // A keyed list or set is read as the list of its elements, as a path to it reads it.
    current = present[0]!
    const keyed = Path.keyedListOf(current)
    if (Option.isSome(keyed)) {
      held = current
      current = keyed.value.list
    } else {
      const set = Path.setListOf(current)
      if (Option.isSome(set)) {
        held = current
        current = set.value.list
        distinct = true
      }
    }
    present = [current]
  }
  const mayBeAbsent = admitsNull || optional || admitsUndefined || isOption
  const flag = `absent:${name}`
  const flags = mayBeAbsent ? [...above, flag] : above
  if (mayBeAbsent) {
    shape.absences.set(flag, {
      segments,
      as: isOption ? 'none' : admitsNull ? 'null' : admitsUndefined ? 'undefined' : 'omitted',
      always: present.length === 0,
    })
  }
  let nullWrite: NullWrite = 'refused'
  if (admitsNull || isOption) nullWrite = 'fits'
  // An optional key that takes undefined may hold it, and null written onto a held key stays.
  else if (optional && !admitsUndefined) nullWrite = 'whereAbsent'
  const inner = present.length === 1 ? present[0]! : current
  const info = (sort: Sort, more?: Partial<PathInfo>): void => {
    shape.paths.set(name, {
      segments,
      sort,
      ast: inner,
      flags,
      nullWrite,
      absent,
      literals: [],
      ...noBounds,
      nan: false,
      finite: false,
      text: { minLength: 0, maxLength: Infinity, nulFree: false, modelled: true },
      ...(isOption ? { isOption: true } : {}),
      ...(held === undefined ? {} : { held }),
      ...(distinct ? { distinct: true } : {}),
      ...(element === undefined ? {} : { element }),
      ...more,
    })
  }
  // Evaluation unwraps only one Option layer, leaving nested Options as Option objects, not scalars.
  if (kernel.isNestedOption) {
    info('other', { ast, nan: astMayHoldNaN(ast) })
    return
  }
  if (present.length === 1 && SchemaAST.isObjects(inner) && inner.indexSignatures.length === 0) {
    info('struct', {
      nan: astMayHoldNaN(inner),
      text: { minLength: 0, maxLength: Infinity, nulFree: astNulFree(inner), modelled: true },
    })
    for (const property of inner.propertySignatures) {
      if (typeof property.name === 'string') {
        readShape(
          property.type,
          [...segments, property.name],
          flags,
          SchemaAST.isOptional(property.type),
          shape,
          element,
        )
      }
    }
    return
  }
  if (present.length > 1 && readVariants(present, segments, flags, shape, element)) {
    info('struct', {
      nan: present.some(member => astMayHoldNaN(member)),
      text: {
        minLength: 0,
        maxLength: Infinity,
        nulFree: present.every(member => astNulFree(member)),
        modelled: true,
      },
    })
    return
  }
  // `NullOr(Literals([...]))` holds its literals in a union of their own.
  const choices = present.length === 1 && SchemaAST.isUnion(inner) ? inner.types : present
  const literals = choices.flatMap(choice => Option.toArray(scalarLiteral(choice)))
  if (choices.length > 0 && literals.length === choices.length) {
    const kinds = new Set(literals.map(literal => typeof literal))
    // Text codes and numbers share the solver's integers, so a mixed set has no sort.
    if (kinds.size > 1) return info('other', { literals })
    const sort: Sort =
      typeof literals[0] === 'string'
        ? 'text'
        : typeof literals[0] === 'boolean'
          ? 'bool'
          : literals.every(literal => Number.isInteger(literal))
            ? 'int'
            : 'real'
    return info(sort, { literals, finite: sort === 'int' || sort === 'real' })
  }
  if (present.length > 1 && present.every(SchemaAST.isNumber)) {
    // A union of numbers is a number that may hold a fraction; its members' bounds are not one bound.
    const is = Schema.is(Schema.make<Schema.Top>(ast))
    const nan = is(Number.NaN)
    return info('real', { nan, finite: !nan && !is(Infinity) && !is(-Infinity) })
  }
  if (present.length !== 1) return info('other', { nan: astMayHoldNaN(ast) })
  if (SchemaAST.isNumber(inner)) {
    const bounds: Bounds = { ...noBounds, int: false }
    readChecks(inner.checks ?? [], bounds)
    const { int, ...declared } = bounds
    const is = Schema.is(Schema.make<Schema.Top>(inner))
    const nan = is(Number.NaN)
    return info(int ? 'int' : 'real', {
      ...declared,
      nan,
      finite: int || (!nan && !is(Infinity) && !is(-Infinity)),
    })
  }
  if (SchemaAST.isBoolean(inner)) return info('bool')
  if (SchemaAST.isString(inner)) {
    return info('text', { text: textChecksOf(inner) })
  }
  if (SchemaAST.isArrays(inner)) {
    // A list inside a bounded list's element is not unrolled again: positions would multiply.
    const setReading = setReadingOf(inner)
    // Scalar `Schema.Array`s use `setElement` (which `lowerOpsSets.agree` checks via flag count)
    // and expose no direct tuple-index paths; track position flags for tuples and non-set lists.
    const trackPositions = setReading.setElement === undefined
    const bounds =
      element !== undefined
        ? Option.none()
        : Option.orElse(listBounds(inner, segments, trackPositions), () =>
            shape.perRow.has(name) ? oneRow(segments) : Option.none(),
          )
    info('other', {
      nan: astMayHoldNaN(inner),
      ...setReading,
      ...Option.match(bounds, { onNone: () => ({}), onSome: positions => ({ positions }) }),
    })
    if (Option.isSome(bounds)) {
      for (let index = 0; index < bounds.value.max; index++) {
        const posFlag =
          trackPositions && index >= bounds.value.min
            ? `pos:${Path.format(positionSegments(segments, index))}`
            : undefined
        readShape(
          inner.elements[index] ?? inner.rest[0]!,
          positionSegments(segments, index),
          posFlag === undefined ? flags : [...flags, posFlag],
          false,
          shape,
          { list: name, index },
        )
      }
    }
    return
  }
  return info('other', { nan: astMayHoldNaN(inner) })
}

/** How the solver reads a list of scalars as a set of its members (`setReading`), where it does. */
const setReadingOf = (list: SchemaAST.Arrays): Partial<PathInfo> => {
  if (list.elements.length > 0 || list.rest.length !== 1) return {}
  const elem = list.rest[0]!
  if (isInteger(elem)) return { setElement: 'int', setValid: true }
  if (SchemaAST.isString(elem)) {
    return { setElement: 'text', setValid: textChecksOf(elem).nulFree }
  }
  const elemChoices = SchemaAST.isUnion(elem) ? elem.types : [elem]
  const elemLits = elemChoices.flatMap(choice => Option.toArray(scalarLiteral(choice)))
  if (elemChoices.length > 0 && elemLits.length === elemChoices.length) {
    if (elemLits.every(lit => typeof lit === 'string')) {
      return { setElement: 'text', setValid: !Node.holdsNul(elemLits), setLiterals: elemLits }
    }
    if (
      elemLits.every((lit): lit is number => typeof lit === 'number' && Number.isSafeInteger(lit))
    ) {
      return { setElement: 'int', setValid: true, setLiterals: elemLits }
    }
  }
  return {}
}

const absentAtAll = (ast: SchemaAST.AST): boolean => {
  const ways = absentForms(ast)
  return ways.null || ways.undefined || ways.omitted || ways.none
}

/**
 * Read the members of a union at `segments` as one struct where they are a
 * tagged union with text tags (`taggedUnion`): its tag a text field holding
 * one of them, a field every member declares with one Schema an ordinary
 * field, and a field only some declare, with one Schema and no way of its own
 * to hold no value, a field that holds none exactly where the tag is not one
 * of theirs (`VariantField`). False, reading nothing, where any field is
 * none of these: the solver then holds the union as a token, as before.
 */
const readVariants = (
  members: ReadonlyArray<SchemaAST.AST>,
  segments: ReadonlyArray<string>,
  flags: ReadonlyArray<string>,
  shape: Shape,
  element: ListElement | undefined,
): boolean => {
  const tagged = taggedUnion(members)
  if (Option.isNone(tagged) || tagged.value.tags.some(tag => typeof tag !== 'string')) return false
  const { members: variants, tag, tags } = tagged.value
  const fields = new Map<string, Array<readonly [SchemaAST.AST, string]>>()
  for (const [index, member] of variants.entries()) {
    for (const prop of member.propertySignatures) {
      if (typeof prop.name !== 'string' || prop.name === tag) continue
      const declared = fields.get(prop.name) ?? []
      declared.push([prop.type, String(tags[index])])
      fields.set(prop.name, declared)
    }
  }
  const read: Array<() => void> = []
  for (const [name, declared] of fields) {
    const [[type] = []] = declared
    if (type === undefined || declared.some(([other]) => other !== type)) return false
    const child = [...segments, name]
    if (declared.length === variants.length) {
      read.push(() => readShape(type, child, flags, SchemaAST.isOptional(type), shape, element))
      continue
    }
    if (absentAtAll(type)) return false
    const flag = `absent:${Path.format(child)}`
    read.push(() => {
      shape.absences.set(flag, { segments: child, as: 'omitted', always: false })
      shape.variants.push({
        flag,
        tag: Path.format([...segments, tag]),
        tags: declared.map(([, owner]) => owner),
        above: flags,
      })
      readShape(type, child, [...flags, flag], false, shape, element)
    })
  }
  readShape(
    new SchemaAST.Union(variants.map(member => propertyOf(member, tag))),
    [...segments, tag],
    flags,
    false,
    shape,
    element,
  )
  for (const each of read) each()
  return true
}

const propertyOf = (member: SchemaAST.Objects, name: string): SchemaAST.AST =>
  member.propertySignatures.find(prop => prop.name === name)!.type

export const shapeOf = (
  slices: ReadonlyArray<Slice>,
  perRow: ReadonlySet<string> = new Set(),
): Shape => {
  const shape: Shape = { paths: new Map(), absences: new Map(), variants: [], perRow }
  for (const [under, schema] of slices) readShape(schema.ast, under, [], false, shape)
  return shape
}
