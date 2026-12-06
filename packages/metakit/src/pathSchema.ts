/**
 * What a path needs of the Schema it is built from, read once when the path
 * is built: whether the value there is an `Option`, and the Schema of each
 * field under it. A path keeps the answer, so reading or writing it reads no
 * Schema, and a page that builds paths with no Schema (`Path.of`) keeps none
 * of this module.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner, optionShape } from './absenceShape.js'
import { registerHashSetFrom } from './pathStore.js'

/** What a path's own reads and writes need of its Schema. */
export interface PathRead {
  readonly ast: SchemaAST.AST
  /** The value is an Effect `Option`: a write of null stores none, and of a value some. */
  readonly option: boolean
  /** When the declared Schema is a `ReadonlySet` or `HashSet`, rebuilds the set from an array. */
  readonly setFrom?: (items: ReadonlyArray<unknown>) => unknown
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
export const readOf = (ast: SchemaAST.AST): PathRead => {
  const setFrom = setRebuilderOf(ast)
  return {
    ast: readerAst(ast),
    option: optionShape(ast).isOption,
    ...(setFrom === undefined ? {} : { setFrom }),
  }
}

/** Reads, once, what an accessor over `ast` needs of it; each field's `PathSchema` when it is first asked for. */
export const schemaOf = (ast: SchemaAST.AST, underOption = false): PathSchema => {
  const absence = optionShape(ast)
  const fields = propertyAsts(ast)
  const setFrom = setRebuilderOf(ast)
  const children = new Map<string, PathSchema>() // state: each field's PathSchema, so a field asked for twice is read once
  return {
    ast: readerAst(ast),
    option: absence.isOption,
    ...(setFrom === undefined ? {} : { setFrom }),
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

const admitsNull = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) ||
  SchemaAST.isUndefined(ast) ||
  (SchemaAST.isUnion(ast) && ast.types.some(admitsNull))

/** The struct a path into `ast` reads fields of: through an `Option` and a null or absent alternative. */
const structOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return structOf(inner.value)
  if (SchemaAST.isObjects(ast)) return Option.some(ast)
  if (!SchemaAST.isUnion(ast)) return Option.none()
  const present = ast.types.filter(member => !admitsNull(member))
  return present.length === 1 ? structOf(present[0]!) : Option.none()
}

/** The structs of a union a path reads fields of, through an `Option` and a null or absent alternative; empty where any member is not one. */
const unionStructs = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Objects> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return unionStructs(inner.value)
  if (!SchemaAST.isUnion(ast)) return []
  const present = ast.types.filter(member => !admitsNull(member))
  return present.every(SchemaAST.isObjects) ? present : []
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

/** The members of `ast` a path reads a value of: through an `Option`, without null and undefined. */
const presentMembers = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return presentMembers(inner.value)
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap(presentMembers)
  return admitsNull(ast) ? [] : [ast]
}

/** The annotation and representation identity of a list declared with `Arr.keyed`. */
export const KEYED_ANNOTATION_KEY = 'metakit/keyed' as const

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

const READONLY_SET_ID = 'effect/schema/ReadonlySet'
const HASH_SET_ID = 'effect/schema/HashSet'

export interface SetListInfo {
  readonly kind: 'ReadonlySet' | 'HashSet'
  readonly element: SchemaAST.AST
  readonly list: SchemaAST.Arrays
  readonly fromArray: (items: ReadonlyArray<unknown>) => unknown
}

const setLists = new WeakMap<SchemaAST.AST, SetListInfo>() // state: one list AST per set declaration, which readers compare by identity

/**
 * The kind, element AST, list AST, and array-to-set builder of a declaration
 * made by `Schema.ReadonlySet` or `Schema.HashSet`; none for any other AST.
 */
