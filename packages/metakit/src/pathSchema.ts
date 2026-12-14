/**
 * What a path needs of the Schema it is built from, read once when the path
 * is built: whether the value there is an `Option`, and the Schema of each
 * field under it. A path keeps the answer, so reading or writing it reads no
 * Schema, and a page that builds paths with no Schema (`Path.of`) keeps none
 * of this module.
 */
import { Option, SchemaAST } from 'effect'
import { append, hasPassed, optionInner, optionShape, type Passed, put } from './absenceShape.js'
import type { HeldSetAccess } from './nodeTree.js'
import { readable } from './pathStore.js'
import type { WriteHolds } from './writeHolds.js'

// Captured here when MetaKit loads, not from `platform.ts`, which a page that reads paths keeps off:
// a step's write calls `holdOptionAst` after a trap may have swapped a global.
const hasOwn = Object.hasOwn // at load
const isArray = Array.isArray // at load
const same = Object.is // at load
const apply = Reflect.apply // at load
const create = Object.create // at load
const protoOf = Object.getPrototypeOf // at load
const assign = Object.assign // at load
const ownNames = Object.keys // at load
const asText = String // at load
const MapOf = Map // at load
const mapGet = Map.prototype.get // at load
const mapSet = Map.prototype.set // at load
const SetOf = Set // at load
const WeakMapOf = WeakMap // at load
const weakGet = WeakMap.prototype.get // at load
const weakSet = WeakMap.prototype.set // at load
const setAdd = Set.prototype.add // at load
const setHas = Set.prototype.has // at load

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
  const children = new MapOf<string, PathSchema>() // state: each field's PathSchema, so a field asked for twice is read once
  return {
    ast: readerAst(ast),
    rawAst: ast,
    option: absence.isOption,
    set: setOf(ast),
    nullableOption: absence.isNullableOption,
    nestedOption: absence.isNestedOption,
    underOption,
    field: name => {
      const known: PathSchema | undefined = apply(mapGet, children, [name])
      if (known !== undefined) return Option.some(known)
      const child: SchemaAST.AST | undefined = apply(mapGet, fields, [name])
      if (child === undefined) return Option.none()
      const read = schemaOf(child, underOption || absence.isOption)
      apply(mapSet, children, [name, read])
      return Option.some(read)
    },
  }
}

/** The members of `ast` a path reads a value of: through an `Option`, without null and undefined. */
const presentMembers = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const out: Array<SchemaAST.AST> = []
  presentMembersInto(out, ast)
  return out
}

const presentMembersInto = (out: Array<SchemaAST.AST>, ast: SchemaAST.AST): void => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) presentMembersInto(out, inner.value)
  else if (SchemaAST.isUnion(ast)) {
    const types = ast.types
    for (let at = 0, length = types.length; at < length; at++) presentMembersInto(out, types[at]!)
  } else if (!SchemaAST.isNull(ast) && !SchemaAST.isUndefined(ast)) append(out, ast)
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
  const map = new MapOf<string, SchemaAST.AST>()
  if (members.length === 0) return map
  const first = members[0]!
  const signatures = first.propertySignatures
  for (let at = 0, length = signatures.length; at < length; at++) {
    const prop = signatures[at]!
    const name = prop.name
    if (typeof name !== 'string') continue
    const types: Array<SchemaAST.AST> = [prop.type]
    for (let each = 1; each < members.length; each++) {
      const others = members[each]!.propertySignatures
      for (let index = 0; index < others.length; index++) {
        if (others[index]!.name === name) {
          append(types, others[index]!.type)
          break
        }
      }
    }
    if (types.length !== members.length) continue
    let allSame = true
    let allLiteral = true
    for (let index = 0; index < types.length; index++) {
      const type = types[index]!
      if (type !== prop.type) allSame = false
      if (!(SchemaAST.isLiteral(type) && !SchemaAST.isOptional(type))) allLiteral = false
    }
    if (allSame) apply(mapSet, map, [name, prop.type])
    else if (allLiteral) apply(mapSet, map, [name, new SchemaAST.Union(types)])
  }
  return map
}

