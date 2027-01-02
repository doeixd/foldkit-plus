/**
 * A Schema MetaKit is given is frozen when it takes it: every AST node its
 * AST reaches, their `checks` and each filter, annotations, encoding links
 * and their transformations and getters, contexts, property and index
 * signatures. A check trusts
 * what passed it, so the check must stay the one that passed it: code that
 * runs during a check (a proxy's trap) can no longer replace a filter's
 * `run` or a node's `checks`. Effect keeps an AST as an immutable value and
 * caches what it derives in `WeakMap`s keyed by the node, never on it, so
 * a frozen Schema decodes, encodes and is read as before
 * (`test/written-isolation-247.test.ts`). A function is neither frozen nor
 * walked: a class a declaration names stays the program's.
 *
 * A Schema is frozen whole or refused. A part no class here makes, as every
 * one of another copy of Effect is, could be changed after the check that
 * trusts it was built. Two places hold what the program put there, which may
 * be of any kind and stays the program's, neither walked nor frozen: the
 * annotations, but for the ones a reader answers from (`READ`), and the
 * Effect that makes a field's default value, which only the program's own
 * `make` runs: a step builds no value from a Schema.
 */
import { Option, Pipeable, SchemaAST } from 'effect'
// By its own entry: named through the index, a page that holds this would carry every transformation Effect has.
import { Middleware, Transformation } from 'effect/SchemaTransformation'
import { claimsEffectAst, isEffectAst } from './effectValue.js'
import { readableNames } from './fieldNames.js'
import {
  freeze,
  hasOwn,
  includes,
  isArray,
  marks,
  objectProto,
  ownKeys,
  protoOf,
  descriptorOf,
} from './platform.js'
import type { Node } from './node.js'
import { KEYED_ANNOTATION_KEY, SET_ANNOTATION_KEY } from './pathSchemaLists.js'

/** The prototypes of the parts of a Schema or a term that are no AST node, each read at load. */
const parts: ReadonlyArray<unknown> = [
  objectProto,
  null,
  SchemaAST.Filter.prototype,
  SchemaAST.FilterGroup.prototype,
  SchemaAST.Link.prototype,
  SchemaAST.Context.prototype,
  SchemaAST.PropertySignature.prototype,
  SchemaAST.IndexSignature.prototype,
  Middleware.prototype,
  Transformation.prototype,
  // A getter is a plain record over this prototype.
  Pipeable.Prototype,
  // A term's node holds its Schema, and what it may leave out, in an `Option`.
  protoOf(Option.none()),
  protoOf(Option.some(null)),
]

/** What the class of every AST node of this copy of Effect extends. */
const nodeProto: unknown = protoOf(SchemaAST.Suspend.prototype)

const whole = marks() // state: the parts of a Schema frozen with all they reach, each once; each dies with its object
const loose = marks() // state: the same of a term, which may hold what is no part; each dies with its object
const plain = marks() // state: the same of what a reader answers from in an annotation, no part of it the program's; each dies with its object

/** Whether a class of this copy of Effect made `value`, an AST node: a spread of one is marked as one and is none. */
const isOurNode = (value: object): value is SchemaAST.AST => {
  const proto: unknown = protoOf(value)
  return typeof proto === 'object' && proto !== null && protoOf(proto) === nodeProto
}

/** Whether `value`, which is no AST node, is a part of a Schema or a term this freezes. */
const isPart = (value: object): boolean => {
  if (isArray(value)) return true
  const proto: unknown = protoOf(value)
  for (let at = 0; at < parts.length; at++) if (parts[at] === proto) return true
  return false
}

/** Why `where` cannot be frozen: a part no class here makes, or, in an annotation a reader answers from, what is no plain data. */
const refused = (where: string, as: number): Error =>
  new Error(
    `[metakit] "${where}" of this Schema cannot be frozen: ${
      as === PART
        ? 'it was made by another copy of effect, or by hand. Load every package from one version of effect'
        : 'annotations that tell one check or type from another hold plain data, and this is a getter or an object of a class. Write it as text, numbers, lists and plain records, a date or a pattern as its text'
    }`,
  )

/**
 * The annotations a reader answers from, frozen whole as the parts are: which check or type it is, what
 * Effect picks a union's member by, and MetaKit's own. The rest is text, a function, `examples`, or `meta`,
 * which nothing answers from, and stays the program's to change: a listing shows it, a test draws values from it. `annotation-reads.test.ts` holds the list.
 */
