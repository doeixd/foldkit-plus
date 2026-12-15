import { Option, SchemaAST } from 'effect'
import { absenceOf } from '../build.js'
import * as Node from '../node.js'
import { isFiniteNumber, isInteger, isText, present } from '../schemaAdmits.js'
import { NumericCheck, readNumericCheck } from '../schemaNumericChecks.js'
import { numberShape, type NumberShape } from '../passes/shapeSchema.js'
import * as Interval from './interval.js'
import type { Slice } from './unordered.js'

export type FieldKind = 'number' | 'boolean' | 'text' | 'literal' | 'struct' | 'other'

/** What a Schema says of the value at a path. */
export interface FieldInfo {
  readonly segments: ReadonlyArray<string>
  /** The field's whole Schema, null and checks included. */
  readonly ast: SchemaAST.AST
  readonly kind: FieldKind
  readonly isInt: boolean
  /** A number that is never NaN or infinite. */
  readonly finite: boolean
  /** Text that never holds a NUL (`Text.schema`), which no text or equality operation refuses. */
  readonly nulFree: boolean
  /** May read as null: `NullOr`, an optional key, or a field under either. */
  readonly nullable: boolean
  /** The key itself or an enclosing key is optional (`Schema.optionalKey`), so absent skips field checks. */
  readonly optional: boolean
  /** The ways the field itself, not a parent, holds no value (`absentForms`). */
  readonly absent: Absent
  readonly interval: Interval.Interval
  readonly literals: Option.Option<ReadonlyArray<string | number | boolean>>
}

export const pathKey = (segments: ReadonlyArray<string>): string =>
  Node.key(Node.Path({ segments, ast: Option.none() }))

/** The interval of a number's range; an open end steps to the next integer or double inside it. */
const intervalOf = ({ min, max, integer }: NumberShape): Interval.Interval =>
  Interval.meet(
    // `Schema.Int` admits safe integers only.
    integer ? Interval.SAFE : Interval.top,
    Interval.between(
      Option.match(min, {
        onNone: () => -Infinity,
        onSome: ({ value, open }) =>
          open ? (integer ? Math.floor(value) + 1 : Interval.nextUp(value)) : value,
      }),
      Option.match(max, {
        onNone: () => Infinity,
        onSome: ({ value, open }) =>
          open ? (integer ? Math.ceil(value) - 1 : Interval.nextDown(value)) : value,
      }),
    ),
  )

export const isPrimitive = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/** The ways a field holds no value, each of which a read sees as null. */
export interface Absent {
  readonly null: boolean
  readonly undefined: boolean
  /** Its key may be left out (`Schema.optionalKey`, `Schema.optional`). */
  readonly omitted: boolean
  /** It stores an `Option`, so a none, and a value inside a `Some`. */
  readonly none: boolean
}

/** The ways a field of Schema `ast` (a property's type) holds no value itself. */
export const absentForms = (ast: SchemaAST.AST): Absent => absenceOf(ast).forms

/**
 * Whether every way `source` holds no value is one `target` takes, and both
 * store an `Option` or neither: a copy stores the source's value as it is.
 */
export const takesAbsence = (target: Absent, source: Absent): boolean =>
  (!source.null || target.null) &&
  (!source.undefined || target.undefined) &&
  (!source.omitted || target.omitted) &&
  source.none === target.none

/**
 * Record what `ast` says of every path under `prefix`. `under` is whether an
 * enclosing field may be null or absent, which every field below it then may
 * read as.
 */
