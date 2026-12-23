/**
 * The readers of an expression (`Expr.eval`, `evalResult`, `holds`,
 * `residualize`, `judge`), apart from its constructors in `exprTerms.ts`
 * so building a term reaches none of them. `expr.ts` groups both as the
 * `Expr` namespace.
 */
import { Option, Result } from 'effect'
import { reading } from './copyWalk.js'
import * as Node from './node.js'
import { isExpr, nodeOf, wrap } from './ops/core.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import type { FactSources, Receipt } from './ops/factSource.js'
import { judgeNode } from './ops/judge.js'
import { runOpaque } from './ops/opaqueView.js'
import { residualizeNode, specializeNode } from './ops/residualize.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
import type { Expr as ExprType } from './path.js'
import {
  type AskedOptions,
  checkReaderOptions,
  givenOption,
  orThrow,
  readForeignOption,
} from './optionReads.js'
import { notMadeTerm } from './term.js'
import * as Verdict from './verdict.js'

/**
 * What evaluation, `residualize`, `judge` and every reader that answers from
 * a custom operation's claims (`Pairs.commutes`, `Pairs.idempotent`,
 * the `Abstract` checks, `reduceProperties`) take besides what they read: the
 * implementations of the foreign operations it calls, by id, and an optional
 * `rewritePolicy` (`Expr.RewritePolicy.trusted` or
 * `Expr.RewritePolicy.verified(evidence)`; `trusted` applies claims unchecked, so a
 * false claim gives wrong answers from every reader here). When `rewritePolicy` is omitted,
 * no claim is applied. A call with no implementation is refused by evaluation
 * and `Unknown` to `judge`.
 */
export interface ReaderOptions {
  readonly foreign?: ForeignImplementations | undefined
  readonly rewritePolicy?: ForeignRewritePolicy | undefined
}

/** The value of `expr`, or the refusal: of a term or a table this copy did not make, before any of it is read. */
const read = (
  expr: ExprType<never, unknown>,
  env: unknown,
  options: ReaderOptions | undefined,
): unknown => {
  if (!isExpr(expr)) return notMadeTerm()
  const foreign = readForeignOption(options)
  return foreign.ok
    ? evalNode(expr.node, env, foreign.value, reading(), runOpaque)
    : foreign.refusal
}

/**
 * Evaluate `expr` against a complete environment `env`: its value, null where
 * an operand was null or absent, or the `Node.Refusal` of an integer past
 * ±(2^53−1), a non-finite number, an ill-typed operand or an unmatched case.
 * A path that reads a number turns `-0` into `0`.
 */
export const evalResult = <Env, A>(
  expr: ExprType<Env, A>,
  env: Env,
  options?: ReaderOptions,
): Result.Result<A | null, Node.Refusal> => {
  const value = read(expr, env, options)
  return Node.isRefusal(value) ? Result.fail(value) : Result.succeed(value as A | null)
}

/**
 * `evalResult` for an environment that decodes against the Schemas `expr` was
 * built from, where no operand is null: it returns the value and throws the
 * `Node.Refusal`. Evaluation is null-strict, so over a null or absent operand
 * the result is null whatever `A` says.
 */
export const evaluate = <Env, A>(expr: ExprType<Env, A>, env: Env, options?: ReaderOptions): A => {
  const value = read(expr, env, options)
  if (Node.isRefusal(value)) throw value
  return value as A
}

/** Whether the rule `expr` holds of `env`: only where it evaluates to true, never on null or a refusal. */
export const holds = <Env>(
  expr: ExprType<Env, boolean | null>,
  env: Env,
  options?: ReaderOptions,
): boolean => read(expr, env, options) === true

/** Partially known environment where any top-level slice or nested field may be omitted. */
export type PartialEnv<Env> =
  Env extends ReadonlyArray<unknown>
    ? Env
    : Env extends object
      ? { readonly [K in keyof Env]?: PartialEnv<Env[K]> }
      : Env

/**
 * Options for partial evaluation (`Expr.specialize`) and partial judgement
 * (`Expr.judge`): `ReaderOptions` plus optional `facts` (`Abstract.facts`
 * from `@doeixd/metakit/abstract`, or a priority-ordered list of fact sources).
 */
export interface PartialOptions<Env = unknown> extends ReaderOptions {
  readonly facts?: FactSources<Env> | undefined
}

/** What a partial reader is given, `facts` read as the other two are. */
const askPartial = <Env>(
  options: PartialOptions<Env> | undefined,
):
  | (AskedOptions & { readonly facts: FactSources<Env> | undefined })
  | { readonly ok: false; readonly refusal: Node.Refusal } => {
  const asked = checkReaderOptions(options)
  if (!asked.ok) return asked
  const facts = givenOption(options, 'facts', 'the facts')
  return facts.ok
    ? // cast: `facts` is as the options type it
      { ...asked, facts: facts.value as FactSources<Env> | undefined }
    : facts
}

/** Options for `Expr.residualize` with static `facts`, which returns `{ expr, receipt }`. */
export interface FactPartialOptions<Env = unknown> extends ReaderOptions {
  readonly facts: FactSources<Env>
}

/** The result of `Expr.specialize` (and `Expr.residualize` with `facts`): the residual `Expr` beside its audit `Receipt`. */
export interface Specialized<Env, A> {
  readonly expr: ExprType<Env, A>
  readonly receipt: Receipt
}

