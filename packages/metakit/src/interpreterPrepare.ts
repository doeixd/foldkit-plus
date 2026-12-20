/** Evidence-gated prepared execution: an expression compiled once into a closure tree, no `eval()` (`@doeixd/metakit/interpreter`). */
import { Effect, Option } from 'effect'
import * as Artifact from './artifact.js'
import { applyForeign, formatValue } from './build.js'
import type * as Expr from './expr.js'
import { Interpreter } from './interpreterBackend.js'
import { readiness } from './languageReadiness.js'
import * as Node from './node.js'
import { readHeld } from './nodeText.js'
import { hasNul } from './portable.js'
import {
  applyCallOp,
  evalNode,
  EVALUATION_VERSION,
  matchArm,
  readSegment,
  readSegments,
  valueOf,
} from './ops/eval.js'

export interface PrepareOptions {
  /** Stable identities for foreign implementations, as `Artifact.EvidenceKeyInput.foreignIdentities`. */
  readonly foreignIdentities?: Artifact.EvidenceKeyInput['foreignIdentities']
  /** The target's Schema, as `Artifact.EvidenceKeyInput.schemaFingerprint`. */
  readonly schemaFingerprint?: Artifact.SchemaFingerprint
  /** Execution/proof assumptions bound into `evidenceKey`. */
  readonly assumptions?: Readonly<Record<string, string | number | boolean>>
}

export interface PreparedPlan<Env, A> {
  /** Content fingerprint of the canonical portable expression (`Option.none()` if it holds an `Opaque` node or a non-portable literal). */
  readonly fingerprint: Option.Option<Artifact.ArtifactFingerprint>
  /** Cache key for prepared execution: `Option.none()` if non-portable, or if a foreign operation it can run (a derived one's included) is missing from the backend or has no identity. */
  readonly evidenceKey: Option.Option<Artifact.EvidenceKey>
  readonly portable: boolean
  /** `'compiled'` when every node was preplanned; `'hybrid'` when `Rows` or `Opaque` delegates to reference eval. */
  readonly strategy: 'compiled' | 'hybrid'
  /** Execute the prepared plan, failing with `Node.Refusal` on refusal. */
  readonly evaluate: (env: Env) => Effect.Effect<A | null, Node.Refusal>
  /** Synchronous hot-path execution returning a value, `null`, or `Node.Refusal`. */
  readonly evaluateSync: (env: Env) => A | null | Node.Refusal
}

type CompiledFn = (env: unknown) => unknown

// Each step and the leaf are evaluation's own (`readSegment`, `readHeld`), so a
// held list, a `Set` or a `-0` reads here as `Expr.evaluate` reads it. A path whose
// Schema says how a position is read (`forms`) reads through evaluation's whole read.
const compilePath = (
  segments: ReadonlyArray<string>,
  forms: ReadonlyArray<Node.HeldRead> | undefined,
): CompiledFn => {
  if (forms !== undefined) return env => readSegments(env, segments, undefined, forms)
  switch (segments.length) {
    case 0:
      return env => readHeld(env)
    case 1: {
      const s0 = segments[0]!
      return env => readHeld(readSegment(env, s0))
    }
    case 2: {
      const s0 = segments[0]!
      const s1 = segments[1]!
      return env => readHeld(readSegment(readSegment(env, s0), s1))
    }
    default:
      return env => readSegments(env, segments)
  }
}

const compileNode = (
  root: Node.Node,
  foreign: Expr.ForeignImplementations,
): { readonly fn: CompiledFn; readonly hybrid: boolean } => {
  let hybrid = false

  const visit = (node: Node.Node): CompiledFn =>
    Node.$match(node, {
      Lit: ({ value }): CompiledFn => {
        const resolved = valueOf(value)
        return () => resolved
      },
      Path: ({ segments, bound, forms }): CompiledFn => {
        const read = compilePath(segments, forms)
        return bound === undefined ? read : env => read(Node.element(env, bound))
      },
      Call: ({ op, args }): CompiledFn => {
        const argFns = args.map(visit)
        // As `evalNode` applies a call, so a Schema-aware list builder gets its argument nodes.
        const apply = Node.isForeign(op)
          ? (values: ReadonlyArray<unknown>) => applyForeign(op, values, foreign)
          : (values: ReadonlyArray<unknown>) => applyCallOp(op, values, args)
        return (env: unknown) => {
          const values = new Array<unknown>(argFns.length)
          for (let i = 0; i < argFns.length; i++) values[i] = argFns[i]!(env)
          return apply(values)
        }
      },
      If: ({ cond, then: t, otherwise }): CompiledFn => {
        const condFn = visit(cond)
        const thenFn = visit(t)
        const elseFn = visit(otherwise)
        return (env: unknown) => {
          const c = condFn(env)
          if (c === true) return thenFn(env)
          if (c === false) return elseFn(env)
          if (c === null || Node.isRefusal(c)) return c
          return Node.illTyped('if', 'a boolean', c)
        }
      },
      Match: (match): CompiledFn => {
        const { on, cases, otherwise } = match
        const onFn = visit(on)
        const table = new Map<string, CompiledFn>()
        for (const [label, branch] of cases) {
          const key = Node.wellFormed(label)
          if (!table.has(key)) table.set(key, visit(branch))
        }
        const elseFn = Option.isSome(otherwise) ? visit(otherwise.value) : undefined
        return (env: unknown) => {
          const target = onFn(env)
          if (Node.isRefusal(target)) return target
          if (typeof target === 'string' && !hasNul(target)) {
            const hit = table.get(Node.wellFormed(target))
            if (hit !== undefined) return hit(env)
          } else {
            const taken = matchArm(match, target)
            if ('value' in taken) return taken.value
            // For these subjects the only branch matchArm can select is the fallback.
          }
          if (elseFn !== undefined) return elseFn(env)
          return new Node.Refusal({
            reason: 'unmatched',
            at: 'match',
            detail: `no case names ${formatValue(target)}`,
          })
        }
      },
      Opaque: ({ run }): CompiledFn => {
        hybrid = true
        return (env: unknown) =>
          valueOf(run(env, foreign, (body, at) => evalNode(body, at, foreign)))
      },
      Rows: (rows): CompiledFn => {
        hybrid = true
        return (env: unknown) => evalNode(rows, env, foreign)
      },
    })

  return { fn: visit(root), hybrid }
}

