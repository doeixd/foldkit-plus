/**
 * What a path needs of the Schema it is built from, read once when the path
 * is built: whether the value there is an `Option`, and the Schema of each
 * field under it. A path keeps the answer, so reading or writing it reads no
 * Schema, and a page that builds paths with no Schema (`Path.of`) keeps none
 * of this module.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner, optionShape } from './absenceShape.js'
import type { HeldSetAccess } from './nodeTree.js'
import { readable } from './pathStore.js'
import type { WriteHolds } from './writeHolds.js'

/** What a path's own reads and writes need of its Schema. */
export interface PathRead {
  readonly ast: SchemaAST.AST
  /** Unstripped Schema AST before `readerAst`, preserved for write-side hold planning. */
  readonly rawAst?: SchemaAST.AST | undefined
  /** The value is an Effect `Option`: a write of null stores none, and of a value some. */
  readonly option: boolean
  /** Carried by a `Sets.of` declaration's annotation so no generic module imports set code. */
  readonly set?: SetListInfo | undefined
}

/** A path's `PathRead`, and what an accessor needs to build the paths under it. */
export interface PathSchema extends PathRead {
  /** An `Option` of a value that may be null: none and some-of-null would read alike. */
  readonly nullableOption: boolean
  /** An `Option` of an `Option`: two absences that would read as one null. */
  readonly nestedOption: boolean
  /** A field of an `Option` is reached through it: this path, or one it descends from, holds an `Option` above its end. */
  readonly underOption: boolean
  /** The Schema of field `name` under this one, where the Schema declares one. */
  readonly field: (name: string) => Option.Option<PathSchema>
}

/** What a path's own reads and writes need of `ast`: all `Path.make` reads, so a step that makes paths keeps no field reader. */
export const readOf = (ast: SchemaAST.AST): PathRead => ({
  ast: readerAst(ast),
  rawAst: ast,
  option: optionShape(ast).isOption,
  set: setOf(ast),
})

/** Reads, once, what an accessor over `ast` needs of it; each field's `PathSchema` when it is first asked for. */
export const schemaOf = (ast: SchemaAST.AST, underOption = false): PathSchema => {
  const absence = optionShape(ast)
  const fields = propertyAsts(ast)
  const children = new Map<string, PathSchema>() // state: each field's PathSchema, so a field asked for twice is read once
  return {
    ast: readerAst(ast),
    rawAst: ast,
    option: absence.isOption,
    set: setOf(ast),
    nullableOption: absence.isNullableOption,
    nestedOption: absence.isNestedOption,
    underOption,
    field: name => {
      const known = children.get(name)
      if (known !== undefined) return Option.some(known)
      const child = fields.get(name)
      if (child === undefined) return Option.none()
      const read = schemaOf(child, underOption || absence.isOption)
      children.set(name, read)
      return Option.some(read)
    },
  }
}

/** The members of `ast` a path reads a value of: through an `Option`, without null and undefined. */
const presentMembers = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return presentMembers(inner.value)
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap(presentMembers)
  return SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast) ? [] : [ast]
}

/** The struct a path into `ast` reads fields of: through an `Option` and a null or absent alternative. */
const structOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const present = presentMembers(ast)
  return present.length === 1 && SchemaAST.isObjects(present[0]!)
    ? Option.some(present[0]!)
    : Option.none()
}

/**
 * The Schema of each field of a union of structs that every member declares:
 * the one they share, or, where each declares a literal (a tag), the union of
 * those literals. A field only some members declare has none, as a read of
 * it may be any member's.
 */
const sharedAsts = (members: ReadonlyArray<SchemaAST.Objects>): Map<string, SchemaAST.AST> => {
  const map = new Map<string, SchemaAST.AST>()
  const [first, ...rest] = members
  if (first === undefined) return map
  for (const prop of first.propertySignatures) {
    const name = prop.name
    if (typeof name !== 'string') continue
    const types = [prop.type]
    for (const member of rest) {
      const other = member.propertySignatures.find(each => each.name === name)
      if (other !== undefined) types.push(other.type)
    }
    if (types.length !== members.length) continue
    if (types.every(type => type === prop.type)) map.set(name, prop.type)
    else if (types.every(type => SchemaAST.isLiteral(type) && !SchemaAST.isOptional(type))) {
      map.set(name, new SchemaAST.Union(types))
    }
  }
  return map
}

/** The annotation and representation identity of a list declared with `Arr.keyed`. */
export const KEYED_ANNOTATION_KEY = 'metakit/keyed' as const

