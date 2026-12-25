import { keyedDeclarations, type StructuredKey } from './keySelection.js'
import { Option, SchemaAST } from 'effect'
import { apply, descriptorOf, facts, freeze, hasOwn, marks, protoOf } from './platform.js'

/** What `from` holds at its own data property `key` (a Schema's annotation), never read through its prototype; undefined otherwise. */
export const ownValue = (from: unknown, key: PropertyKey): unknown => {
  if (typeof from !== 'object' || from === null) return undefined
  const descriptor = descriptorOf(from, key)
  return descriptor !== undefined && hasOwn(descriptor, 'value') ? descriptor.value : undefined
}

/** The annotation and representation identity of a list declared with `Arr.keyed`. */
export const KEYED_ANNOTATION_KEY = 'metakit/keyed' as const

/** Whether `id` is the representation identity of `Arr.keyed`'s uniqueness check. */
export const isKeyedCheckId = (id: unknown): boolean => id === KEYED_ANNOTATION_KEY

export interface KeyedListInfo {
  readonly field: string
  readonly structured: StructuredKey | undefined
  readonly list: SchemaAST.Arrays
  readonly rows: (rows: ReadonlyArray<unknown>) => unknown
}

export const SET_ANNOTATION_KEY = 'metakit/set' as const

export interface SetListInfo {
  readonly element: SchemaAST.AST
  readonly list: SchemaAST.Arrays
  readonly fromArray: (items: ReadonlyArray<unknown>) => unknown
  readonly hold: (value: unknown, previous?: unknown) => unknown
}

type Collection =
  | { readonly key: typeof KEYED_ANNOTATION_KEY; readonly info: KeyedListInfo }
  | { readonly key: typeof SET_ANNOTATION_KEY; readonly info: SetListInfo }

interface Origin {
  readonly identity: unknown
  readonly accepts: (member: SchemaAST.AST) => boolean
  readonly collection: Collection
  readonly remember: (member: SchemaAST.AST) => void
}

const origins = /* @__PURE__ */ facts<SchemaAST.Declaration['run'], Origin>() // state: one entry per factory parser, retained by refinements only while that parser is live

/** A registered parser still belongs to its collection when annotations are
 * replaced. Only the collection reader may authenticate its descriptor. */
export const collectionParser = (ast: SchemaAST.Declaration): boolean =>
  origins.get(ast.run) !== undefined

/** Effect projects a codec's element to its type without changing its parser.
 * Install this check at declaration so a path alone keeps no Schema conversion. */
export const registerCollection = (ast: SchemaAST.Declaration, collection: Collection): void => {
  const member = ast.typeParameters[0]!
  const projected = projectMember(member)
  const rebuilt = marks()
  const accepts = (actual: SchemaAST.AST) =>
    actual === member || actual === projected || rebuilt.has(actual)
  const identity = freeze(ownValue(ast.annotations, 'representation'))
  origins.set(ast.run, { accepts, collection, identity, remember: rebuilt.add })
}

const originOf = (
  ast: SchemaAST.Declaration,
  origin: Origin | undefined,
  parameters = ast.typeParameters,
  member = parameters[0],
): Origin | undefined => {
  if (origin === undefined) return undefined
  const annotation =
    origin.collection.key === KEYED_ANNOTATION_KEY
      ? ownValue(ast.annotations, KEYED_ANNOTATION_KEY)
      : ownValue(ast.annotations, SET_ANNOTATION_KEY)
  if (annotation !== origin.collection.info) return undefined
  if (member === undefined || parameters.length !== 1 || !origin.accepts(member)) return undefined
  return origin
}

/** Map only with Effect's implementation. An own or inherited caller-defined
 * recur method cannot attest a different member on behalf of the parser. */
interface Recurs {
  readonly recur: (visit: (child: SchemaAST.AST) => SchemaAST.AST) => SchemaAST.AST
}

const recurs = (proto: object): proto is Recurs => typeof ownValue(proto, 'recur') === 'function'

const childPrototype = (ast: SchemaAST.AST): object | undefined => {
  if (SchemaAST.isDeclaration(ast)) return SchemaAST.Declaration.prototype
  if (SchemaAST.isObjects(ast)) return SchemaAST.Objects.prototype
  if (SchemaAST.isArrays(ast)) return SchemaAST.Arrays.prototype
  if (SchemaAST.isUnion(ast)) return SchemaAST.Union.prototype
  if (SchemaAST.isSuspend(ast)) return SchemaAST.Suspend.prototype
  return undefined
}

// A leaf has no traversal. Even an inherited getter would be called by Effect.
const leafOverrides = (node: object): boolean => {
  const visited = marks()
  for (let current: object | null = node; current !== null; current = protoOf(current)) {
    if (visited.has(current) || hasOwn(current, 'recur')) return true
    visited.add(current)
  }
  return false
}

