/**
 * Pipelines of lowering passes, composed left to right:
 * `Pipeline.start(a).pipe(Pipeline.andThen(b), Pipeline.andThen(c))`. A pipeline of
 * synchronous passes runs with `runSync` and no Effect runtime; appending an
 * `EffectPass` makes it an `EffectPipeline`, run with `runEffect`.
 */
import { Effect, Pipeable, Result } from 'effect'
import type { EffectPass, Pass, SyncPass } from './pass.js'

type AnySyncPass = SyncPass<never, unknown, unknown>
type AnyPass = Pass<never, unknown, unknown, unknown>

/** A pipeline whose passes are all synchronous. */
export interface SyncPipeline<in In, out Out, out E = never> extends Pipeable.Pipeable {
  readonly _tag: 'SyncPipeline'
  readonly passes: ReadonlyArray<AnySyncPass>
  readonly _In?: (input: In) => void
  readonly _Out?: () => Out
  readonly _E?: () => E
}

/** A pipeline holding at least one `EffectPass`. */
export interface EffectPipeline<in In, out Out, out E = never, out R = never>
  extends Pipeable.Pipeable {
  readonly _tag: 'EffectPipeline'
  readonly passes: ReadonlyArray<AnyPass>
  readonly _In?: (input: In) => void
  readonly _Out?: () => Out
  readonly _E?: () => E
  readonly _R?: () => R
}

/** A synchronous or an effectful pipeline. */
export type Pipeline<In, Out, E = never, R = never> =
  | SyncPipeline<In, Out, E>
  | EffectPipeline<In, Out, E, R>

type Then<P, Out, E2> =
  P extends SyncPipeline<infer In, unknown, infer E1>
    ? SyncPipeline<In, Out, E1 | E2>
    : P extends EffectPipeline<infer In, unknown, infer E1, infer R1>
      ? EffectPipeline<In, Out, E1 | E2, R1>
      : never

type ThenEffect<P, Out, E2, R2> =
  P extends SyncPipeline<infer In, unknown, infer E1>
    ? EffectPipeline<In, Out, E1 | E2, R2>
    : P extends EffectPipeline<infer In, unknown, infer E1, infer R1>
      ? EffectPipeline<In, Out, E1 | E2, R1 | R2>
      : never

type Widen<P, E2> =
  P extends SyncPipeline<infer In, infer Out, infer E1>
    ? SyncPipeline<In, Out, E1 | E2>
    : P extends EffectPipeline<infer In, infer Out, infer E1, infer R1>
      ? EffectPipeline<In, Out, E1 | E2, R1>
      : never

/** What one stage of a traced run was given and gave back, with the pass that ran. */
export interface Stage {
  readonly pass: Pass<never, unknown, unknown, unknown>
  readonly input: unknown
  readonly output: Result.Result<unknown, unknown>
}

/** Every stage a run reached, in order, and the run's outcome. */
export interface Trace<Out, E> {
  readonly stages: ReadonlyArray<Stage>
  readonly result: Result.Result<Out, E>
}

function pipe(this: Pipeable.Pipeable) {
  return Pipeable.pipeArguments(this, arguments)
}

const syncPipeline = <In, Out, E>(
  passes: ReadonlyArray<AnySyncPass>,
): SyncPipeline<In, Out, E> => ({
  _tag: 'SyncPipeline',
  passes,
  pipe,
})

const effectPipeline = <In, Out, E, R>(
  passes: ReadonlyArray<AnyPass>,
): EffectPipeline<In, Out, E, R> => ({ _tag: 'EffectPipeline', passes, pipe })

const allSync = (passes: ReadonlyArray<AnyPass>): passes is ReadonlyArray<AnySyncPass> =>
  passes.every(pass => pass._tag === 'SyncPass')

const withPasses = (passes: ReadonlyArray<AnyPass>): Pipeline<never, unknown, unknown, unknown> =>
  allSync(passes) ? syncPipeline(passes) : effectPipeline(passes)

/** A pipeline of one pass. */
export function start<In, Out, E>(pass: SyncPass<In, Out, E>): SyncPipeline<In, Out, E>
export function start<In, Out, E, R>(pass: EffectPass<In, Out, E, R>): EffectPipeline<In, Out, E, R>
export function start(pass: AnyPass): Pipeline<never, unknown, unknown, unknown> {
  return withPasses([pass])
}

/**
 * Append `next`. The pipeline's output must be `next`'s input, checked on this
 * call: a stage that does not fit is an error on its own `Pipeline.andThen` line.
 */
export function andThen<In, Out, E2>(
  next: SyncPass<In, Out, E2>,
): <P extends Pipeline<never, NoInfer<In>, unknown, unknown>>(pipeline: P) => Then<P, Out, E2>
export function andThen<In, Out, E2, R2>(
  next: EffectPass<In, Out, E2, R2>,
): <P extends Pipeline<never, NoInfer<In>, unknown, unknown>>(
  pipeline: P,
) => ThenEffect<P, Out, E2, R2>
export function andThen(
  next: AnyPass,
): (
  pipeline: Pipeline<never, unknown, unknown, unknown>,
) => Pipeline<never, unknown, unknown, unknown> {
  return pipeline => withPasses([...pipeline.passes, next])
}

