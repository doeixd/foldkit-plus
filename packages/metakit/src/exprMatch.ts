/**
 * Literal and tagged-union `Match` builders (`Expr.match`, `Expr.matchOrElse`,
 * `Expr.matchTags`, `Expr.matchTagsExhaustive`).
 */
import { Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import * as Node from './node.js'
import { nodeOf, wrapOver, type EnvOfEach, type ExprInput, type ValueOfInput } from './ops/core.js'
import { armsBeside } from './ops/writtenBeside.js'
import { joinedReadForms } from './pathReadOf.js'
import { membersDroppingChecks } from './absenceShape.js'
import * as Path from './path.js'
import { hasNul } from './portable.js'
import type { Expr as ExprType, Path as PathType, PathAccessor } from './path.js'
import { discriminantOf, type DiscriminantKey } from './unionDiscriminant.js'

/**
 * A read as `Expr.show` prints it: its path, or `element.…` inside a fold's
 * body. Every term a builder here refuses is a read, so its errors name it
 * without the printer.
 */
export const readText = (read: Node.PathNode): string =>
  read.bound === undefined ? Path.format(read.segments) : ['element', ...read.segments].join('.')

/** The string literals `on` may hold, where its Schema is a union of them. */
const literalsOf = (on: Node.PathNode): Option.Option<ReadonlyArray<string>> => {
  if (Option.isNone(on.ast)) return Option.none()
  const literals: Array<string> = []
  for (const member of membersDroppingChecks(on.ast.value)) {
    if (!SchemaAST.isLiteral(member) || typeof member.literal !== 'string') return Option.none()
    literals.push(member.literal)
  }
  return literals.length === 0 ? Option.none() : Option.some(literals)
}

const nulLabel = (keys: ReadonlyArray<string>): string | undefined => {
  const nul = keys.find(hasNul)
  return nul === undefined
    ? undefined
    : `case label ${JSON.stringify(nul)} holds a NUL character, and a Match refuses a subject holding one, so no value takes this case; remove the case`
}

/**
 * What is wrong with the case labels `keys` of a `Match` on `on`, or
 * `undefined`: a label holding a NUL character (no value takes its case, on
 * any target: evaluation refuses a subject holding a NUL), a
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
  const normalized = keys.map(Node.wellFormed)
  const labels = new Set(normalized)
  if (labels.size !== normalized.length) {
    const twice = keys.find((_, index) => normalized.indexOf(normalized[index]!) !== index)
    return `case label ${JSON.stringify(twice)} is given twice`
  }
  if (!Node.$is('Path')(on)) return undefined
  const literals = literalsOf(on)
  if (Option.isNone(literals)) return undefined
  const admitted = new Set(literals.value.map(Node.wellFormed))
  const quote = (values: ReadonlyArray<string>): string =>
    values.map(value => JSON.stringify(value)).join(', ')
  const extra = keys.filter((_, index) => !admitted.has(normalized[index]!))
  if (extra.length > 0) return `${quote(extra)} is not a value of ${readText(on)}`
  const missing = exhaustive
    ? literals.value.filter(literal => !labels.has(Node.wellFormed(literal)))
    : []
  if (missing.length > 0) return `no case for ${quote(missing)} of ${readText(on)}`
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
): ExprType<Env & EnvOfEach<Cases[keyof Cases]>, ValueOfInput<Cases[keyof Cases]>> &
  Path.StoredArms<Cases[keyof Cases]> => {
  const entries = Object.entries(cases)
  checkCases(
    'match',
    nodeOf(on),
    entries.map(([value]) => value),
    true,
  )
  const arms = armsBeside(
    entries.map(([, branch]) => branch as ExprInput<never, unknown>),
    'Expr.match',
  )
  return wrapOver(
    Node.Match({
      on: nodeOf(on),
      cases: entries.map(([value], index) => [value, arms[index]!]),
      otherwise: Option.none(),
    }),
    [on, ...entries.map(([, branch]) => branch)],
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
  EF,
  const F,
  SF = unknown,
>(
  on: ExprType<Env, K>,
  cases: Cases,
  otherwise: Path.Operand<EF, F, SF>,
): ExprType<
  Env & EnvOfEach<Exclude<Cases[keyof Cases], undefined>> & EF,
  ValueOfInput<Exclude<Cases[keyof Cases], undefined>> | F
> &
  Path.StoredArms<
    Exclude<Cases[keyof Cases], undefined> | (ExprType<never, F> & Path.StoredAt<SF>)
  > => {
  const entries = Object.entries(cases).filter(([, branch]) => branch !== undefined)
  checkCases(
    'matchOrElse',
    nodeOf(on),
    entries.map(([value]) => value),
    false,
  )
  const [last, ...arms] = armsBeside(
    [otherwise, ...entries.map(([, branch]) => branch as ExprInput<never, unknown>)],
    'Expr.matchOrElse',
  )
  return wrapOver(
    Node.Match({
      on: nodeOf(on),
      cases: entries.map(([value], index) => [value, arms[index]!]),
      otherwise: Option.some(last!),
    }),
    [on, ...entries.map(([, branch]) => branch), otherwise],
  )
}

const taggedVariantsOf = (
  name: 'matchTagsExhaustive' | 'matchTags',
  on: Node.PathNode,
  ast: Option.Option<SchemaAST.AST>,
): {
  readonly discriminant: string
  readonly variants: ReadonlyMap<string, SchemaAST.Objects>
  readonly tagAst: Option.Option<SchemaAST.AST>
  readonly nullable: boolean
} => {
  if (Option.isNone(ast)) {
    return { discriminant: '_tag', variants: new Map(), tagAst: Option.none(), nullable: false }
  }
  const nullable = absenceOf(ast.value).declaresAbsence
  const found = discriminantOf(ast.value)
  if (Option.isNone(found)) {
    throw new Error(
      `[metakit] Expr.${name}: ${readText(on)} is not a discriminated union of structs`,
    )
  }
  const { discriminant, variants: list } = found.value
  const variants = new Map(list.map(({ tag, ast: memberAst }) => [tag, memberAst]))
  const litSchema = Schema.Literals(list.map(({ tag }) => tag))
  // The tag's own Schema, as any field under a place that may be absent carries its own.
  const tagAst = Option.some(litSchema.ast)
  return { discriminant, variants, tagAst, nullable }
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
    throw new Error(`[metakit] Expr.${name}: ${quote(unknownTags)} is not a tag of ${readText(on)}`)
  }
  const missingTags = exhaustive ? [...variants.keys()].filter(tag => !keys.includes(tag)) : []
  if (missingTags.length > 0) {
    throw new Error(`[metakit] Expr.${name}: no case for ${quote(missingTags)} of ${readText(on)}`)
  }
}

const buildTagMatch = <Env>(
  name: 'matchTagsExhaustive' | 'matchTags',
  on: PathType<Env, unknown>,
  cases: Readonly<
    Record<string, ((variant: PathAccessor<Env, unknown>) => ExprInput<never, unknown>) | undefined>
  >,
  otherwise: Option.Option<ExprInput<never, unknown>>,
): readonly [match: Node.Node, arms: ReadonlyArray<unknown>] => {
  const subject = nodeOf(on)
  const ast = Path.astOf(on)
  const segments = Path.segmentsOf(on)
  const { discriminant, variants, tagAst, nullable } = taggedVariantsOf(name, subject, ast)
  const exhaustive = Option.isNone(otherwise)
  if (exhaustive && nullable) {
    throw new Error(
      `[metakit] Expr.${name}: cannot exhaustively match nullable ${readText(subject)}`,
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
    subject,
    variants,
    entries.map(([tag]) => tag),
    exhaustive,
  )
  // The tag is read from the subject's root, as a read in a case is, so a reader that walks a
  // read from the Schema it is anchored at (`Compile`'s held forms) can place it with no case's help.
  const root =
    subject.bound !== undefined
      ? undefined
      : (subject.root ?? (Option.isSome(ast) ? { at: segments, ast: ast.value } : undefined))
  // The tag is read through the subject as the subject reads it: a subject's undeclared
  // Option is refused here too, and a decoder checking the forms against its Schema finds them.
  const tagNode = Node.Path({
    segments: [...segments, discriminant],
    ast: tagAst,
    ...(subject.bound === undefined ? {} : { bound: subject.bound }),
    ...(root === undefined ? {} : { root }),
    ...joinedReadForms(Node.formsAlong(subject), [discriminant], tagAst),
  })
  const arms = entries.map(
    ([tag, handler]) =>
      [
        tag,
        handler(Path.reroot<Env, unknown>(on, Option.fromUndefinedOr(variants.get(tag)))),
      ] as const,
  )
  const nodes = armsBeside(
    [...arms.map(([, arm]) => arm), ...Option.toArray(otherwise)],
    `Expr.${name}`,
  )
  return [
    Node.Match({
      on: tagNode,
      cases: arms.map(([tag], index) => [tag, nodes[index]!]),
      otherwise: Option.map(otherwise, () => nodes[arms.length]!),
    }),
    [...arms.map(([, arm]) => arm), ...Option.toArray(otherwise)],
  ]
}

type TagOf<U> = DiscriminantKey<U> extends infer D extends keyof U ? U[D] & string : never

type VariantOf<U, Tag extends string> =
  DiscriminantKey<U> extends infer D extends string ? Extract<U, { readonly [K in D]: Tag }> : never

/**
 * Exhaustive tagged-union `Match` over a `Path` to a union of discriminated structs
 * (`_tag` or a unique string-literal discriminant such as `kind`).
 * Each branch receives a narrowed `PathAccessor` for that variant's payload fields
 * and lowers directly to `Node.Match` over `subject.<discriminant>`, so JS eval, `prepare`,
 * `residualize`, `judge`, `reads`, `Artifact`, and `Fn` all work without a second AST.
 */
export const matchTagsExhaustive = <
  Env,
  U extends object,
  const R extends Readonly<Record<string, ExprInput<never, unknown>>>,
>(
  on: PathType<Env, U>,
  cases: {
    readonly [Tag in TagOf<U>]: (
      variant: PathAccessor<Env, VariantOf<U, Tag>>,
    ) => ExprInput<never, unknown>
  } & {
    readonly [P in keyof R]: string extends P
      ? (...args: never[]) => R[P]
      : P extends TagOf<U>
        ? (...args: never[]) => R[P]
        : never
  },
  ..._discriminant: [DiscriminantKey<U>] extends [never] ? [never] : []
): ExprType<Env & EnvOfEach<R[keyof R]>, ValueOfInput<R[keyof R]>> & Path.StoredArms<R[keyof R]> =>
  // cast: cases maps each tag to its own narrowed handler; buildTagMatch takes them as one record, and a handler is contravariant in its variant.
  wrapOver(...buildTagMatch('matchTagsExhaustive', on, cases as never, Option.none()))

/**
 * Partial tagged-union `Match` with an explicit fallback branch, which handles
 * `null` and any tag not named in `cases`.
 */
export const matchTags = <
  Env,
  U extends object | null,
  const R extends Readonly<Record<string, ExprInput<never, unknown>>>,
  EF,
  const F,
  SF = unknown,
>(
  on: PathType<Env, U>,
  cases: {
    readonly [Tag in TagOf<Exclude<U, null>>]?: (
      variant: PathAccessor<Env, VariantOf<Exclude<U, null>, Tag>>,
    ) => ExprInput<never, unknown>
  } & {
    readonly [P in keyof R]?: string extends P
      ? (...args: never[]) => R[P]
      : P extends TagOf<Exclude<U, null>>
        ? (...args: never[]) => R[P]
        : never
  },
  otherwise: Path.Operand<EF, F, SF>,
  ..._discriminant: [DiscriminantKey<Exclude<U, null>>] extends [never] ? [never] : []
): ExprType<
  Env & EnvOfEach<Exclude<R[keyof R], undefined>> & EF,
  ValueOfInput<Exclude<R[keyof R], undefined>> | F
> &
  Path.StoredArms<Exclude<R[keyof R], undefined> | (ExprType<never, F> & Path.StoredAt<SF>)> =>
  // cast: cases maps each tag to its own narrowed handler; buildTagMatch takes them as one record, and a handler is contravariant in its variant.
  wrapOver(...buildTagMatch('matchTags', on, cases as never, Option.some(otherwise)))
