/** Evidence-gated prepared execution: an expression compiled once into a closure tree, no `eval()` (`@doeixd/metakit/interpreter`). */
import { nodeOf } from './term.js'
import { applyForeign, foreignEntry } from './implementationTable.js'
import { isAuthentic } from './made.js'
import { reading, type Copying } from './copyWalk.js'
import { Effect, Option } from 'effect'
import * as Artifact from './artifact.js'
import { formatValue } from './build.js'
import type * as Expr from './expr.js'
import { Interpreter } from './interpreterBackend.js'
import { readiness } from './languageReadiness.js'
import * as Node from './node.js'
import { foreignRunBy } from './nodeReads.js'
import { comparingFields } from './plainOption.js'
import { comparesWhole } from './readOnce.js'
import { hasNul } from './portable.js'
import {
  applyCallOp,
  evalNode,
  EVALUATION_VERSION,
  passesRefusal,
  readsRows,
  valueOf,
} from './ops/eval.js'
import { matchArm } from './ops/matchArm.js'
import { asksHeld } from './ops/foreignArgument.js'
import { readSegments } from './pathRead.js'

export interface PrepareOptions {
  /** Stable identities for foreign implementations, as `Artifact.EvidenceKeyInput.foreignIdentities`. */
  readonly foreignIdentities?: Artifact.EvidenceKeyInput['foreignIdentities']
  /** The target's Schema, as `Artifact.EvidenceKeyInput.schemaFingerprint`. */
  readonly schemaFingerprint?: Artifact.SchemaFingerprint
  /** Execution/proof assumptions bound into `evidenceKey`. */
  readonly assumptions?: Readonly<Record<string, string | number | boolean>>
}

export interface PreparedPlan<Env, A> {
  /** Content fingerprint of the canonical portable expression (`Option.none()` if it has no hash). */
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

type CompiledFn = (env: unknown, reads: Copying) => unknown

const compileNode = (
  root: Node.Node,
  foreign: Expr.ForeignImplementations,
): { readonly fn: CompiledFn; readonly hybrid: boolean } => {
  let hybrid = false

  // A delegated fold or callback sees the same fields as the prepared paths around it.
  const delegated =
    (node: Node.Node): CompiledFn =>
    (env, reads) =>
      evalNode(node, env, foreign, reads)

  const visit = (node: Node.Node, rows = false): CompiledFn =>
    Node.$match(node, {
      Lit: ({ value }): CompiledFn => {
        const resolved = valueOf(value)
        return () => resolved
      },
      Path: (path): CompiledFn => {
        const { segments, bound } = path
        // Evaluation's own whole read, so a path of any length reads here as `Expr.evaluate` reads it.
        const read: CompiledFn = (env, reads) => readSegments(env, segments, reads, path, rows)
        return bound === undefined ? read : (env, reads) => read(Node.element(env, bound), reads)
      },
      Call: ({ op, args }): CompiledFn => {
        // Evaluation knows what an argument was read from; the values here no longer do.
        if (args.some((_, index) => asksHeld(op, index))) return delegated(Node.Call({ op, args }))
        const byRows = readsRows(op, args) !== undefined
        const argFns = args.map((arg, i) => visit(arg, byRows && i === 0))
        // As `evalNode` applies a call, so a Schema-aware list builder gets its argument nodes.
        const apply = Node.isForeign(op)
          ? (values: ReadonlyArray<unknown>, _reads: Copying) => applyForeign(op, values, foreign)
          : (values: ReadonlyArray<unknown>, reads: Copying) => applyCallOp(op, values, args, reads)
        const whole = delegated(Node.Call({ op, args }))
        const run: CompiledFn = (env, reads) => {
          const values = new Array<unknown>(argFns.length)
          for (let i = 0; i < argFns.length; i++) values[i] = argFns[i]!(env, reads)
          return passesRefusal(op, values) ? whole(env, reads) : apply(values, reads)
        }
        return !Node.isForeign(op) && comparesWhole(op.id)
          ? (env, reads) => comparingFields(reads.reads?.shape, () => run(env, reads))
          : run
      },
      If: ({ cond, then: t, otherwise }): CompiledFn => {
        const condFn = visit(cond)
        const thenFn = visit(t)
        const elseFn = visit(otherwise)
        return (env, reads) => {
          const c = condFn(env, reads)
          if (c === true) return thenFn(env, reads)
          if (c === false) return elseFn(env, reads)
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
        return (env, reads) => {
          const target = onFn(env, reads)
          if (Node.isRefusal(target)) return target
          if (typeof target === 'string' && !hasNul(target)) {
            const hit = table.get(Node.wellFormed(target))
            if (hit !== undefined) return hit(env, reads)
          } else {
            const taken = matchArm(match, target)
            if ('value' in taken) return taken.value
            // For these subjects the only branch matchArm can select is the fallback.
          }
          if (elseFn !== undefined) return elseFn(env, reads)
          return new Node.Refusal({
            reason: 'unmatched',
            at: 'match',
            detail: `no case names ${formatValue(target)}`,
          })
        }
      },
      Opaque: (opaque): CompiledFn => {
        hybrid = true
        return delegated(opaque)
      },
      Rows: (rows): CompiledFn => {
        hybrid = true
        return delegated(rows)
      },
    })

  return { fn: visit(root), hybrid }
}

/** The names of the operations an answer of `root` depends on the implementation of, for an evidence key. */
const foreignRun = (root: Node.Node): ReadonlyArray<string> =>
  [...new Set(foreignRunBy(root).map(Node.foreignName))].sort()

/**
 * Prepare `expr` into a preplanned, CSP-safe closure tree bound to the current
 * `Interpreter` backend's `foreign` table, with `ArtifactFingerprint` and
 * `EvidenceKey` metadata.
 *
 * The fingerprint is `Option.none()` only where `expr` has no hash
 * (`Hash.Unhashable`: an `Opaque` node, a non-portable literal, a relation
 * that does not say both of its ends); an expression the codec cannot encode for another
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
    const runs = foreignRun(nodeOf(expr))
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
    const table = backend.foreign
    const evKey =
      isAuthentic('table', table) && runs.every(name => foreignEntry(table, name) !== undefined)
        ? key
        : Option.none()

    const { fn, hybrid } = compileNode(nodeOf(expr), backend.foreign)
    const evaluateSync = (env: Env): A | null | Node.Refusal =>
      fn(env, reading()) as A | null | Node.Refusal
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