export const setListOf = (ast: SchemaAST.AST): Option.Option<SetListInfo> => {
  if (!SchemaAST.isDeclaration(ast) || ast.typeParameters.length !== 1) return Option.none()
  const known = setLists.get(ast)
  if (known !== undefined) return Option.some(known)
  const repr: unknown = ast.annotations?.representation
  if (typeof repr !== 'object' || repr === null || !('id' in repr)) return Option.none()
  const id = (repr as { readonly id?: unknown }).id
  if (id !== READONLY_SET_ID && id !== HASH_SET_ID) return Option.none()
  const element = ast.typeParameters[0]!
  const toCodec: unknown = ast.annotations?.toCodec
  if (typeof toCodec !== 'function') return Option.none()
  // Effect's `ReadonlySet` and `HashSet` carry `toCodec`, which builds the element array AST
  // and its decode transform without importing `Schema` or `HashSet` on pages that use neither.
  const link = (
    toCodec as (params: ReadonlyArray<{ readonly ast: SchemaAST.AST }>) => {
      readonly to?: SchemaAST.AST
      readonly transformation?: {
        readonly decode?: { readonly transform?: (items: ReadonlyArray<unknown>) => unknown }
      }
    }
  )([{ ast: element }])
  if (link.to === undefined || !SchemaAST.isArrays(link.to)) return Option.none()
  const fromArray = link.transformation?.decode?.transform
  if (typeof fromArray !== 'function') return Option.none()
  if (id === HASH_SET_ID) registerHashSetFrom(fromArray)
  const entry: SetListInfo = {
    kind: id === READONLY_SET_ID ? 'ReadonlySet' : 'HashSet',
    element,
    list: link.to,
    fromArray,
  }
  setLists.set(ast, entry)
  return Option.some(entry)
}

/** Rebuilds a set from an array when `ast` (possibly inside `Option` or a nullable union) declares a `ReadonlySet` or `HashSet`. */
const setRebuilderOf = (
  ast: SchemaAST.AST,
): ((items: ReadonlyArray<unknown>) => unknown) | undefined => {
  const present = presentMembers(ast)
  if (present.length !== 1) return undefined
  return Option.match(setListOf(present[0]!), {
    onNone: () => undefined,
    onSome: ({ fromArray }) => fromArray,
  })
}

/**
 * What a reader of a Schema's AST reads at a node: a list declared with
 * `Arr.keyed`, which the state holds as a `Keyed`, is read as the list of its
 * rows with the key on its uniqueness check, and a declared `ReadonlySet` or
 * `HashSet` is read as the list of its elements, so every reader of a list
 * reads either as one; a nullable one stays nullable. A reader that walks an
 * AST calls it on each node it inspects; a path's readers call it through
 * `schemaOf` and `readOf`.
 */
export const readerAst = (ast: SchemaAST.AST): SchemaAST.AST => {
  if (SchemaAST.isDeclaration(ast)) {
    const keyed = keyedListOf(ast)
    if (Option.isSome(keyed)) return keyed.value.list
    const set = setListOf(ast)
    if (Option.isSome(set)) return set.value.list
    return ast
  }
  if (!SchemaAST.isUnion(ast)) return ast
  const types = ast.types.map(readerAst)
  return types.every((type, index) => type === ast.types[index]) ? ast : new SchemaAST.Union(types)
}

const propertyAsts = (ast: SchemaAST.AST): ReadonlyMap<string, SchemaAST.AST> => {
  const map = new Map<string, SchemaAST.AST>()
  // A tuple's fixed positions, each by its index, as JavaScript names an array's element.
  const tuples = presentMembers(ast).filter(SchemaAST.isArrays)
  if (tuples.length === 1) {
    tuples[0]!.elements.forEach((element, index) => map.set(String(index), element))
    return map
  }
  const struct = structOf(ast)
  if (Option.isNone(struct)) return sharedAsts(unionStructs(ast))
  for (const prop of struct.value.propertySignatures) {
    if (typeof prop.name === 'string') map.set(prop.name, prop.type)
  }
  return map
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
