/** The seven node kinds, a `Rows` node's folds, and the constructors, which alone make a node. */
import { keptSchemas } from './keptSchemas.js'
import { type ReadPlan, storageRead } from './readPlan.js'
import { READ_PLAN, takeRead } from './readPlanTaken.js'
import { Data, Option, type SchemaAST } from 'effect'
import type { CallFrame } from './foreignFrame.js'
import type { Copying } from './copyWalk.js'
import { literalValue, dataValue, type Outside } from './literalValue.js'
import { type Authentic, isAuthentic, made } from './made.js'
import {
  idOf,
  isRefusal,
  type Refusal,
  unknownOp,
  unmadePart,
  type AnyOp,
  type ForeignOp,
} from './nodeOps.js'
import {
  ast,
  known,
  list,
  maybeText,
  oneOf,
  option,
  optional,
  pair,
  running,
  segments,
  type Take,
  taken,
  type Takes,
  text,
  wrong,
} from './nodeParts.js'
import { freeze, hasOwn } from './platform.js'
import type { RelationRef } from './foldMade.js'

/** Optional author-declared public label carried for `Transition.refusal` (ignored by all other readers). */
interface Labeled {
  readonly label?: string | undefined
}

/** What every node is: given by its constructor below, so a copy of one with a part changed is no node. */
interface LabeledNode extends Authentic<Labeled> {}

/** A constant. */
export interface Lit extends LabeledNode {
  readonly _tag: 'Lit'
  readonly value: unknown
}

/**
 * The identity a fold or a list write gives the element it binds. A bound
 * `Path` names it, so no field name of the environment is reserved and
 * nothing is renamed when terms compose; a reader holds the element under
 * `slot`, which no path a Schema field spells can reach.
 */
export interface Binder extends Authentic<{ readonly slot: symbol }> {}

/** A new binder, distinct from every other. */
export const binder = (): Binder => made('binder', { slot: Symbol('element') })

/** `binder`, or the refusal thrown of one `binder` did not give: a reader knows a fold's element by it, so its slot must be one and stay so. */
export const ownBinder = (binder: Binder): Binder => {
  if (!isAuthentic('binder', binder)) throw unmadePart('binder', 'a binder')
  return binder
}

/** Root Schema AST an unbound path descends from, anchored at `at`. */
export interface PathRoot {
  readonly at: ReadonlyArray<string>
  readonly ast: SchemaAST.AST
}

/**
 * How a read takes the value at one position of a path, as the Schema the
 * path was built from declares it: `'option'` where it declares an
 * `Option`, so the read takes what it holds and a none as null; `'value'`
 * where it declares none but admits a value an Effect `Option` could be (a
 * record with no required field of its own, `Unknown`), so an `Option` there
 * contradicts the Schema and is refused by name; `'exact'` where it admits no
 * `Option` (a number, text, a list); `'storage'` where no Schema is carried,
 * read by its runtime shape.
 */
export type HeldRead = 'option' | 'value' | 'exact' | 'storage'

/**
 * A read at `segments`, typed by the Schema it was built from: of the
 * environment, or, where `bound` is set, of the element that binder holds.
 * Its plan opens each position, the environment first, then converts the
 * last value once. `ast` is the Schema of what that gives: none where the plan
 * ends in the conversion and it changes a value of the place (`resultOf`).
 */
export interface PathNode extends LabeledNode {
  readonly _tag: 'Path'
  readonly segments: ReadonlyArray<string>
  readonly ast: Option.Option<SchemaAST.AST>
  readonly bound?: Binder | undefined
  readonly root?: PathRoot | undefined
  readonly forms: ReadPlan
}

/** The positional projection used when walking on to another place. */
export const formsAlong = (path: Pick<PathNode, 'forms'>): ReadonlyArray<HeldRead> =>
  path.forms.positions

/** An operator applied to arguments. */
export interface Call extends LabeledNode {
  readonly _tag: 'Call'
  readonly op: AnyOp
  readonly args: ReadonlyArray<Node>
}