/** The annotation and representation identity of a list declared with `Arr.keyed`. */
export const KEYED_ANNOTATION_KEY = 'metakit/keyed' as const

/** Whether `id` is the representation identity of `Arr.keyed`'s uniqueness check. */
export const isKeyedCheckId = (id: unknown): boolean => id === KEYED_ANNOTATION_KEY

const withDeclaredChecks = new WeakMapOf<SchemaAST.AST, SchemaAST.Arrays>() // state: one list AST per declaration, which readers compare by identity

/**
 * The list of a declaration made by `Arr.keyed` with the checks the declaration
 * itself carries (`Arr.keyed(Row, key).check(Schema.isMaxLength(8))`) appended, so a
 * reader of the list reads its length bound as it reads an array's.
 */
const listWithChecks = (declaration: SchemaAST.Declaration, list: SchemaAST.Arrays) => {
  const own = declaration.checks
  if (own === undefined) return list
  const known: SchemaAST.Arrays | undefined = apply(weakGet, withDeclaredChecks, [declaration])
  if (known !== undefined) return known
  // cast: a copy of the list node with more checks. Built from the node's own prototype, not
  // `new SchemaAST.Arrays`, which every page that reads a path would carry (4.5 kB).
  const checks: Array<NonNullable<SchemaAST.Arrays['checks']>[number]> = []
  const before = list.checks ?? []
  for (let at = 0; at < before.length; at++) append(checks, before[at]!)
  for (let at = 0; at < own.length; at++) append(checks, own[at]!)
  const made: SchemaAST.Arrays = assign(create(protoOf(list)), list, { checks })
  apply(weakSet, withDeclaredChecks, [declaration, made])
  return made
}

/**
 * The key field and the list AST of a declaration made by `Arr.keyed`, with the
 * checks of the declaration itself on the list; none for any other AST.
 */
export const keyedListOf = (
  ast: SchemaAST.AST,
): Option.Option<{
  readonly field: string
  readonly list: SchemaAST.Arrays
  /** The key is a `Key.by` selection, which `field` names by its shape and no row holds at that field. */
  readonly selected: boolean
}> => {
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const keyed: unknown = ast.annotations?.[KEYED_ANNOTATION_KEY]
  if (
    typeof keyed !== 'object' ||
    keyed === null ||
    !(hasOwn(keyed, 'list') && hasOwn(keyed, 'field'))
  ) {
    return Option.none()
  }
  // cast: `Arr.keyed` stores its key field, the AST of its list and any structured key under this key
  const { field, list, structured } = keyed as {
    readonly field: string
    readonly list: SchemaAST.Arrays
    readonly structured?: unknown
  }
  return Option.some({ field, list: listWithChecks(ast, list), selected: structured !== undefined })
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
    throw new Error(
      `[metakit] Schema.${id === 'effect/schema/ReadonlySet' ? 'ReadonlySet' : 'HashSet'}: use Sets.of`,
    )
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
  for (let at = 0; at < present.length; at++) only = setInfoOf(present[at]!)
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
  const types: Array<SchemaAST.AST> = []
  let changed = false
  for (let at = 0, length = ast.types.length; at < length; at++) {
    const type = readerAst(ast.types[at]!)
    if (type !== ast.types[at]) changed = true
    append(types, type)
  }
  return changed ? new SchemaAST.Union(types) : ast
}

const propertyAsts = (ast: SchemaAST.AST): ReadonlyMap<string, SchemaAST.AST> => {
  const present = presentMembers(ast)
  const map = new MapOf<string, SchemaAST.AST>()
  if (present.length === 1) {
    const only = present[0]!
    // A tuple's fixed positions, each by its index, as JavaScript names an array's element.
    if (SchemaAST.isArrays(only)) {
      for (let at = 0; at < only.elements.length; at++)
        apply(mapSet, map, [asText(at), only.elements[at]!])
    } else if (SchemaAST.isObjects(only)) {
      for (let at = 0; at < only.propertySignatures.length; at++) {
        const prop = only.propertySignatures[at]!
        if (typeof prop.name === 'string') apply(mapSet, map, [prop.name, prop.type])
      }
    }
    return map
  }
  if (present.length <= 1) return map
  const structs: Array<SchemaAST.Objects> = []
  for (let at = 0; at < present.length; at++) {
    const member = present[at]!
    if (!SchemaAST.isObjects(member)) return map
    append(structs, member)
  }
  return sharedAsts(structs)
}