/**
 * Insert `inserted`, a pass from `anchor`'s output to the same type, right
 * after `anchor`. `anchor` is the pass value itself, found by identity; a
 * pipeline that does not hold it throws.
 */
export const after =
  <T, E2>(anchor: Pass<never, T, unknown, unknown>, inserted: SyncPass<NoInfer<T>, T, E2>) =>
  <P extends Pipeline<never, unknown, unknown, unknown>>(pipeline: P): Widen<P, E2> => {
    const held: ReadonlyArray<AnyPass> = pipeline.passes
    const index = held.indexOf(anchor)
    if (index === -1) {
      throw new Error(
        `[metakit] Pipeline.after: the pipeline does not hold the anchor pass '${anchor.meta.id}@${anchor.meta.version}'`,
      )
    }
    const passes = [...held.slice(0, index + 1), inserted, ...held.slice(index + 1)]
    // cast: inserting an endomorphism keeps the pipeline's input and output; only its error widens
    return withPasses(passes) as Widen<P, E2>
  }

/** The pipeline's identity: each pass's `id@version`, in order, for a cache key. */
export const identity = (pipeline: Pipeline<never, unknown, unknown, unknown>): string =>
  pipeline.passes.map(pass => `${pass.meta.id}@${pass.meta.version}`).join('->')

// cast (each `run*` below): stage `i`'s input is stage `i - 1`'s output, which
// `start` and `andThen` checked when the pipeline was built.
type RunSync<E> = (input: unknown) => Result.Result<unknown, E>
type RunEffect<E, R> = (input: unknown) => Effect.Effect<unknown, E, R>

/** Run a synchronous pipeline, stopping at the first pass that fails. No Effect runtime runs. */
export const runSync = <In, Out, E>(
  pipeline: SyncPipeline<In, Out, E>,
  input: In,
): Result.Result<Out, E> => {
  let current: unknown = input
  for (const pass of pipeline.passes) {
    const output = (pass.run as RunSync<E>)(current)
    if (Result.isFailure(output)) return Result.fail(output.failure)
    current = output.success
  }
  return Result.succeed(current as Out)
}

/** `runSync`, keeping every stage's input and output as data. */
export const runSyncWithTrace = <In, Out, E>(
  pipeline: SyncPipeline<In, Out, E>,
  input: In,
): Trace<Out, E> => {
  const stages: Array<Stage> = []
  let current: unknown = input
  for (const pass of pipeline.passes) {
    const output = (pass.run as RunSync<E>)(current)
    stages.push({ pass, input: current, output })
    if (Result.isFailure(output)) return { stages, result: Result.fail(output.failure) }
    current = output.success
  }
  return { stages, result: Result.succeed(current as Out) }
}

/** Run any pipeline as an `Effect`, stopping at the first pass that fails. */
export const runEffect = <In, Out, E, R>(
  pipeline: Pipeline<In, Out, E, R>,
  input: In,
): Effect.Effect<Out, E, R> =>
  Effect.suspend(() => {
    const passes: ReadonlyArray<AnyPass> = pipeline.passes
    const from = (index: number, current: unknown): Effect.Effect<Out, E, R> => {
      const pass = passes[index]
      if (pass === undefined) return Effect.succeed(current as Out)
      switch (pass._tag) {
        case 'SyncPass': {
          const output = (pass.run as RunSync<E>)(current)
          if (Result.isFailure(output)) return Effect.fail(output.failure)
          return from(index + 1, output.success)
        }
        case 'EffectPass':
          return Effect.flatMap((pass.run as RunEffect<E, R>)(current), next =>
            from(index + 1, next),
          )
      }
    }
    return from(0, input)
  })

/** `runEffect`, keeping every stage's input and output as data; a failing pass ends the trace, not the Effect. */
export const runEffectWithTrace = <In, Out, E, R>(
  pipeline: Pipeline<In, Out, E, R>,
  input: In,
): Effect.Effect<Trace<Out, E>, never, R> =>
  Effect.suspend(() => {
    const passes: ReadonlyArray<AnyPass> = pipeline.passes
    const stages: Array<Stage> = []
    const from = (index: number, current: unknown): Effect.Effect<Trace<Out, E>, never, R> => {
      const pass = passes[index]
      if (pass === undefined)
        return Effect.succeed({ stages, result: Result.succeed(current as Out) })
      const record = (
        output: Result.Result<unknown, E>,
      ): Effect.Effect<Trace<Out, E>, never, R> => {
        stages.push({ pass, input: current, output })
        if (Result.isFailure(output)) {
          return Effect.succeed({ stages, result: Result.fail(output.failure) })
        }
        return from(index + 1, output.success)
      }
      switch (pass._tag) {
        case 'SyncPass':
          return record((pass.run as RunSync<E>)(current))
        case 'EffectPass':
          return Effect.flatMap(Effect.result((pass.run as RunEffect<E, R>)(current)), record)
      }
    }
    return from(0, input)
  })
