/**
 * Where a Schema's AST declares a list held other than as an array: a keyed
 * list (`Arr.keyed`) or a set (`Sets.of`), read off the declaration's own
 * annotations. Every reader of a path asks it (`pathSchema.ts`), and so does
 * a step's check of the list, so it calls only built-ins captured at load.
 */
import { Option, SchemaAST } from 'effect'
import { append } from './absenceShape.js'

// Captured when MetaKit loads, not from `platform.ts`, which a page that reads paths keeps off.
const hasOwn = Object.hasOwn // at load
const apply = Reflect.apply // at load
const create = Object.create // at load
const protoOf = Object.getPrototypeOf // at load
const assign = Object.assign // at load
const WeakMapOf = WeakMap // at load
const descriptorOf = Object.getOwnPropertyDescriptor // at load

/** What `from` holds at its own data property `key` (a Schema's annotation), never read through its prototype; undefined otherwise. */
export const ownValue = (from: unknown, key: PropertyKey): unknown => {
  if (typeof from !== 'object' || from === null) return undefined
  const descriptor = descriptorOf(from, key)
  return descriptor !== undefined && hasOwn(descriptor, 'value') ? descriptor.value : undefined
}
const weakGet = /* @__PURE__ */ (() => WeakMap.prototype.get)() // at load
const weakSet = /* @__PURE__ */ (() => WeakMap.prototype.set)() // at load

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
  const keyed: unknown = ownValue(ast.annotations, KEYED_ANNOTATION_KEY)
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

/** The annotation key under which `Expr.refine` stores its `Node` on a `SchemaAST.Filter`. */
export const REFINEMENT_ANNOTATION_KEY = 'metakit/expr' as const

/** The annotation key of a set declared with `Sets.of`. */
export const SET_ANNOTATION_KEY = 'metakit/set' as const

export interface SetListInfo {
  readonly element: SchemaAST.AST
  readonly list: SchemaAST.Arrays
  readonly fromArray: (items: ReadonlyArray<unknown>) => unknown
  readonly hold: (value: unknown, previous?: unknown) => unknown
}

export const setInfoOf = (ast: SchemaAST.AST): SetListInfo | undefined => {
  if (!SchemaAST.isDeclaration(ast)) return undefined
  const ann = ast.annotations
  // cast: `Sets.of` stores its set's reading under this key
  const set = ownValue(ann, SET_ANNOTATION_KEY) as SetListInfo | undefined
  if (set !== undefined) return set
  const id = ownValue(ownValue(ann, 'representation'), 'id')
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