// Effect's toType calls each node's recur. A rebuilt struct can have
// inherited an override through Effect's shallow copy. Validate that walk
// before granting its result a collection identity. Suspensions stay lazy.
const projectMember = (member: SchemaAST.AST): SchemaAST.AST => {
  const seen = marks()
  const visit = (node: SchemaAST.AST): SchemaAST.AST => {
    if (seen.has(node)) return node
    seen.add(node)
    const proto = childPrototype(node)
    if (
      proto === undefined ? leafOverrides(node) : hasOwn(node, 'recur') || protoOf(node) !== proto
    )
      throw new Error('[metakit] a collection member overrides Effect child traversal')
    if (proto !== undefined && !SchemaAST.isSuspend(node)) {
      if (!recurs(proto)) throw new Error('[metakit] missing Effect child traversal')
      apply(proto.recur, node, [visit])
    }
    return node
  }
  return SchemaAST.toType(visit(member))
}

export const mapChildren = (
  source: SchemaAST.AST,
  visit: (child: SchemaAST.AST) => SchemaAST.AST,
): SchemaAST.AST => {
  const proto = childPrototype(source)
  if (proto === undefined) return source
  if (!recurs(proto)) throw new Error('[metakit] missing Effect child traversal')
  if (!SchemaAST.isDeclaration(source)) return apply(proto.recur, source, [visit])
  const run = source.run
  const parameters = source.typeParameters
  const member = parameters[0]
  if (member === undefined) return apply(proto.recur, source, [visit])
  const origin = originOf(source, origins.get(run), parameters, member)
  if (origin === undefined) return apply(proto.recur, source, [visit])
  const child = visit(member)
  if (child === member) return source
  const result = new SchemaAST.Declaration(
    [child],
    run,
    source.annotations,
    source.checks,
    undefined,
    source.context,
    source.encodingChecks,
    source.encodingRun,
  )
  // An Effect Suspend is projected afresh after a rebuild. Its enclosing
  // member, too, then has a distinct type-side identity.
  const projected = projectMember(child)
  origin.remember(child)
  origin.remember(projected)
  return result
}

/** Only the factory can show that a parser cannot admit a plain Some or None. */
export const madeCollection = (ast: SchemaAST.Declaration): boolean => {
  const run = ast.run
  const origin = originOf(ast, origins.get(run))
  if (origin === undefined) return false
  return origin.collection.key === SET_ANNOTATION_KEY || keyedDeclarations.get(run) !== undefined
}

/** Effect projects the representation annotation alone. A replacement can hide
 * the parser's actual collection, and a copied identity cannot confer it. */
export const collectionIdentified = (
  ast: SchemaAST.Declaration,
  identity: unknown,
  id: unknown,
): boolean => {
  const origin = origins.get(ast.run)
  if (origin !== undefined) return identity === origin.identity && madeCollection(ast)

  return id !== KEYED_ANNOTATION_KEY && id !== 'effect/schema/ReadonlySet'
}

const required = (ast: SchemaAST.Declaration, key: Collection['key']): Collection | undefined => {
  const registered = origins.get(ast.run)
  if (registered === undefined || registered.collection.key !== key) return undefined
  const made = originOf(ast, registered)
  if (made === undefined) {
    const factory = key === KEYED_ANNOTATION_KEY ? 'Arr.keyed' : 'Sets.of'
    throw new Error(`[metakit] the collection declaration is not one ${factory} made`)
  }
  return made.collection
}

export const keyedInfoOf = (ast: SchemaAST.AST): KeyedListInfo | undefined => {
  if (!SchemaAST.isDeclaration(ast)) return undefined
  const made = required(ast, KEYED_ANNOTATION_KEY)
  if (made?.key === KEYED_ANNOTATION_KEY) return made.info
  return undefined
}

export const declaredSetInfoOf = (ast: SchemaAST.Declaration): SetListInfo | undefined => {
  const made = required(ast, SET_ANNOTATION_KEY)
  if (made?.key === SET_ANNOTATION_KEY) return made.info
  return undefined
}

/** History can inspect a raw Effect set without granting it a collection parser. */
export const historySetOf = (ast: SchemaAST.AST) => {
  if (!SchemaAST.isDeclaration(ast)) return undefined
  const info = declaredSetInfoOf(ast)
  if (info !== undefined) return { element: info.element, declared: true }
  if (
    ownValue(ownValue(ast.annotations, 'representation'), 'id') === 'effect/schema/ReadonlySet' &&
    ast.typeParameters.length === 1
  )
    return { element: ast.typeParameters[0]!, declared: false }
  return undefined
}