/**
 * What `Arr.keyed` made a declaration with, found by the declaration's parser
 * (its `run`, which every copy of the node keeps and no annotation can
 * claim): the key it reads, and the rows a list holds that an earlier one did
 * not (`keyedList.ts`), where both are lists it vouches for. The `Written`
 * stage reads it to check a keyed list by its new rows (row 225 B).
 */
export interface KeyedDeclared {
  readonly field: string
  readonly structured: unknown
  readonly rowsSince: (list: unknown, earlier: unknown) => Option.Option<ReadonlyArray<unknown>>
}

export const keyedDeclarations = new WeakMap<SchemaAST.Declaration['run'], KeyedDeclared>() // state: one entry per declaration `Arr.keyed` makes, fixed when it is made; it dies with the declaration

/** Whether `id` is the representation identity of `Arr.keyed`'s uniqueness check. */
export const isKeyedCheckId = (id: unknown): boolean => id === KEYED_ANNOTATION_KEY

const withDeclaredChecks = new WeakMap<SchemaAST.AST, SchemaAST.Arrays>() // state: one list AST per declaration, which readers compare by identity

/**
 * The list of a declaration made by `Arr.keyed` with the checks the declaration
 * itself carries (`Arr.keyed(Row, key).check(Schema.isMaxLength(8))`) appended, so a
 * reader of the list reads its length bound as it reads an array's.
 */
const listWithChecks = (declaration: SchemaAST.Declaration, list: SchemaAST.Arrays) => {
  const own = declaration.checks
  if (own === undefined) return list
  const known = withDeclaredChecks.get(declaration)
  if (known !== undefined) return known
  // cast: a copy of the list node with more checks. Built from the node's own prototype, not
  // `new SchemaAST.Arrays`, which every page that reads a path would carry (4.5 kB).
  const made: SchemaAST.Arrays = Object.assign(Object.create(Object.getPrototypeOf(list)), list, {
    checks: [...(list.checks ?? []), ...own],
  })
  withDeclaredChecks.set(declaration, made)
  return made
}

/**
 * The key field and the list AST of a declaration made by `Arr.keyed`, with the
 * checks of the declaration itself on the list; none for any other AST.
 */
export const keyedListOf = (
  ast: SchemaAST.AST,
): Option.Option<{ readonly field: string; readonly list: SchemaAST.Arrays }> => {
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const keyed: unknown = ast.annotations?.[KEYED_ANNOTATION_KEY]
  if (typeof keyed !== 'object' || keyed === null || !('list' in keyed && 'field' in keyed)) {
    return Option.none()
  }
  // cast: `Arr.keyed` stores its key field and the AST of its list under this key
  const { field, list } = keyed as { readonly field: string; readonly list: SchemaAST.Arrays }
  return Option.some({ field, list: listWithChecks(ast, list) })
}

/** The annotation key of a set declared with `Sets.of`. */
export const SET_ANNOTATION_KEY = 'metakit/set' as const

export interface SetListInfo extends HeldSetAccess {
  readonly element: SchemaAST.AST
  readonly list: SchemaAST.Arrays
  readonly fromArray: (items: ReadonlyArray<unknown>) => unknown
  readonly holdsOf: (
    state: SchemaAST.AST,
    target: ReadonlyArray<string>,
    prior?: WriteHolds,
  ) => Option.Option<WriteHolds>
}

const setInfoOf = (ast: SchemaAST.AST): SetListInfo | undefined => {
  if (!SchemaAST.isDeclaration(ast)) return undefined
  const ann = ast.annotations
  const set = ann?.[SET_ANNOTATION_KEY] as SetListInfo | undefined
  if (set !== undefined) return set
  const id = (ann?.representation as { readonly id?: unknown } | undefined)?.id
  if (id === 'effect/schema/ReadonlySet' || id === 'effect/schema/HashSet') {
    throw new Error(`[metakit] Schema.${id.slice(14)}: use Sets.of`)
  }
  return undefined
}

/**
 * The set descriptor attached by `Sets.of(Element)`; none for any other AST.
 * Refuses a raw `Schema.ReadonlySet` or `Schema.HashSet` by name so there is one way to declare a set.
 */
export const setListOf = (ast: SchemaAST.AST): Option.Option<SetListInfo> => {
  const set = setInfoOf(ast)
  return set === undefined ? Option.none() : Option.some(set)
}

const setOf = (ast: SchemaAST.AST): SetListInfo | undefined => {
  const present = presentMembers(ast)
  let only: SetListInfo | undefined
  for (const member of present) only = setInfoOf(member)
  return present.length === 1 ? only : undefined
}

