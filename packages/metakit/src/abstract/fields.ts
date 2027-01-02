import { Option, SchemaAST } from 'effect'
import { absenceOf, mayHold } from '../build.js'
import { takenForms } from '../mayHold.js'
import * as Node from '../node.js'
import { formAt } from '../heldRead.js'
import { opensOnce, readsLogically } from '../logicalSchema.js'
import { endsAsPlace, storesAsPlace } from '../readsPlace.js'
import { formOf, resolvePlace } from '../pathSchema.js'
import { facts } from '../platform.js'
import { fieldsComplete } from '../fieldNames.js'
import { membersDroppingChecks } from '../absenceShape.js'
import { isFiniteNumber, isInteger, isText } from '../schemaAdmits.js'
import { upperBoundsOf } from '../schemaNumericChecks.js'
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
  /** The ways its Schema surely takes: what a copy into it rests on. */
  readonly takes: Absent
  readonly interval: Interval.Interval
  readonly literals: Option.Option<ReadonlyArray<string | number | boolean>>
}

export const pathKey = (segments: ReadonlyArray<string>): string =>
  Node.key(Node.Path({ segments, ast: Option.none() }))

/**
 * What the Schemas behind `fields` declare of the value at `segments`.
 * `collectFields` stops at a union, a record and a list, so what is under one
 * is `resolvePlace`'s to say, as it was when the accessor was built.
 */
