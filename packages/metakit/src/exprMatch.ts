/**
 * Literal and tagged-union `Match` builders (`Expr.match`, `Expr.matchOrElse`,
 * `Expr.matchTags`, `Expr.matchTagsExhaustive`).
 */
import { Option, Schema, SchemaAST } from 'effect'
import * as Node from './node.js'
import {
  toNode,
  wrap,
  type EnvOfInput,
  type ExprInput,
  type UnionToIntersection,
  type ValueOfInput,
} from './ops/core.js'
import { present } from './ops/kind.js'
import { showNode } from './exprShow.js'
import * as Path from './path.js'
import type { Expr as ExprType, Path as PathType, PathAccessor } from './path.js'

/** The string literals `on` may hold, where it is a path whose Schema is a union of them. */
const literalsOf = (on: Node.Node): Option.Option<ReadonlyArray<string>> => {
  if (!Node.$is('Path')(on) || Option.isNone(on.ast)) return Option.none()
  const literals: Array<string> = []
  for (const member of present(on.ast.value)) {
    if (!SchemaAST.isLiteral(member) || typeof member.literal !== 'string') return Option.none()
    literals.push(member.literal)
  }
  return literals.length === 0 ? Option.none() : Option.some(literals)
}

const nulLabel = (keys: ReadonlyArray<string>): string | undefined => {
  const nul = keys.find(key => key.includes('\u0000'))
  return nul === undefined
    ? undefined
    : `case label ${JSON.stringify(nul)} holds a NUL character, which Postgres cannot store`
}

/**
 * What is wrong with the case labels `keys` of a `Match` on `on`, or
 * `undefined`: a label holding a NUL character (Postgres cannot store one), a
 * label given twice, a label the Schema of `on` cannot hold and, where
 * `exhaustive`, a value of it with no case. A builder throws it; a decoder
 * refuses with it.
 */
export const caseProblem = (
  on: Node.Node,
  keys: ReadonlyArray<string>,
  exhaustive: boolean,
): string | undefined => {
  const nul = nulLabel(keys)
  if (nul !== undefined) return nul
  const labels = new Set(keys)
  if (labels.size !== keys.length) {
    const twice = keys.find((key, index) => keys.indexOf(key) !== index)
    return `case label ${JSON.stringify(twice)} is given twice`
  }
  const literals = literalsOf(on)
  if (Option.isNone(literals)) return undefined
  const admitted = new Set(literals.value)
  const quote = (values: ReadonlyArray<string>): string =>
    values.map(value => JSON.stringify(value)).join(', ')
  const extra = keys.filter(key => !admitted.has(key))
  if (extra.length > 0) return `${quote(extra)} is not a value of ${showNode(on)}`
  const missing = exhaustive ? literals.value.filter(literal => !labels.has(literal)) : []
  if (missing.length > 0) return `no case for ${quote(missing)} of ${showNode(on)}`
  return undefined
}

const checkCases = (
  name: string,
  on: Node.Node,
  keys: ReadonlyArray<string>,
  exhaustive: boolean,
): void => {
  const problem = caseProblem(on, keys, exhaustive)
  if (problem !== undefined) throw new Error(`[metakit] Expr.${name}: ${problem}`)
}

/**
 * Exhaustive literal `Match` over a string union expression: one case for
 * each value and no other, checked by the types and again where the
 * expression is built. A null `on` gives null.
 */
export const match = <
  Env,
  K extends string,
  const Cases extends { readonly [P in K]: ExprInput<never, unknown> },
>(
  on: ExprType<Env, K>,
  cases: Cases & { readonly [P in Exclude<keyof Cases, K>]: never },
): ExprType<
  Env & UnionToIntersection<EnvOfInput<Cases[keyof Cases]>>,
  ValueOfInput<Cases[keyof Cases]>
> => {
  const entries = Object.entries(cases)
  checkCases(
    'match',
    on.node,
    entries.map(([value]) => value),
    true,
  )
  return wrap(
    Node.Match({
      on: on.node,
      cases: entries.map(([value, branch]) => [value, toNode(branch as ExprInput<never, unknown>)]),
      otherwise: Option.none(),
    }),
  )
}