/** A two-way choice on a boolean; a null condition gives null. */
export interface If extends LabeledNode {
  readonly _tag: 'If'
  readonly cond: Node
  readonly then: Node
  readonly otherwise: Node
}

/**
 * A choice on a value among literal cases. With no `otherwise`, the cases
 * cover every value the Schema of `on` allows and a null `on` gives null;
 * with one, it takes null and every value no case names. A subject holding
 * a NUL is refused (`unportable`).
 */
export interface Match extends LabeledNode {
  readonly _tag: 'Match'
  readonly on: Node
  readonly cases: ReadonlyArray<readonly [value: string, then: Node]>
  readonly otherwise: Option.Option<Node>
}

/** Marks, for the checker alone, what only this package makes; evaluation asks `made.ts`. */
export declare const MadeHere: unique symbol

/** One implementation of a custom operation, made by `Operation.implement`. */
export interface ForeignImplementation {
  readonly [MadeHere]: 'implementation'
  /**
   * The operation on argument values, after its null rule. It returns a
   * value, null, or a `Node.Refusal`; a throw is refused as `failed`. The
   * author's function is handed copies of what it could change.
   */
  readonly run: (args: ReadonlyArray<unknown>, foreign: ForeignImplementations) => unknown
  /**
   * How a call of `op` differs from the operation this implementation was
   * bound to, or none where it is that operation. A reader refuses a call it
   * names (`unsupported`), so an implementation bound to one operation never
   * answers for another of the same `id@version`.
   */
  readonly mismatch: (op: ForeignOp) => Option.Option<string>
  /** The refusal of every call of `op` where `mismatch` names a difference, noted in `foreign`; undefined where it names none. */
  readonly misbound: (op: ForeignOp, foreign: ForeignImplementations) => Refusal | undefined
  /** A call of `op` this implementation is bound to: `run`, behind every check of the arguments and the answer. */
  readonly call: (
    op: Authentic<ForeignOp>,
    args: ReadonlyArray<unknown>,
    foreign: Authentic<ForeignImplementations>,
    frame?: CallFrame,
  ) => unknown
}

/**
 * The implementations a reader is given, by `id@version` (`Node.foreignName`),
 * so two versions of one operation each have theirs: a table made by
 * `Operation.implementations`, `Operation.override` or `Operation.restrict`.
 * It does not change; a reader refuses any other record by name.
 */
export interface ForeignImplementations {
  readonly [MadeHere]: 'table'
  readonly [name: string]: ForeignImplementation
}

/**
 * Arbitrary code no reader can see into. It declares what it reads (none:
 * everything), runs in evaluation with the caller's foreign implementations,
 * and leaves every static reader undecided. The reader that runs it hands
 * `run` its own `evaluate`, so code that reads a term (a lifted child's
 * guard, its step) is walked by that reader, as a fold's body is, and the
 * term imports none.
 */
export interface Opaque extends LabeledNode {
  readonly _tag: 'Opaque'
  readonly name: string
  readonly gives: OpaqueGives
  readonly reads: Option.Option<ReadonlyArray<ReadonlyArray<string>>>
  readonly run: (env: unknown, foreign: ForeignImplementations, evaluate: Evaluate) => unknown
}

/**
 * What an `Opaque` node's function gives. `'term'`: a value for the term it
 * stands in (`Expr.opaque`), read into the logical domain. `'state'`: a part
 * of a state as it is stored (what a `Transition.opaque` body leaves at a
 * written path, a field a child's step leaves under `Machine.each`), which
 * goes to its write as it is: an Effect `Option`, an own `undefined`, a key
 * left out (`Absent`) and a `Map` keep their form. Every constructor of the
 * node says which, and a rewrite of the node keeps it.
 */
export type OpaqueGives = Authentic<
  | {
      readonly kind: 'term'
      readonly view: (
        run: Opaque['run'],
        env: unknown,
        foreign: ForeignImplementations,
        walk: Copying,
        evaluate: EvaluateTerm,
      ) => unknown
    }
  | { readonly kind: 'state' }
>

/** The part itself is the authority. A copy with the same kind cannot supply a reader. */
export const isOpaqueResult = (part: unknown): part is OpaqueGives =>
  isAuthentic('opaque-result', part)