/**
 * What a reader of a Schema's AST reads at a node: a list declared with
 * `Arr.keyed`, which the state holds as a `Keyed`, is read as the list of its
 * rows with the key on its uniqueness check, and a declared `Sets.of` set is
 * read as the list of its elements, so every reader of a list reads either as
 * one; a nullable one stays nullable. A reader that walks an AST calls it on
 * each node it inspects; a path's readers call it through `schemaOf` and
 * `readOf`.
 */
export const readerAst = (ast: SchemaAST.AST): SchemaAST.AST => {
  if (SchemaAST.isDeclaration(ast)) {
    const keyed = keyedListOf(ast)
    if (Option.isSome(keyed)) return keyed.value.list
    const set = setInfoOf(ast)
    return set === undefined ? ast : set.list
  }
  if (!SchemaAST.isUnion(ast)) return ast
  const types = ast.types.map(readerAst)
  return types.every((type, index) => type === ast.types[index]) ? ast : new SchemaAST.Union(types)
}

const propertyAsts = (ast: SchemaAST.AST): ReadonlyMap<string, SchemaAST.AST> => {
  const present = presentMembers(ast)
  const map = new Map<string, SchemaAST.AST>()
  if (present.length === 1) {
    const only = present[0]!
    // A tuple's fixed positions, each by its index, as JavaScript names an array's element.
    if (SchemaAST.isArrays(only)) {
      only.elements.forEach((element, index) => map.set(String(index), element))
    } else if (SchemaAST.isObjects(only)) {
      for (const prop of only.propertySignatures) {
        if (typeof prop.name === 'string') map.set(prop.name, prop.type)
      }
    }
    return map
  }
  return present.length > 1 && present.every(SchemaAST.isObjects) ? sharedAsts(present) : map
}

/** The names of the fields the Schema `ast` declares, where it is one struct (or an `Option` or nullable of one); none where it is not known to be. */
export const declaredFields = (
  ast: Option.Option<SchemaAST.AST>,
): Option.Option<ReadonlySet<string>> =>
  Option.map(
    Option.flatMap(ast, structOf),
    struct =>
      new Set(
        struct.propertySignatures.flatMap(prop =>
          typeof prop.name === 'string' ? [prop.name] : [],
        ),
      ),
  )

type HoldPlanResolver = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
) => Option.Option<WriteHolds>

/**
 * Find the single Schema-driven `holdPlanOf` function carried on any `Arr.keyed`
 * or `Sets.of` declaration inside `ast`, so `Path.set` executes the exact same
 * `HoldPlan` without statically importing `writeHoldsOf` on pages that use neither.
 */
