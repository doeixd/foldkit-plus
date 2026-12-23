/** Middleware layers over the ambient `Interpreter`: foreign operations, allowlists, tracing and observers (`@doeixd/metakit/interpreter`). */
import { Clock, Effect, Exit, Layer } from 'effect'
import type * as Expr from './expr.js'
import {
  allowedOps,
  filterForeign,
  Interpreter,
  makeMemoryBackend,
  mergeForeign,
  type InterpreterBackend,
  type InterpreterObserver,
  type MemoryBackendOptions,
} from './interpreterBackend.js'
import * as Node from './node.js'

/** Provide an in-memory `Interpreter` configured with optional `foreign` implementations. */
export const layer = (options?: MemoryBackendOptions): Layer.Layer<never> => {
  // Capture configuration now, but report a defect through the layer like withForeign.
  try {
    return Layer.succeed(Interpreter, makeMemoryBackend(options))
  } catch (defect) {
    return Layer.effect(Interpreter, Effect.die(defect))
  }
}

/** Merge additional `foreign` operation implementations onto the current `Interpreter`. */
export const withForeign = (foreign: Expr.ForeignImplementations): Layer.Layer<never> =>
  Layer.effect(
    Interpreter,
    Effect.map(Effect.service(Interpreter), current => {
      const merged = mergeForeign(current.foreign, foreign)
      return current.rebind !== undefined
        ? current.rebind({ name: current.name, foreign: merged })
        : makeMemoryBackend({ name: current.name, foreign: merged })
    }),
  )

/**
 * Sandbox layer: restricts the current `Interpreter`'s `foreign` implementations
 * (including any caller-supplied `step` options) to only those whose exact
 * `id@version` names appear in every layered allowlist. Any disallowed foreign op
 * is omitted so evaluation refuses it cleanly with `Node.Refusal`.
 */
export const withAllowlist = (
  allowedForeignOps: ReadonlyArray<Node.ForeignOp>,
): Layer.Layer<never> => {
  const allowlist = allowedOps(allowedForeignOps)
  return Layer.effect(
    Interpreter,
    Effect.map(Effect.service(Interpreter), current => {
      const filtered = filterForeign(current.foreign, Node.foreignAllowlist(allowlist))
      const nextName = `${current.name}:sandbox`
      return current.rebind !== undefined
        ? current.rebind({ name: nextName, foreign: filtered, allowlist })
        : makeMemoryBackend({ name: nextName, foreign: filtered, allowlist })
    }),
  )
}

const wrapTracing = (inner: InterpreterBackend, prefix: string): InterpreterBackend => ({
  name: inner.name,
  foreign: inner.foreign,
  eval: (expr, env) =>
    inner
      .eval(expr, env)
      .pipe(Effect.withSpan(`${prefix}.eval`, { attributes: { backend: inner.name } })),
  judge: (expr, partial) =>
    inner
      .judge(expr, partial)
      .pipe(Effect.withSpan(`${prefix}.judge`, { attributes: { backend: inner.name } })),
  residualize: (expr, partial) =>
    inner
      .residualize(expr, partial)
      .pipe(Effect.withSpan(`${prefix}.residualize`, { attributes: { backend: inner.name } })),
  step: (transition, state, input, ...args) =>
    inner
      .step(transition, state, input, ...args)
      .pipe(Effect.withSpan(`${prefix}.step`, { attributes: { backend: inner.name } })),
  runFn: (fn, args) =>
    inner.runFn(fn, args).pipe(
      Effect.withSpan(`${prefix}.runFn`, {
        attributes: { backend: inner.name },
      }),
    ),
  allow: (policy, rule, env) =>
    inner.allow(policy, rule, env).pipe(
      Effect.withSpan(`${prefix}.allow`, {
        attributes: { backend: inner.name, rule: rule.name },
      }),
    ),
  ...(inner.rebind === undefined
    ? {}
    : { rebind: next => wrapTracing(inner.rebind!(next), prefix) }),
})

/** Wrap the current `Interpreter` so every operation emits an `Effect.withSpan`. */
export const withTracing = (options?: {
  readonly prefix?: string | undefined
}): Layer.Layer<never> => {
  const prefix = options?.prefix ?? 'metakit.interpreter'
  return Layer.effect(
    Interpreter,
    Effect.map(Effect.service(Interpreter), inner => wrapTracing(inner, prefix)),
  )
}

const wrapObserver = (
  inner: InterpreterBackend,
  observer: InterpreterObserver,
): InterpreterBackend => ({
  name: inner.name,
  foreign: inner.foreign,
  eval: (expr, env) =>
    Effect.gen(function* () {
      const start = yield* Clock.currentTimeMillis
      const exit = yield* Effect.exit(inner.eval(expr, env))
      const end = yield* Clock.currentTimeMillis
      yield* observer({
        kind: 'eval',
        backend: inner.name,
        durationMs: end - start,
        ok: Exit.isSuccess(exit),
      })
      return yield* exit
    }),
  judge: (expr, partial) =>
    Effect.gen(function* () {
      const start = yield* Clock.currentTimeMillis
      const verdict = yield* inner.judge(expr, partial)
      const end = yield* Clock.currentTimeMillis
      yield* observer({
        kind: 'judge',
        backend: inner.name,
        durationMs: end - start,
        verdict: verdict._tag,
      })
      return verdict
    }),
  residualize: (expr, partial) =>
    Effect.gen(function* () {
      const start = yield* Clock.currentTimeMillis
      const out = yield* inner.residualize(expr, partial)
      const end = yield* Clock.currentTimeMillis
      yield* observer({
        kind: 'residualize',
        backend: inner.name,
        durationMs: end - start,
      })
      return out
    }),
  step: (transition, state, input, ...args) =>
    Effect.gen(function* () {
      const start = yield* Clock.currentTimeMillis
      const exit = yield* Effect.exit(inner.step(transition, state, input, ...args))
      const end = yield* Clock.currentTimeMillis
      yield* observer({
        kind: 'step',
        backend: inner.name,
        durationMs: end - start,
        ok: Exit.isSuccess(exit),
      })
      return yield* exit
    }),
  runFn: (fn, args) =>
    Effect.gen(function* () {
      const start = yield* Clock.currentTimeMillis
      const exit = yield* Effect.exit(inner.runFn(fn, args))
      const end = yield* Clock.currentTimeMillis
      yield* observer({
        kind: 'runFn',
        backend: inner.name,
        durationMs: end - start,
        ok: Exit.isSuccess(exit),
      })
      return yield* exit
    }),
  allow: (policy, rule, env) =>
    Effect.gen(function* () {
      const start = yield* Clock.currentTimeMillis
      const allowed = yield* inner.allow(policy, rule, env)
      const end = yield* Clock.currentTimeMillis
      yield* observer({
        kind: 'allow',
        backend: inner.name,
        rule: rule.name,
        durationMs: end - start,
        allowed,
      })
      return allowed
    }),
  ...(inner.rebind === undefined
    ? {}
    : { rebind: next => wrapObserver(inner.rebind!(next), observer) }),
})

/**
 * Middleware layer that notifies `observer` after every interpreter operation,
 * measuring elapsed duration using Effect's `Clock`.
 */
export const withObserver = (observer: InterpreterObserver): Layer.Layer<never> =>
  Layer.effect(
    Interpreter,
    Effect.map(Effect.service(Interpreter), inner => wrapObserver(inner, observer)),
  )