/**
 * A reader's evaluation of `node` against a concrete `env`: a value, null,
 * or a `Refusal`. `takes` is what the place `node` is the whole of takes, a
 * term unless given: only a write's value and a field a patch sets take a
 * stored state, and everywhere else a node that gives one is refused.
 */
export type Evaluate = (node: Node, env: unknown, takes?: OpaqueGives['kind']) => unknown

/** The evaluation a function that gives a term is handed: it has no way to ask for a stored state. */
export type EvaluateTerm = (node: Node, env: unknown) => unknown

/** What an `Opaque` node is made of: what its function may ask its reader for follows from what it gives. */
export type OpaqueParts<G extends OpaqueGives = OpaqueGives> = Pick<
  Opaque,
  'name' | 'reads' | 'label'
> & {
  readonly gives: G
  readonly run: (
    env: unknown,
    foreign: ForeignImplementations,
    evaluate: G['kind'] extends 'state' ? Evaluate : EvaluateTerm,
  ) => unknown
}

/** The folds there are: the set a `Rows` node's fold is named from is closed. */
export const rowsFolds = [
  'any',
  'every',
  'count',
  'countDistinct',
  'sum',
  'min',
  'max',
  'reduce',
  'find',
  'the',
  'keep',
  'patch',
] as const

/** The question a `Rows` node asks of each element. */
export type RowsFold = (typeof rowsFolds)[number]

/**
 * What a `Rows` node asks its question of: the elements of a list the
 * environment holds (`List`), or the rows of another kind pointing at the row
 * `of` reads through `relation` (`Related`), held under that row at the
 * relation's `slot` as `{ rows, whole }`, where `whole` says whether these
 * are all of them.
 */
export type RowsOver = Data.TaggedEnum<{
  List: { readonly list: Node }
  Related: {
    readonly of: Node
    readonly relation: RelationRef
  }
}>

export const RowsOver = Data.taggedEnum<RowsOver>()

/**
 * How a reader evaluates a body, shows a value, and keeps a `Rows` node it cannot decide. Where
 * `waits`, `judge` leaves a read of a row as it is, since a fold around it may yet be told the row's
 * related rows (`ops/waits.ts`); `waits` on the reader says so of the node's own answer.
 */
export interface RowsReader<T> {
  readonly judge: (node: Node, env: unknown, waits?: boolean) => T
  readonly waits: boolean
  readonly known: (judged: T) => Option.Option<unknown>
  readonly value: (value: unknown) => T
  readonly kept: (rows: Rows, source: T, outer: unknown, lowerBound?: number) => T
}

/**
 * The question a `Rows` node asks, as a `Call` holds its `Op`: its name, by
 * which every static reader's table is keyed, and the reference reading of
 * it, concrete evaluation and partial judgement. A page carries only the
 * folds it builds. Partial judgement's `lookup` gives what the partial
 * environment holds where a read reads, whole or not, through the read's
 * forms and the walk that reads the caller's value once.
 */
export interface Fold {
  readonly id: RowsFold
  readonly evaluate: (
    rows: Rows,
    source: unknown,
    env: unknown,
    at: Evaluate,
    foreign?: Authentic<ForeignImplementations>,
    frame?: CallFrame,
  ) => unknown
  readonly judge: <T>(
    rows: Rows,
    partialEnv: unknown,
    reader: RowsReader<T>,
    lookup: (path: PathNode) => Option.Option<unknown>,
    foreign?: Authentic<ForeignImplementations>,
    frame?: CallFrame,
  ) => T
}

/**
 * One question asked of each element of a list, or each related row: whether
 * any or every one passes `where`, how many do, the sum, least or greatest of
 * `value` over those that do, the first that does (`find`), the ones that do
 * (`keep`), or each that does changed by `set` (`patch`). `where`, `value`
 * and `set` read the element through paths bound to `binder`; an element
 * passes only where `where` is true.
 */