/** Every node in `node`, each once. */
const subterms = (node: Node.Node, seen = new Set<Node.Node>()): Set<Node.Node> => {
  if (seen.has(node)) return seen
  seen.add(node)
  const children = Node.$match(node, {
    Lit: () => [],
    Path: () => [],
    Opaque: () => [],
    Call: ({ args }) => args,
    If: ({ cond, then, otherwise }) => [cond, then, otherwise],
    Match: ({ on, cases, otherwise }) => [
      on,
      ...cases.map(([, value]) => value),
      ...Option.toArray(otherwise),
    ],
    Rows: rows => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)],
  })
  for (const child of children) subterms(child, seen)
  return seen
}

// A literal a residual holds may be a value of the environment it was specialized under, and
// nothing in the literal says so. Its provenance is kept here instead.
const built = new WeakSet<Node.Node>() // state: the nodes residualize and specialize built, which isSpecialized reads

const record = (input: Node.Node, residual: Node.Node): Node.Node => {
  const kept = subterms(input)
  for (const node of subterms(residual)) if (!kept.has(node)) built.add(node)
  return residual
}

/**
 * Whether `expr` holds a term `Expr.residualize` or `Expr.specialize` built,
 * even inside a larger term. Such a term's literals may be values of the
 * environment it was specialized under, so check this before sending a term
 * where those values must not go. A literal written by hand is not detected.
 */
export const isSpecialized = <Env, A>(expr: ExprType<Env, A>): boolean =>
  [...subterms(expr.node)].some(node => built.has(node))

/**
 * Partially evaluate `expr` against a partially known environment.
 *
 * Without `facts`, returns the simplified residual `Expr`. When `facts` is
 * given, returns `Specialized<Env, A>` (`{ expr, receipt }`) so assumptions
 * relied on by applied facts are never dropped; use `Expr.specialize` when
 * you always want `{ expr, receipt }` (including without `facts`).
 *
 * Precondition: as with `Expr.evaluate`, completions must decode against the
 * Schemas `expr` was built from and satisfy any assumptions in the receipt.
 */
export function residualize<Env, A>(
  expr: ExprType<Env, A>,
  partialEnv: NoInfer<PartialEnv<Env>>,
  options: FactPartialOptions<NoInfer<Env>>,
): Specialized<Env, A>
export function residualize<Env, A>(
  expr: ExprType<Env, A>,
  partialEnv: NoInfer<PartialEnv<Env>>,
  options?: ReaderOptions,
): ExprType<Env, A>
export function residualize<Env, A>(
  expr: ExprType<Env, A>,
  partialEnv: NoInfer<PartialEnv<Env>>,
  options?: PartialOptions<NoInfer<Env>>,
): ExprType<Env, A> | Specialized<Env, A> {
  const { foreign, rewritePolicy, facts } = orThrow(askPartial(options))
  const given = nodeOf(expr)
  if (facts !== undefined) {
    const { node, receipt } = specializeNode(given, partialEnv, foreign, rewritePolicy, facts)
    return { expr: wrap(record(given, node)), receipt }
  }
  return wrap(record(given, residualizeNode(given, partialEnv, foreign, rewritePolicy)))
}

/**
 * Partially evaluate `expr` against `partialEnv` and optional static `facts`,
 * returning both the residual `Expr` and its `Receipt` (every assumption relied
 * on, every fact or foreign algebraic claim applied with its evidence, and what
 * was left alone and why).
 *
 * The residual equals `expr` on every completion of `partialEnv` that satisfies
 * every assumption in `receipt.assumptions` (for a machine's state, where the
 * state was decoded and every step preserves it).
 */
export const specialize = <Env, A>(
  expr: ExprType<Env, A>,
  partialEnv: NoInfer<PartialEnv<Env>>,
  options?: PartialOptions<NoInfer<Env>>,
): Specialized<Env, A> => {
  const { foreign, rewritePolicy, facts } = orThrow(askPartial(options))
  const given = nodeOf(expr)
  const { node, receipt } = specializeNode(given, partialEnv, foreign, rewritePolicy, facts)
  return { expr: wrap(record(given, node)), receipt }
}

/**
 * Partially evaluate a boolean `expr` against `partialEnv` and optional static
 * `facts`, and say whether it holds: `True` where it is known to be true,
 * `False` where it is known to be false, null or refused (the refusal is the
 * `witness`), `Unknown` where it cannot tell.
 *
 * Precondition: as with `Expr.evaluate`, completions must decode against the
 * Schemas `expr` was built from and satisfy any assumptions carried by `facts`.
 * A settled non-boolean, non-null value is reported as `False` with an
 * `ill-typed` witness at `'transition guard'`, matching `Transition.can` and
 * `Transition.step`.
 */
export const judge = <Env>(
  expr: ExprType<Env, boolean | null>,
  partialEnv: NoInfer<PartialEnv<Env>>,
  options?: PartialOptions<NoInfer<Env>>,
): Verdict.Verdict<Node.Refusal> => {
  const checked = askPartial(options)
  if (!checked.ok) {
    return Verdict.Unknown(
      checked.refusal.detail,
      Option.some({ kind: 'unsupported', detail: checked.refusal.at }),
    )
  }
  return judgeNode(nodeOf(expr), partialEnv, checked.foreign, checked.rewritePolicy, checked.facts)
}