export const declaredAstAt = (
  fields: ReadonlyMap<string, FieldInfo>,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => {
  for (let end = segments.length; end >= 0; end--) {
    const above = fields.get(pathKey(segments.slice(0, end)))
    if (above === undefined) continue
    if (end === segments.length) return Option.some(above.ast)
    const place = resolvePlace(above.ast, segments.slice(end))
    return place.kind === 'described' ? Option.some(place.raw) : Option.none()
  }
  return Option.none()
}

/** Whether `segments` is a field collected from a slice, or is under one. */
const under = (fields: ReadonlyMap<string, FieldInfo>, segments: ReadonlyArray<string>): boolean =>
  fields.has(pathKey([])) ||
  segments.some((_, at) => fields.has(pathKey(segments.slice(0, at + 1))))

/**
 * Whether `path` reads each position on its way as the Schema there declares.
 * Such a read is never refused in the domain (`covers`), which holds no Option
 * where none is declared. A storage read opens what is on the way, and one
 * that converts takes at its end only what `readsLogically` says. Any
 * other form that is not the declared one can meet an Option it refuses, or
 * open a record shaped like Some, changing every child below it.
 */
const readsAsDeclared = (fields: ReadonlyMap<string, FieldInfo>, path: Node.PathNode): boolean => {
  // A fold's element is described by the list the fold is over.
  if (path.bound !== undefined || !under(fields, path.segments)) return false
  if (
    path.forms.terminal === 'logical' &&
    !Option.exists(declaredAstAt(fields, path.segments), readsLogically)
  )
    return false
  return formsAsDeclared(path, segments => {
    const ast = declaredAstAt(fields, segments)
    // A slice's prefix names a record the checker builds around the slice.
    return Option.isNone(ast) && under(fields, segments) ? undefined : ast
  })
}

/**
 * Whether each form `path` carries is storage or the one its position
 * declares. `declaredAt` gives the Schema at a position, none for a record
 * built around the places a Schema describes, and undefined where it cannot say.
 */
export const formsAsDeclared = (
  path: Node.PathNode,
  declaredAt: (segments: ReadonlyArray<string>) => Option.Option<SchemaAST.AST> | undefined,
): boolean => {
  for (let at = path.segments.length; at >= 0; at--) {
    const read = formAt(path.forms.positions, at)
    if (read === 'storage') continue
    const ast = declaredAt(path.segments.slice(0, at))
    if (ast === undefined) return false
    const declared = Option.match(ast, { onNone: () => 'exact', onSome: formOf })
    if (read !== declared && !(declared === 'exact' && read === 'value')) return false
  }
  return true
}

export const declaredRead = (
  fields: ReadonlyMap<string, FieldInfo>,
  path: Node.PathNode,
): FieldInfo | undefined => {
  const field = fields.get(Node.key(path))
  return field !== undefined && givesDeclared(fields, path) ? field : undefined
}

/** Whether `path` gives a value the Schema of its place describes: read as declared, and not converted to another. */
const givesDeclared = (fields: ReadonlyMap<string, FieldInfo>, path: Node.PathNode): boolean =>
  readsAsDeclared(fields, path) &&
  Option.exists(declaredAstAt(fields, path.segments), ast => endsAsPlace(path, ast))

/**
 * `path` with the forms every declared read of its place is named by, where
 * all of them give one value: a storage read and the declared one differ only
 * at a position `opensOnce` does not hold of. A read that converts is
 * kept apart from them, since it also changes what the value holds inside.
 */
const oneRead = (fields: ReadonlyMap<string, FieldInfo>, path: Node.PathNode): Node.PathNode => {
  if (path.forms.terminal === 'logical' || !readsAsDeclared(fields, path)) return path
  const positions = Array.from({ length: path.segments.length + 1 }, () => 'storage' as const)
  const same = positions.every((_, at) =>
    Option.match(declaredAstAt(fields, path.segments.slice(0, at)), {
      onNone: () => true,
      onSome: opensOnce,
    }),
  )
  return same
    ? Node.Path({
        segments: path.segments,
        ast: path.ast,
        forms: { positions, terminal: 'declared' },
      })
    : path
}

interface FieldRead {
  /** One for every read of a place that gives the same value, within a larger term too. */
  readonly key: string
  readonly presence: string
  readonly field: FieldInfo | undefined
  /** A path every position of which is read as its Schema declares (`readsAsDeclared`). */
  readonly declared: boolean
  /** One a write of which stores what the place holds, whether or not it reads as the place does (`storesAsPlace`). */
  readonly kept: boolean
}

/** Scalar projections passing through the declared wrappers share the field's
 * bounds. Whole records and collections may still differ below the leaf. */
export const fieldReads = (fields: ReadonlyMap<string, FieldInfo>) => {
  const known = facts<Node.Node, FieldRead>()
  const projections = new Map<string, Set<string>>()
  const of = (node: Node.Node): FieldRead => {
    const cached = known.get(node)
    if (cached !== undefined) return cached
    const term = Node.termKey(Node.mapPaths(node, path => oneRead(fields, path)))
    const declared = Node.$is('Path')(node) && readsAsDeclared(fields, node)
    const at = declared ? fields.get(Node.key(node)) : undefined
    const field = declared && givesDeclared(fields, node) ? at : undefined
    const scalar = field !== undefined && field.kind !== 'other' && field.kind !== 'struct'
    if (field !== undefined && !scalar) {
      const place = Node.key(node)
      const reads = projections.get(place)
      if (reads === undefined) projections.set(place, new Set([term]))
      else reads.add(term)
    }
    // A struct's children can differ without changing whether the struct
    // itself is present. A nested Option (classified as other) can open
    // once on a declared read and repeatedly on a storage read.
    const shared = at !== undefined && (at.kind !== 'other' || !at.absent.none)
    const read = {
      key: scalar ? Node.key(node) : term,
      presence: shared ? Node.key(node) : term,
      field,
      declared,
      kept:
        declared &&
        Option.exists(declaredAstAt(fields, node.segments), ast => storesAsPlace(node, ast)),
    }
    known.set(node, read)
    return read
  }
  return { of, projections: (place: string): Iterable<string> => projections.get(place) ?? [] }
}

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

/** The ways a field of Schema `ast` (a property's type) may hold no value itself: what a claim allows for. */
export const absentForms = (ast: SchemaAST.AST): Absent => mayHold(ast).heldForms

/**
 * Whether every way `source` may hold no value is one `target` surely takes, and both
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
  const { noValue, heldForms } = mayHold(ast)
  const optional = underOptional || heldForms.omitted
  // A direct `Option` reads as its value or null, and a write of null stores a none; keep its
  // real AST so wrapper checks attached to `Schema.Option(S)` stay visible to readers.
  const directOption =
    absence.isOption &&
    !absence.isNestedOption &&
    !heldForms.null &&
    !heldForms.undefined &&
    !heldForms.omitted
  const members = membersDroppingChecks(absence.inner)
  const nullable = under || noValue || optional
  const base: FieldInfo = {
    segments: prefix,
    ast,
    kind: 'other',
    isInt: false,
    finite: false,
    nulFree: false,
    nullable,
    optional,
    absent: heldForms,
    takes: takenForms(ast),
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
    // Keep direct reads of named fields even where a copy needs the whole Schema.
    set({ kind: fieldsComplete(only) ? 'struct' : 'other' })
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
    const members = membersDroppingChecks(absenceOf(current).inner)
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
    const key = pathKey(prefix)
    for (const { comparison, value } of upperBoundsOf(only.checks)) {
      const entry = `${key}:${comparison === '<' ? 'ord.lt' : 'ord.lte'}:${value}`
      counts.set(entry, (counts.get(entry) ?? 0) + 1)
    }
  }
  walk(ast, under)
  return counts
}