/**
 * Partial literal `Match` with an explicit fallback branch, which takes null
 * and every value no case names.
 */
export const matchOrElse = <
  Env,
  K extends string | null,
  const Cases extends { readonly [P in Exclude<K, null>]?: ExprInput<never, unknown> },
  const Fallback extends ExprInput<never, unknown>,
>(
  on: ExprType<Env, K>,
  cases: Cases,
  otherwise: Fallback,
): ExprType<
  Env &
    UnionToIntersection<EnvOfInput<Exclude<Cases[keyof Cases], undefined>>> &
    EnvOfInput<Fallback>,
  ValueOfInput<Exclude<Cases[keyof Cases], undefined>> | ValueOfInput<Fallback>
> => {
  const entries = Object.entries(cases).filter(([, branch]) => branch !== undefined)
  checkCases(
    'matchOrElse',
    on.node,
    entries.map(([value]) => value),
    false,
  )
  return wrap(
    Node.Match({
      on: on.node,
      cases: entries.map(([value, branch]) => [value, toNode(branch as ExprInput<never, unknown>)]),
      otherwise: Option.some(toNode(otherwise)),
    }),
  )
}

const taggedVariantsOf = (
  ast: Option.Option<SchemaAST.AST>,
): {
  readonly variants: ReadonlyMap<string, SchemaAST.Objects>
  readonly tagAst: Option.Option<SchemaAST.AST>
  readonly nullable: boolean
} => {
  const variants = new Map<string, SchemaAST.Objects>()
  let nullable = false
  let allLiteralTagged = true
  const collect = (node: SchemaAST.AST): void => {
    const inner = Path.optionInner(node)
    if (Option.isSome(inner)) {
      nullable = true
      collect(inner.value)
      return
    }
    if (SchemaAST.isNull(node) || SchemaAST.isUndefined(node)) {
      nullable = true
      return
    }
    if (SchemaAST.isUnion(node)) {
      for (const member of node.types) collect(member)
      return
    }
    if (!SchemaAST.isObjects(node)) {
      allLiteralTagged = false
      return
    }
    const tagProp = node.propertySignatures.find(p => p.name === '_tag')
    if (
      tagProp !== undefined &&
      SchemaAST.isLiteral(tagProp.type) &&
      typeof tagProp.type.literal === 'string'
    ) {
      variants.set(tagProp.type.literal, node)
    } else {
      allLiteralTagged = false
    }
  }
  if (Option.isSome(ast)) collect(ast.value)
  if (!allLiteralTagged || variants.size === 0) {
    return { variants: new Map(), tagAst: Option.none(), nullable }
  }
  const keys = [...variants.keys()]
  const litSchema = Schema.Literals(keys)
  const tagAst = Option.some(nullable ? Schema.NullOr(litSchema).ast : litSchema.ast)
  return { variants, tagAst, nullable }
}

const checkTagCases = (
  name: 'matchTagsExhaustive' | 'matchTags',
  on: Node.PathNode,
  variants: ReadonlyMap<string, SchemaAST.Objects>,
  keys: ReadonlyArray<string>,
  exhaustive: boolean,
): void => {
  const nul = nulLabel(keys)
  if (nul !== undefined) throw new Error(`[metakit] Expr.${name}: ${nul}`)
  if (variants.size === 0) return
  const quote = (values: ReadonlyArray<string>): string =>
    values.map(value => JSON.stringify(value)).join(', ')
  const unknownTags = keys.filter(key => !variants.has(key))
  if (unknownTags.length > 0) {
    throw new Error(`[metakit] Expr.${name}: ${quote(unknownTags)} is not a tag of ${showNode(on)}`)
  }
  const missingTags = exhaustive ? [...variants.keys()].filter(tag => !keys.includes(tag)) : []
  if (missingTags.length > 0) {
    throw new Error(`[metakit] Expr.${name}: no case for ${quote(missingTags)} of ${showNode(on)}`)
  }
}

