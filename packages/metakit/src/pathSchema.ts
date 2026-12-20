/**
 * What a path needs of the Schema it is built from, read once when the path
 * is built: whether the value there is an `Option`, and the Schema of each
 * field under it. A path keeps the answer, so reading or writing it reads no
 * Schema, and a page that builds paths with no Schema (`Path.of`) keeps none
 * of this module.
 */
import { Option, SchemaAST } from 'effect'
import { append, optionShape, presentMembers } from './absenceShape.js'
import { formsOf } from './absenceShape.js'
import type { HeldRead, HeldSetAccess, PathNode } from './nodeTree.js'
import { formsJoined } from './readFormsJoin.js'
import type { WriteHolds } from './writeHolds.js'
import {
  KEYED_ANNOTATION_KEY,
  keyedListOf,
  ownValue,
  setInfoOf,
  type SetListInfo,
} from './pathSchemaLists.js'

export {
  isKeyedCheckId,
  KEYED_ANNOTATION_KEY,
  keyedListOf,
  ownValue,
  SET_ANNOTATION_KEY,
  type SetListInfo,
  setListOf,
} from './pathSchemaLists.js'

// Captured here when MetaKit loads, not from `platform.ts`, which a page that reads paths keeps off.
const hasOwn = Object.hasOwn // at load
const apply = Reflect.apply // at load
const create = Object.create // at load
const protoOf = Object.getPrototypeOf // at load
const assign = Object.assign // at load
const freeze = Object.freeze // at load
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
  /** How a read takes the value there (`formOf`). */
  readonly form: HeldRead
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

/** A key an Effect `Option` may answer a struct's check for. */
const isOptionKey = (name: string): boolean => name === '_tag' || name === 'value' || name === '_id'

/**
 * Whether a value `ast` admits may be an Effect `Option`, which `Schema.is`
 * does not tell from a value it declares: a record with no required field of
 * its own, `Unknown`, `Any`, a declaration.
 */
const admitsOption = (ast: SchemaAST.AST): boolean => {
  const members = presentMembers(ast)
  for (let at = 0; at < members.length; at++) {
    const member = members[at]!
    if (SchemaAST.isObjects(member)) {
      const signatures = member.propertySignatures
      let own = false
      for (let each = 0; each < signatures.length && !own; each++) {
        const prop = signatures[each]!
        own =
          typeof prop.name === 'string' &&
          !isOptionKey(prop.name) &&
          !formsOf(prop.type).forms.omitted
      }
      if (!own) return true
    } else if (!(
      SchemaAST.isArrays(member) ||
      SchemaAST.isString(member) ||
      SchemaAST.isNumber(member) ||
      SchemaAST.isBoolean(member) ||
      SchemaAST.isLiteral(member) ||
      SchemaAST.isBigInt(member) ||
      SchemaAST.isSymbol(member) ||
      SchemaAST.isTemplateLiteral(member) ||
      SchemaAST.isEnum(member)
    ))
      return true
  }
  return false
}

/**
 * How a read takes a value of `ast` (`Node.HeldRead`): an `Option` opened
 * where it declares one, as one of its members included; refused where it
 * declares none and admits a value an `Option` could be; the value itself
 * otherwise.
 */
export const formOf = (ast: SchemaAST.AST): HeldRead =>
  formsOf(ast).forms.none ? 'option' : admitsOption(ast) ? 'value' : 'exact'

/**
 * The read forms of a path node over `segments` whose end is `ast`, as
 * `Path.make` writes them: each position above the end storage, since no
 * Schema is carried there, and the end read as `ast` declares. A node built
 * with no Schema (`Option.none()`) carries none, which reads as storage
 * throughout, so asking here is how a builder says so.
 */
export const readForms = (
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST>,
): { readonly forms?: ReadonlyArray<HeldRead> } =>
  Option.isNone(ast) ? {} : { forms: freeze(formsEnding(segments, formOf(ast.value))) }

/** A position per segment read as storage, then the end read as `end`. */
const formsEnding = (segments: ReadonlyArray<string>, end: HeldRead): Array<HeldRead> => {
  const forms: Array<HeldRead> = []
  for (let at = 0; at < segments.length; at++) append(forms, 'storage')
  append(forms, end)
  return forms
}

/** Every position of a read over `segments` as storage, the end included: what a node with no `forms` reads. */
const storedForms = (segments: ReadonlyArray<string>): ReadonlyArray<HeldRead> =>
  formsEnding(segments, 'storage')

const allStorage = (forms: ReadonlyArray<HeldRead>): boolean => {
  for (let at = 0; at < forms.length; at++) if (forms[at] !== 'storage') return false
  return true
}

/**
 * The read forms of a read that goes along `path` and on along `segments` to
 * an end of `ast`, joined as `Path.compose` joins two paths (`formsJoined`);
 * none where every position is storage.
 */
export const joinedReadForms = (
  path: PathNode,
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST>,
): { readonly forms?: ReadonlyArray<HeldRead> } => {
  const forms = formsJoined(
    path.forms ?? storedForms(path.segments),
    readForms(segments, ast).forms ?? storedForms(segments),
  )
  return allStorage(forms) ? {} : { forms: freeze(forms) }
}

/** What a path's own reads and writes need of `ast`: all `Path.make` reads, so a step that makes paths keeps no field reader. */
export const readOf = (ast: SchemaAST.AST): PathRead => ({
  ast: readerAst(ast),
  rawAst: ast,
  option: optionShape(ast).isOption,
  set: setOf(ast),
  form: formOf(ast),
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
    form: formOf(ast),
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
    const keyed: unknown = ownValue(ast.annotations, KEYED_ANNOTATION_KEY)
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