export const collectFields = (
  ast: SchemaAST.AST,
  prefix: ReadonlyArray<string>,
  fields: Map<string, FieldInfo>,
  under = false,
  underOptional = false,
): void => {
  const absence = absenceOf(ast)
  const optional = underOptional || absence.forms.omitted
  // A direct `Option` reads as its value or null, and a write of null stores a none; keep its
  // real AST so wrapper checks attached to `Schema.Option(S)` stay visible to readers.
  const directOption =
    absence.isOption &&
    !absence.isNestedOption &&
    !absence.forms.null &&
    !absence.forms.undefined &&
    !absence.forms.omitted
  const members = present(absence.inner)
  const admitsNullish = members.some(
    member => SchemaAST.isUnknown(member) || SchemaAST.isAny(member) || SchemaAST.isVoid(member),
  )
  const nullable = under || absence.mayBeAbsent || optional || admitsNullish
  const base: FieldInfo = {
    segments: prefix,
    ast,
    kind: 'other',
    isInt: false,
    finite: false,
    nulFree: false,
    nullable,
    optional,
    absent: absence.forms,
    interval: Interval.top,
    literals: Option.none(),
  }
  const set = (info: Partial<FieldInfo>): void => {
    fields.set(pathKey(prefix), { ...base, ...info })
  }
  if (absence.isOption && !directOption) {
    set({})
    return
  }
  const only = members.length === 1 ? members[0]! : undefined
  if (only !== undefined && SchemaAST.isObjects(only)) {
    set({ kind: 'struct' })
    for (const property of only.propertySignatures) {
      if (typeof property.name === 'string') {
        collectFields(property.type, [...prefix, property.name], fields, nullable, optional)
      }
    }
    return
  }
  if (only !== undefined && SchemaAST.isNumber(only)) {
    const shape = numberShape(only)
    set({
      kind: 'number',
      isInt: isInteger(only),
      finite: isFiniteNumber(only),
      interval: Option.match(shape, { onNone: () => Interval.top, onSome: intervalOf }),
    })
    return
  }
  if (only !== undefined && SchemaAST.isBoolean(only)) {
    set({ kind: 'boolean', literals: Option.some([true, false]) })
    return
  }
  if (only !== undefined && SchemaAST.isString(only)) {
    set({ kind: 'text', nulFree: isText(only) })
    return
  }
  const literals = members.flatMap(member =>
    SchemaAST.isLiteral(member) && isPrimitive(member.literal) ? [member.literal] : [],
  )
  if (literals.length > 0 && literals.length === members.length) {
    set({ kind: 'literal', literals: Option.some(literals) })
    return
  }
  set({})
}

/**
 * What each Schema says of every path under its slice's prefix, keyed by path:
 * `fieldsOf([[['v'], schema]])` reads `schema` as the value at `v`.
 */
export const fieldsOf = (slices: ReadonlyArray<Slice>): ReadonlyMap<string, FieldInfo> => {
  const fields = new Map<string, FieldInfo>()
  for (const [under, schema] of slices) collectFields(schema.ast, under, fields)
  return fields
}

const collectNanUppers = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
  key: string,
  counts: Map<string, number>,
): void => {
  for (const check of checks ?? []) {
    if (check._tag === 'FilterGroup') {
      collectNanUppers(check.checks, key, counts)
      continue
    }
    const numeric = readNumericCheck(check)
    if (Option.isNone(numeric) || !NumericCheck.$is('Bound')(numeric.value)) continue
    const { comparison, value } = numeric.value
    if (comparison !== '<' && comparison !== '<=') continue
    const entry = `${key}:${comparison === '<' ? 'ord.lt' : 'ord.lte'}:${value}`
    counts.set(entry, (counts.get(entry) ?? 0) + 1)
  }
}

/**
 * Counts of built-in `<` / `<=` checks on non-finite number fields that lack a lower bound.
 * Effect's `Order.Number` admits `NaN` on such fields, whereas `ord.lt` / `ord.lte` refuse it.
 */
export const nanUpperBoundsOf = (
  ast: SchemaAST.AST,
  under: ReadonlyArray<string>,
): Map<string, number> => {
  const counts = new Map<string, number>()
  const walk = (current: SchemaAST.AST, prefix: ReadonlyArray<string>): void => {
    const members = present(absenceOf(current).inner)
    if (members.length !== 1) return
    const only = members[0]!
    if (SchemaAST.isObjects(only)) {
      for (const prop of only.propertySignatures) {
        if (typeof prop.name === 'string') walk(prop.type, [...prefix, prop.name])
      }
      return
    }
    if (!SchemaAST.isNumber(only) || isFiniteNumber(only)) return
    const shape = numberShape(only)
    if (Option.isSome(shape) && Option.isSome(shape.value.min)) return
    collectNanUppers(only.checks, pathKey(prefix), counts)
  }
  walk(ast, under)
  return counts
}