export interface Rows extends LabeledNode {
  readonly _tag: 'Rows'
  readonly fold: Fold
  readonly over: RowsOver
  readonly where: Option.Option<Node>
  readonly value: Option.Option<Node>
  readonly set: ReadonlyArray<readonly [field: string, value: Node]>
  /** The custom operation a `reduce` fold combines its elements' values with. */
  readonly op?: ForeignOp | undefined
  /** The binder the body's reads of the element name. */
  readonly binder: Binder
}

export type Node = Lit | PathNode | Call | If | Match | Opaque | Rows

const constructors = Data.taggedEnum<Node>()
export const { $match, $is } = constructors

/** What a node of kind `Tag` is made of. */
type Parts<Tag extends Node['_tag']> = Parameters<(typeof constructors)[Tag]>[0]

/**
 * `node`, or the refusal of one no constructor below gave: a copy of a node,
 * or one of another installed copy. The one question of a reader that takes a
 * node and not a term: a node made here holds only parts made here, so the
 * reader asks about none of them.
 */
export const askNode = (node: Node): Authentic<Node> | Refusal =>
  isAuthentic('node', node) ? node : unmadePart('node', 'a node')

/** `node` as `askNode` gives it, whose refusal is thrown. */
export const ownNode = (node: Node): Authentic<Node> => {
  const asked = askNode(node)
  if (isRefusal(asked)) throw asked
  return asked
}

/**
 * `node`, which can no longer change, as one this copy made: all it holds
 * was taken, its nodes each one a constructor gave before it. Readers
 * remember answers by node (its key, its fingerprint, what it reads), and a
 * term over other terms walks none of them. Each constructor names its own
 * parts, so a page holds what reads the kinds it makes and no other's.
 */
export const finished = <N extends Node>(node: N): N => made('node', node)

export const Lit = (parts: Parts<'Lit'>): Lit =>
  finished(constructors.Lit(taken<Parts<'Lit'>>({ value: literalValue, label: maybeText }, parts)))

/** The value is the only caller input. There is no parts object or label to take. */
export const dataLiteral = (value: unknown, outside: Outside): Lit =>
  finished(constructors.Lit({ value: dataValue(value, outside) }))

/** A value that cannot change, which a literal holds as it is. */
export type Scalar = string | number | boolean | null

/**
 * The literal of a scalar: what MetaKit writes in a term of its own, and an
 * operand that can be nothing else. A page whose terms hold no other literal
 * carries no copy of a list or a record (`Lit`).
 */
export const scalar = (value: Scalar): Lit => {
  if (value !== null && !['string', 'number', 'boolean'].includes(typeof value))
    throw new Error(
      `[metakit] a literal here must be a number, boolean, string or null; got ${typeof value}`,
    )
  return finished(constructors.Lit({ value }))
}

type PathParts = Omit<Parts<'Path'>, 'forms'> & { readonly forms?: ReadPlan | undefined }
const pathParts: Takes<Omit<PathParts, 'forms'>> = {
  segments,
  ast: /* @__PURE__ */ option(ast),
  bound: /* @__PURE__ */ optional(ownBinder),
  root: /* @__PURE__ */ optional((part, at) => freeze(taken({ at: segments, ast }, part, at))),
  label: maybeText,
}

/**
 * A path. A read that converts carries a Schema only where `resultOf` found
 * that the conversion changes none of its values: any other would tell every
 * reader of the term of values the read does not give.
 */
export const Path = (parts: PathParts): PathNode => {
  const held = taken<Omit<PathParts, 'forms'>>(pathParts, parts)
  const { forms: given } = parts
  const { length } = held.segments
  const forms =
    given === undefined
      ? storageRead(length, held.ast)
      : Option.getOrElse(takeRead(given, length + 1), () => wrong('forms', READ_PLAN, given))
  if (forms.terminal === 'logical' && Option.exists(held.ast, ast => keptSchemas.get(ast) !== true))
    wrong('ast', 'no Schema of a value the read converts', 'one')
  return finished(constructors.Path({ ...held, forms }))
}

const callParts: Takes<Parts<'Call'>> = {
  op: /* @__PURE__ */ known(unknownOp),
  args: /* @__PURE__ */ list(ownNode),
  label: maybeText,
}