/** The names of the fields the Schema `ast` declares, where it is one struct (or an `Option` or nullable of one); none where it is not known to be. */
export const declaredFields = (
  ast: Option.Option<SchemaAST.AST>,
): Option.Option<ReadonlySet<string>> =>
  Option.map(Option.flatMap(ast, structOf), struct => {
    const names = new SetOf<string>()
    const signatures = struct.propertySignatures
    for (let at = 0; at < signatures.length; at++) {
      const name = signatures[at]!.name
      if (typeof name === 'string') apply(setAdd, names, [name])
    }
    return names
  })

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
  seen: Set<SchemaAST.AST> = new SetOf(),
): HoldPlanResolver | undefined => {
  if (apply(setHas, seen, [ast])) return undefined
  apply(setAdd, seen, [ast])
  if (SchemaAST.isSuspend(ast)) return findHoldPlanOf(ast.thunk(), seen)
  if (SchemaAST.isDeclaration(ast)) {
    const keyed: unknown = ast.annotations?.[KEYED_ANNOTATION_KEY]
    if (typeof keyed === 'object' && keyed !== null && hasOwn(keyed, 'holdPlanOf')) {
      // cast: `Arr.keyed` stores its hold-plan resolver under this key
      const resolver = (keyed as { readonly holdPlanOf?: unknown }).holdPlanOf
      if (typeof resolver === 'function') return resolver as HoldPlanResolver
    }
    const set = setInfoOf(ast)
    if (set !== undefined) return set.holdsOf
    for (let at = 0; at < ast.typeParameters.length; at++) {
      const found = findHoldPlanOf(ast.typeParameters[at]!, seen)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (SchemaAST.isUnion(ast)) {
    for (let at = 0; at < ast.types.length; at++) {
      const found = findHoldPlanOf(ast.types[at]!, seen)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (SchemaAST.isArrays(ast)) {
    for (let at = 0; at < ast.elements.length; at++) {
      const found = findHoldPlanOf(ast.elements[at]!, seen)
      if (found !== undefined) return found
    }
    for (let at = 0; at < ast.rest.length; at++) {
      const found = findHoldPlanOf(ast.rest[at]!, seen)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (SchemaAST.isObjects(ast)) {
    for (let at = 0; at < ast.propertySignatures.length; at++) {
      const found = findHoldPlanOf(ast.propertySignatures[at]!.type, seen)
      if (found !== undefined) return found
    }
    for (let at = 0; at < ast.indexSignatures.length; at++) {
      const found = findHoldPlanOf(ast.indexSignatures[at]!.type, seen)
      if (found !== undefined) return found
    }
  }
  return undefined
}

const unwrapSuspendAst = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  let passed: Passed | undefined
  while (SchemaAST.isSuspend(current) && !hasPassed(passed, current)) {
    passed = { node: current, before: passed }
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
  ancestors?: Passed,
): unknown => {
  const current = unwrapSuspendAst(ast)
  if (hasPassed(ancestors, current)) return value
  const nextAncestors: Passed = { node: current, before: ancestors }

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
    if (prevIsOpt && prevInner !== null && same(prevInner, kept)) return previous
    if (valueIsOpt && same(raw, kept)) return value
    return Option.some(kept)
  }

  if (value === null || typeof value !== 'object') return value

  if (Option.isOption(value)) {
    if (Option.isNone(value)) return value
    if (SchemaAST.isUnion(current)) {
      const optMembers: Array<SchemaAST.AST> = []
      for (let at = 0, length = current.types.length; at < length; at++) {
        const inner = optionInner(unwrapSuspendAst(current.types[at]!))
        if (Option.isSome(inner)) append(optMembers, inner.value)
      }
      if (optMembers.length === 1) {
        const kept = holdOptionAst(value.value, optMembers[0]!, undefined, nextAncestors)
        return same(kept, value.value) ? value : Option.some(kept)
      }
    }
    return value
  }

  if (isArray(value)) {
    const arrays: Array<SchemaAST.Arrays> = []
    const present = presentMembers(current)
    for (let at = 0; at < present.length; at++) {
      const member = unwrapSuspendAst(present[at]!)
      if (SchemaAST.isArrays(member)) append(arrays, member)
    }
    if (arrays.length !== 1) return value
    const arr = arrays[0]!
    const prevArr = isArray(readable(previous))
      ? (readable(previous) as ReadonlyArray<unknown>)
      : undefined
    let next: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const slot = i < arr.elements.length ? arr.elements[i] : arr.rest[0]
      if (slot === undefined) continue
      const kept = holdOptionAst(value[i], slot, prevArr?.[i], nextAncestors)
      if (same(kept, value[i])) continue
      if (next === undefined) {
        // A copy of `value`, element by element, holes kept: no `slice`, no setter.
        next = []
        next.length = value.length
        for (let each = 0; each < value.length; each++)
          if (hasOwn(value, each)) put(next, each, value[each])
      }
      put(next, i, kept)
    }
    return next ?? value
  }

  const members = presentMembers(current)
  const structs: Array<SchemaAST.Objects> = []
  for (let at = 0; at < members.length; at++) {
    const member = unwrapSuspendAst(members[at]!)
    if (SchemaAST.isObjects(member)) append(structs, member)
  }
  if (structs.length === 0) return value
  const record = value as Readonly<Record<string, unknown>>
  let targetStruct: SchemaAST.Objects | undefined
  if (structs.length === 1) targetStruct = structs[0]!
  else {
    for (let at = 0; at < structs.length && targetStruct === undefined; at++) {
      const signatures = structs[at]!.propertySignatures
      for (let index = 0; index < signatures.length; index++) {
        const p = signatures[index]!
        if (
          typeof p.name === 'string' &&
          SchemaAST.isLiteral(p.type) &&
          !SchemaAST.isOptional(p.type) &&
          hasOwn(record, p.name) &&
          same(record[p.name], p.type.literal)
        ) {
          targetStruct = structs[at]!
          break
        }
      }
    }
  }
  if (targetStruct === undefined) return value
  const prevRaw = readable(previous)
  const prevRec =
    prevRaw !== null && typeof prevRaw === 'object'
      ? (prevRaw as Readonly<Record<string, unknown>>)
      : undefined
  let next: Record<string, unknown> | undefined
  const known = new SetOf<string>()
  for (let at = 0; at < targetStruct.propertySignatures.length; at++) {
    const prop = targetStruct.propertySignatures[at]!
    if (typeof prop.name !== 'string') continue
    apply(setAdd, known, [prop.name])
    if (!hasOwn(record, prop.name)) continue
    const prevField =
      prevRec !== undefined && hasOwn(prevRec, prop.name) ? prevRec[prop.name] : undefined
    const kept = holdOptionAst(record[prop.name], prop.type, prevField, nextAncestors)
    if (same(kept, record[prop.name])) continue
    next ??= { ...record }
    put(next, prop.name, kept)
  }
  const restTypes: Array<SchemaAST.AST> = []
  for (let at = 0; at < targetStruct.indexSignatures.length; at++) {
    const sig = targetStruct.indexSignatures[at]!
    if (!SchemaAST.isSymbol(unwrapSuspendAst(sig.parameter))) append(restTypes, sig.type)
  }
  if (restTypes.length > 0) {
    const restAst = restTypes.length === 1 ? restTypes[0]! : new SchemaAST.Union(restTypes)
    const keys = ownNames(record)
    for (let at = 0; at < keys.length; at++) {
      const key = keys[at]!
      if (apply(setHas, known, [key])) continue
      const prevField = prevRec !== undefined && hasOwn(prevRec, key) ? prevRec[key] : undefined
      const kept = holdOptionAst(record[key], restAst, prevField, nextAncestors)
      if (same(kept, record[key])) continue
      next ??= { ...record }
      put(next, key, kept)
    }
  }
  return next ?? record
}