export const findHoldPlanOf = (
  ast: SchemaAST.AST,
  seen: Set<SchemaAST.AST> = new Set(),
): HoldPlanResolver | undefined => {
  if (seen.has(ast)) return undefined
  seen.add(ast)
  if (SchemaAST.isSuspend(ast)) return findHoldPlanOf(ast.thunk(), seen)
  if (SchemaAST.isDeclaration(ast)) {
    const keyed: unknown = ast.annotations?.[KEYED_ANNOTATION_KEY]
    if (
      typeof keyed === 'object' &&
      keyed !== null &&
      'holdPlanOf' in keyed &&
      typeof keyed.holdPlanOf === 'function'
    ) {
      return keyed.holdPlanOf as HoldPlanResolver
    }
    const set = setInfoOf(ast)
    if (set !== undefined) return set.holdsOf
    for (const param of ast.typeParameters) {
      const found = findHoldPlanOf(param, seen)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (SchemaAST.isUnion(ast)) {
    for (const member of ast.types) {
      const found = findHoldPlanOf(member, seen)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (SchemaAST.isArrays(ast)) {
    for (const el of ast.elements) {
      const found = findHoldPlanOf(el, seen)
      if (found !== undefined) return found
    }
    for (const rest of ast.rest) {
      const found = findHoldPlanOf(rest, seen)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (SchemaAST.isObjects(ast)) {
    for (const prop of ast.propertySignatures) {
      const found = findHoldPlanOf(prop.type, seen)
      if (found !== undefined) return found
    }
    for (const sig of ast.indexSignatures) {
      const found = findHoldPlanOf(sig.type, seen)
      if (found !== undefined) return found
    }
  }
  return undefined
}

const unwrapSuspendAst = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current) && !seen.has(current)) {
    seen.add(current)
    current = current.thunk()
  }
  return current
}

/**
 * Rebuild nested `Option` values for a Schema containing neither `Sets.of` nor
 * `Arr.keyed`, preserving reference identity against `previous`.
 */
export const holdOptionAst = (
  value: unknown,
  ast: SchemaAST.AST,
  previous?: unknown,
  ancestors: ReadonlySet<SchemaAST.AST> = new Set(),
): unknown => {
  const current = unwrapSuspendAst(ast)
  if (ancestors.has(current)) return value
  const nextAncestors = new Set(ancestors)
  nextAncestors.add(current)

  const shape = optionShape(current)
  if (shape.isOption) {
    if (value === undefined) return undefined
    const prevIsOpt = Option.isOption(previous)
    const prevInner = prevIsOpt ? readable(previous) : undefined
    if (value === null) return prevIsOpt && prevInner === null ? previous : Option.none()
    const valueIsOpt = Option.isOption(value)
    const raw = valueIsOpt ? readable(value) : value
    if (raw === null) {
      return prevIsOpt && prevInner === null ? previous : valueIsOpt ? value : Option.none()
    }
    const kept = holdOptionAst(
      raw,
      shape.inner,
      prevInner === null ? undefined : prevInner,
      nextAncestors,
    )
    if (prevIsOpt && prevInner !== null && Object.is(prevInner, kept)) return previous
    if (valueIsOpt && Object.is(raw, kept)) return value
    return Option.some(kept)
  }

  if (value === null || typeof value !== 'object') return value

  if (Option.isOption(value)) {
    if (Option.isNone(value)) return value
    if (SchemaAST.isUnion(current)) {
      const optMembers = current.types.flatMap(m =>
        Option.toArray(optionInner(unwrapSuspendAst(m))),
      )
      if (optMembers.length === 1) {
        const kept = holdOptionAst(value.value, optMembers[0]!, undefined, nextAncestors)
        return Object.is(kept, value.value) ? value : Option.some(kept)
      }
    }
    return value
  }

  if (Array.isArray(value)) {
    const arrays = presentMembers(current).map(unwrapSuspendAst).filter(SchemaAST.isArrays)
    if (arrays.length !== 1) return value
    const arr = arrays[0]!
    const prevArr = Array.isArray(readable(previous))
      ? (readable(previous) as ReadonlyArray<unknown>)
      : undefined
    let next: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const slot = i < arr.elements.length ? arr.elements[i] : arr.rest[0]
      if (slot === undefined) continue
      const kept = holdOptionAst(value[i], slot, prevArr?.[i], nextAncestors)
      if (Object.is(kept, value[i])) continue
      next ??= value.slice()
      next[i] = kept
    }
    return next ?? value
  }

  const members = presentMembers(current).map(unwrapSuspendAst)
  const structs = members.filter(SchemaAST.isObjects)
  if (structs.length === 0) return value
  const record = value as Readonly<Record<string, unknown>>
  const targetStruct =
    structs.length === 1
      ? structs[0]!
      : structs.find(s =>
          s.propertySignatures.some(
            p =>
              typeof p.name === 'string' &&
              SchemaAST.isLiteral(p.type) &&
              !SchemaAST.isOptional(p.type) &&
              Object.hasOwn(record, p.name) &&
              Object.is(record[p.name], p.type.literal),
          ),
        )
  if (targetStruct === undefined) return value
  const prevRaw = readable(previous)
  const prevRec =
    prevRaw !== null && typeof prevRaw === 'object'
      ? (prevRaw as Readonly<Record<string, unknown>>)
      : undefined
  let next: Record<string, unknown> | undefined
  const known = new Set<string>()
  for (const prop of targetStruct.propertySignatures) {
    if (typeof prop.name !== 'string') continue
    known.add(prop.name)
    if (!Object.hasOwn(record, prop.name)) continue
    const prevField =
      prevRec !== undefined && Object.hasOwn(prevRec, prop.name) ? prevRec[prop.name] : undefined
    const kept = holdOptionAst(record[prop.name], prop.type, prevField, nextAncestors)
    if (Object.is(kept, record[prop.name])) continue
    next ??= { ...record }
    Object.defineProperty(next, prop.name, {
      value: kept,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  const restTypes = targetStruct.indexSignatures
    .filter(sig => !SchemaAST.isSymbol(unwrapSuspendAst(sig.parameter)))
    .map(sig => sig.type)
  if (restTypes.length > 0) {
    const restAst = restTypes.length === 1 ? restTypes[0]! : new SchemaAST.Union(restTypes)
    for (const key of Object.keys(record)) {
      if (known.has(key)) continue
      const prevField =
        prevRec !== undefined && Object.hasOwn(prevRec, key) ? prevRec[key] : undefined
      const kept = holdOptionAst(record[key], restAst, prevField, nextAncestors)
      if (Object.is(kept, record[key])) continue
      next ??= { ...record }
      Object.defineProperty(next, key, {
        value: kept,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }
  return next ?? record
}