export const Call = (parts: Parts<'Call'>): Call =>
  finished(constructors.Call(taken(callParts, parts)))

const ifParts: Takes<Parts<'If'>> = {
  cond: ownNode,
  then: ownNode,
  otherwise: ownNode,
  label: maybeText,
}

export const If = (parts: Parts<'If'>): If => finished(constructors.If(taken(ifParts, parts)))

const matchParts: Takes<Parts<'Match'>> = {
  on: ownNode,
  cases: /* @__PURE__ */ list(/* @__PURE__ */ pair(text, ownNode)),
  otherwise: /* @__PURE__ */ option(ownNode),
  label: maybeText,
}

export const Match = (parts: Parts<'Match'>): Match =>
  finished(constructors.Match(taken(matchParts, parts)))

const opaqueParts: Takes<Parts<'Opaque'>> = {
  name: text,
  gives: (part, at) =>
    isOpaqueResult(part) ? part : wrong(at, 'an opaque result made here', part),
  reads: /* @__PURE__ */ option(/* @__PURE__ */ list(segments)),
  run: running,
  label: maybeText,
}

export const Opaque = (parts: Parts<'Opaque'>): Opaque =>
  finished(constructors.Opaque(taken(opaqueParts, parts)))

/**
 * The refusal of a fold the kernel did not build: one it does not have, which
 * only a cast names, or a copy of one it has, whose reading need not be the
 * one its name stands for; undefined where it did. The key, the artifact and
 * so the hash, and SQL name a kernel fold by its id alone, so a second reading
 * under one id would give two terms one key; a fold recorded by `ownFold` is
 * keyed by its identity and has no artifact. The constructor of a `Rows` node
 * throws it, so no reader of a node asks.
 */
export const unknownFold = (fold: Fold): Refusal | undefined => {
  if (isAuthentic('fold', fold)) return undefined
  const id = idOf(fold)
  return id === undefined
    ? unmadePart('fold', 'a fold')
    : unmadePart(`rows.${id}`, `the fold "${id}"`)
}

type Related = Extract<RowsOver, { readonly _tag: 'Related' }>

/** The refusal of a relation this copy did not make: a reader finds the rows by its slot each time it reads. */
const unknownRelation = (relation: RelationRef): Refusal | undefined => {
  if (isAuthentic('relation', relation)) return undefined
  const name: unknown = relation?.name
  return typeof name !== 'string'
    ? unmadePart('relation', 'a relation')
    : unmadePart(`rows.${name}`, `the relation "${name}"`)
}

const relatedParts: Takes<Omit<Related, '_tag'>> = {
  of: ownNode,
  relation: /* @__PURE__ */ known(unknownRelation),
}

/** How each source of rows is taken; the type asks for a row for every one there is. */
const sources: { readonly [Tag in RowsOver['_tag']]: (part: RowsOver) => RowsOver } = {
  // casts: the tag a row stands under says which source `part` is, and each of its parts is asked about
  List: part => RowsOver.List(taken({ list: ownNode }, part as { readonly list: Node })),
  Related: part => RowsOver.Related(taken(relatedParts, part as Related)),
}

/** What a `Rows` node asks its question of, its tag read once. */
const over: Take<RowsOver> = (part, at) => {
  const tag = part?._tag
  if (typeof tag !== 'string' || !hasOwn(sources, tag))
    return wrong(at, 'a list or related rows', part)
  return freeze(sources[tag](part))
}

const rowsParts: Takes<Parts<'Rows'>> = {
  fold: /* @__PURE__ */ known(unknownFold),
  over,
  where: /* @__PURE__ */ option(ownNode),
  value: /* @__PURE__ */ option(ownNode),
  set: /* @__PURE__ */ list(/* @__PURE__ */ pair(text, ownNode)),
  op: /* @__PURE__ */ optional(/* @__PURE__ */ known<ForeignOp>(unknownOp)),
  binder: ownBinder,
  label: maybeText,
}

/** A `Rows` node, refused at once where its fold is not one of the kernel's. */
export const Rows = (parts: Parts<'Rows'>): Rows =>
  finished(constructors.Rows(taken(rowsParts, parts)))