/**
 * The foreign operations evaluating `root` can run: those it calls and, through
 * a derived operation's definition, those that definition calls. An answer
 * depends on each one's implementation, so an evidence key names them all.
 */
const foreignRun = (root: Node.Node): ReadonlyArray<string> => {
  const found = new Set<string>()
  const operation = (op: Node.ForeignOp): void => {
    const key = Node.foreignName(op)
    if (found.has(key)) return
    found.add(key)
    if (op.definition === undefined) return
    const { body, where, obligations, ensures } = op.definition
    for (const node of [body, ...where, ...ensures]) visit(node)
    for (const obligation of obligations) {
      visit(obligation.expr)
      if (Option.isSome(obligation.when)) visit(obligation.when.value)
      obligation.ensures.forEach(visit)
    }
  }
  const visit = (node: Node.Node): void =>
    Node.$match(node, {
      Lit: () => {},
      Path: () => {},
      Opaque: () => {},
      Call: ({ op, args }) => {
        if (Node.isForeign(op)) operation(op)
        args.forEach(visit)
      },
      If: ({ cond, then: t, otherwise }) => [cond, t, otherwise].forEach(visit),
      Match: ({ on, cases, otherwise }) => {
        visit(on)
        for (const [, arm] of cases) visit(arm)
        if (Option.isSome(otherwise)) visit(otherwise.value)
      },
      Rows: rows => {
        if (rows.op !== undefined) operation(rows.op)
        visit(Node.rowsSource(rows.over))
        Node.rowsBody(rows).forEach(visit)
      },
    })
  visit(root)
  return [...found].sort()
}

/**
 * Prepare `expr` into a preplanned, CSP-safe closure tree bound to the current
 * `Interpreter` backend's `foreign` table, with `ArtifactFingerprint` and
 * `EvidenceKey` metadata.
 *
 * The fingerprint is `Option.none()` only where `expr` holds an `Opaque` node
 * or a non-portable literal; an expression the codec cannot encode for another
 * reason (past `Artifact.DEFAULT_LIMITS`) fails with that error.
 *
 * Observable behavior (values, `null`, `Refusal`, short-circuiting, numeric
 * bounds, text normalization) is identical to `Expr.evaluate`.
 */
export const prepare = <Env, A>(
  expr: Expr.Expr<Env, A>,
  options?: PrepareOptions,
): Effect.Effect<PreparedPlan<Env, A>, Artifact.EncodeError | Artifact.Hash.Unhashable> =>
  Effect.gen(function* () {
    const backend = yield* Effect.service(Interpreter)
    const ready = readiness(expr, { _tag: 'portable' })
    const fp = yield* Artifact.fingerprint(expr).pipe(
      Effect.map(Option.some),
      Effect.catchTag('Unhashable', () =>
        Effect.succeed(Option.none<Artifact.ArtifactFingerprint>()),
      ),
    )

    // A key names everything the answer depends on: the evaluator, the backend, and an
    // identified implementation, in the effective table, of every operation that can run.
    const runs = foreignRun(expr.node)
    const key: Option.Option<Artifact.EvidenceKey> = Option.isSome(fp)
      ? yield* Artifact.evidenceKey({
          fingerprint: fp.value,
          reader: { id: 'metakit/prepare', version: String(EVALUATION_VERSION) },
          profile: backend.name,
          requiredForeignOps: runs,
          ...(options?.schemaFingerprint === undefined
            ? {}
            : { schemaFingerprint: options.schemaFingerprint }),
          ...(options?.foreignIdentities === undefined
            ? {}
            : { foreignIdentities: options.foreignIdentities }),
          ...(options?.assumptions === undefined ? {} : { assumptions: options.assumptions }),
        })
      : Option.none()
    const evKey = runs.every(name => Object.hasOwn(backend.foreign, name)) ? key : Option.none()

    const { fn, hybrid } = compileNode(expr.node, backend.foreign)
    const evaluateSync = (env: Env): A | null | Node.Refusal => fn(env) as A | null | Node.Refusal
    const evaluate = (env: Env): Effect.Effect<A | null, Node.Refusal> =>
      Effect.suspend(() => {
        const out = evaluateSync(env)
        return Node.isRefusal(out) ? Effect.fail(out) : Effect.succeed(out)
      })

    return {
      fingerprint: fp,
      evidenceKey: evKey,
      portable: ready.portable,
      strategy: hybrid ? 'hybrid' : 'compiled',
      evaluate,
      evaluateSync,
    }
  })