const buildTagMatch = <Env>(
  name: 'matchTagsExhaustive' | 'matchTags',
  on: PathType<Env, unknown>,
  cases: Readonly<
    Record<string, ((variant: PathAccessor<Env, unknown>) => ExprInput<never, unknown>) | undefined>
  >,
  otherwise: Option.Option<ExprInput<never, unknown>>,
): Node.Node => {
  const { variants, tagAst, nullable } = taggedVariantsOf(on.ast)
  const exhaustive = Option.isNone(otherwise)
  if (exhaustive && nullable) {
    throw new Error(
      `[metakit] Expr.${name}: cannot exhaustively match nullable ${showNode(on.node)}`,
    )
  }
  const entries = Object.entries(cases).filter(
    (
      entry,
    ): entry is [string, (variant: PathAccessor<Env, unknown>) => ExprInput<never, unknown>] =>
      entry[1] !== undefined,
  )
  checkTagCases(
    name,
    on.node,
    variants,
    entries.map(([tag]) => tag),
    exhaustive,
  )
  const tagNode = Node.Path({
    segments: [...on.segments, '_tag'],
    ast: tagAst,
    ...(on.node.bound === undefined ? {} : { bound: on.node.bound }),
  })
  return Node.Match({
    on: tagNode,
    cases: entries.map(([tag, handler]) => [
      tag,
      toNode(handler(Path.reroot<Env, unknown>(on, Option.fromUndefinedOr(variants.get(tag))))),
    ]),
    otherwise: Option.map(otherwise, toNode),
  })
}

/**
 * Exhaustive tagged-union `Match` over a `Path` to a union of `Schema.TaggedStruct`s.
 * Each branch receives a narrowed `PathAccessor` for that variant's payload fields
 * and lowers directly to `Node.Match` over `subject._tag`, so JS eval, `prepare`,
 * `residualize`, `judge`, `reads`, `Artifact`, and `Fn` all work without a second AST.
 */
export const matchTagsExhaustive = <
  Env,
  U extends { readonly _tag: string },
  const Cases extends {
    readonly [Tag in U['_tag']]: (
      variant: PathAccessor<Env, Extract<U, { readonly _tag: Tag }>>,
    ) => ExprInput<never, unknown>
  },
>(
  on: PathType<Env, U>,
  cases: Cases & { readonly [P in Exclude<keyof Cases, U['_tag']>]: never },
): ExprType<
  Env & UnionToIntersection<EnvOfInput<ReturnType<Cases[keyof Cases]>>>,
  ValueOfInput<ReturnType<Cases[keyof Cases]>>
> =>
  // cast: Cases maps each tag to its own narrowed handler; buildTagMatch takes them as one record, and a handler is contravariant in its variant.
  wrap(buildTagMatch('matchTagsExhaustive', on, cases as never, Option.none()))

/**
 * Partial tagged-union `Match` with an explicit fallback branch, which handles
 * `null` and any tag not named in `cases`.
 */
export const matchTags = <
  Env,
  U extends { readonly _tag: string } | null,
  const Cases extends {
    readonly [Tag in Exclude<U, null>['_tag']]?: (
      variant: PathAccessor<Env, Extract<Exclude<U, null>, { readonly _tag: Tag }>>,
    ) => ExprInput<never, unknown>
  },
  const Fallback extends ExprInput<never, unknown>,
>(
  on: PathType<Env, U>,
  cases: Cases & { readonly [P in Exclude<keyof Cases, Exclude<U, null>['_tag']>]: never },
  otherwise: Fallback,
): ExprType<
  Env &
    UnionToIntersection<EnvOfInput<ReturnType<Exclude<Cases[keyof Cases], undefined>>>> &
    EnvOfInput<Fallback>,
  ValueOfInput<ReturnType<Exclude<Cases[keyof Cases], undefined>>> | ValueOfInput<Fallback>
> =>
  // cast: Cases maps each tag to its own narrowed handler; buildTagMatch takes them as one record, and a handler is contravariant in its variant.
  wrap(buildTagMatch('matchTags', on, cases as never, Option.some(otherwise)))