const READ = [
  'representation',
  '~sentinels',
  'metakit/domain',
  'metakit/expr',
  KEYED_ANNOTATION_KEY,
  SET_ANNOTATION_KEY,
]

/**
 * What a value is held as: by a term, which may hold any kind; a part of a Schema; a part's annotations; the
 * program's own; or data a reader answers from, all of it, whatever its keys are called.
 */
const TERM = 0
const PART = 1
const NOTES = 2
const PROGRAMS = 3
const DATA = 4

/** The classes of Effect that hold annotations, beside every AST node. */
const ANNOTATED: ReadonlyArray<unknown> = [
  SchemaAST.Filter.prototype,
  SchemaAST.FilterGroup.prototype,
  SchemaAST.Context.prototype,
]

/** What the value of `key` is held as in `holder`, held `as`: a name says something only on a class of Effect that has it. */
const heldIn = (holder: object, isNode: boolean, as: number, key: PropertyKey): number => {
  if (as === NOTES) return includes(READ, key) ? DATA : PROGRAMS
  if (as !== PART) return as
  const proto: unknown = protoOf(holder)
  if (key === 'constructorDefault' && proto === SchemaAST.Context.prototype) return PROGRAMS
  return key === 'annotations' && (isNode || includes(ANNOTATED, proto)) ? NOTES : PART
}

/** Freezes `value` and what it reaches. `walked` is each object marked. */
const walk = (value: unknown, held: number, where: string, walked: Array<object>): void => {
  if (typeof value !== 'object' || value === null || held === PROGRAMS) return
  // In a Schema, what says it is a node must be one. A literal or an annotation may spell the same key, and is data.
  const isNode = held === PART ? claimsEffectAst(value) : isEffectAst(value)
  const node = isNode && isOurNode(value) ? value : undefined
  const as = isNode ? PART : held
  if (plain.has(value) || (as !== DATA && whole.has(value)) || (as === TERM && loose.has(value)))
    return
  if (isNode ? node === undefined : !isPart(value)) {
    if (as !== TERM) throw refused(where, isNode ? PART : as)
    return
  }
  const known = as === DATA ? plain : as === PART ? whole : loose
  known.add(value)
  walked[walked.length] = value
  freeze(value)
  const keys = ownKeys(value)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    const name = typeof key === 'string' && !isArray(value) ? key : where
    const descriptor = descriptorOf(value, key)
    if (descriptor === undefined) continue
    if (hasOwn(descriptor, 'value'))
      walk(descriptor.value, heldIn(value, isNode, as, key), name, walked)
    else if (as !== TERM) throw refused(name, as)
  }
  if (node !== undefined) {
    // A suspended node's body is reached through its thunk, which Effect memoizes in a closure.
    if (SchemaAST.isSuspend(node)) walk(node.thunk(), PART, 'thunk', walked)
    walk(SchemaAST.toType(node), PART, where, walked)
  }
}

/** `walk` from `value`, held `as`. Nothing stays marked of one refused, so it is refused each time it is taken. */
const walkAll = (value: unknown, as: number): void => {
  const walked: Array<object> = []
  try {
    walk(value, as, 'ast', walked)
  } catch (thrown) {
    for (let at = 0; at < walked.length; at++) {
      whole.delete(walked[at]!)
      loose.delete(walked[at]!)
      plain.delete(walked[at]!)
    }
    throw thrown
  }
}

/**
 * `schema`, its AST graph frozen, and the type side a check reads
 * (`SchemaAST.toType`, which Effect derives once per node); given back so a
 * definition freezes where it reads. Throws, naming where, for one that
 * holds a part of another copy of Effect, whose `ast` is no AST, or that
 * declares a field by a name no read gives back (`readableNames`).
 */
export const frozen = <S extends { readonly ast: SchemaAST.AST }>(schema: S): S => {
  const { ast } = schema
  if (!claimsEffectAst(ast)) throw refused('ast', PART)
  walkAll(ast, PART)
  readableNames(SchemaAST.toType(ast), true)
  return schema
}

/**
 * `node`, frozen with all it reaches: the nodes, literals and operator
 * descriptors of its term, and the Schemas its paths carry. What was checked
 * of a term by its identity then stays what is evaluated.
 */
export const frozenTerm = <N extends Node>(node: N): N => {
  walkAll(node, TERM)
  return node
}
