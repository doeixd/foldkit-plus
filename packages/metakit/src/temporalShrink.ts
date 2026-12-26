/**
 * Four-phase reference-replayed history shrinking (`Temporal.shrink`).
 *
 * Shrinks a failing `Generated<M>` or `Witness<M>` by rebuilding every
 * candidate through `History.generated` / `History.witnessTrace` so shrunk
 * histories never carry stale `ObservedWrite`s or broken pins, and always
 * verify via `History.verify` and `History.adopt`.
 */
import { Effect, Match, Option, Result, Schema, SchemaAST } from 'effect'
import { givenImplementations } from './historyForeign.js'
import { isEffectRedacted } from './effectValue.js'
import { optionInner } from './absenceShape.js'
import { covers } from './abstract/readers.js'
import { heldOption } from './heldOption.js'
import * as History from './history.js'
import { childElementAst, childFieldAst } from './historyRedact.js'
import { getMachineCodecs } from './historySchema.js'
import { lengthsOf, numberShape } from './passes/shapeSchema.js'
import { isHeldList } from './pathStore.js'
import { step as runStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'

/** Maximum recursion depth for lazy Schema-guided value shrinking (Phase 4). */
export const MAX_SHRINK_DEPTH = 16

/** Options for `Temporal.shrink`. */
export interface ShrinkOptions {
  /** Maximum candidate re-evaluations during shrinking (non-negative int). Default: 200. */
  readonly maxShrinkSteps?: number
  /**
   * When `true` (default), keeps `history.start` fixed so reachability from
   * `machine.start` (`reached: true`) is preserved. Set `false` to also try
   * advancing `start` via prefix drops for local defects.
   */
  readonly preserveStart?: boolean
}

/** History origins that carry re-steppable `SentCommand`s. */
export type ShrinkableHistory<M extends History.AnyMachine> =
  | History.Generated<M>
  | History.Witness<M>

/** Outcome of `Temporal.shrink`. */
export interface ShrinkResult<M extends History.AnyMachine, H extends ShrinkableHistory<M>> {
  readonly history: H
  readonly originalEntries: number
  readonly shrunkEntries: number
  readonly stepsUsed: number
  readonly exhausted: boolean
}

const isPlainStruct = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' &&
  v !== null &&
  !Array.isArray(v) &&
  !(v instanceof Date) &&
  !(v instanceof RegExp) &&
  !(v instanceof Set) &&
  !(v instanceof Map) &&
  !isHeldList(v) &&
  !isEffectRedacted(v)

/**
 * Lazy, depth-bounded generator yielding strictly simpler candidate values
 * guided by `ast`. Redacted values are atomic and never shrunk.
 */
function* shrinkValue(value: unknown, ast: SchemaAST.AST, depth: number): Generator<unknown> {
  if (depth >= MAX_SHRINK_DEPTH) return
  if (isEffectRedacted(value)) return

  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const option = heldOption(value)
  if (Option.isSome(option)) {
    if (Option.isNone(option.value)) return
    yield Option.none()
    const innerAst = optionInner(cur)
    if (Option.isSome(innerAst)) {
      for (const s of shrinkValue(option.value.value, innerAst.value, depth + 1)) {
        yield Option.some(s)
      }
    }
    return
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value === 0) return
    const shapeOpt = numberShape(cur)
    const seen = new Set<number>([value])
    const candidates: Array<number> = [0]
    if (Option.isSome(shapeOpt)) {
      const shape = shapeOpt.value
      if (Option.isSome(shape.min)) {
        const lo =
          shape.min.value.open && shape.integer ? shape.min.value.value + 1 : shape.min.value.value
        if (Math.abs(lo) < Math.abs(value)) candidates.push(lo)
      }
      if (Option.isSome(shape.max)) {
        const hi =
          shape.max.value.open && shape.integer ? shape.max.value.value - 1 : shape.max.value.value
        if (Math.abs(hi) < Math.abs(value)) candidates.push(hi)
      }
    }
    const half = Math.trunc(value / 2)
    candidates.push(half)
    const step = value > 0 ? value - 1 : value + 1
    candidates.push(step)
    for (const c of candidates) {
      if (Number.isFinite(c) && !seen.has(c)) {
        seen.add(c)
        yield c
      }
    }
    return
  }

  if (typeof value === 'string') {
    if (value.length === 0) return
    const seen = new Set<string>([value])
    const candidates: Array<string> = ['']
    const lenBounds = lengthsOf(cur)
    let minLen = 0
    for (const bound of lenBounds) {
      if (bound.min > minLen) minLen = bound.min
    }
    if (minLen > 0 && minLen < value.length) {
      candidates.push(value.slice(0, minLen))
    }
    candidates.push(value.slice(0, Math.floor(value.length / 2)))
    candidates.push(value.slice(0, value.length - 1))
    for (const c of candidates) {
      if (!seen.has(c)) {
        seen.add(c)
        yield c
      }
    }
    return
  }

  if (typeof value === 'boolean') {
    if (value) yield false
    return
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return
    yield []
    for (let i = 0; i < value.length; i++) {
      yield [...value.slice(0, i), ...value.slice(i + 1)]
    }
    for (let i = 0; i < value.length; i++) {
      const elemAst = childElementAst(cur, i)
      if (elemAst === undefined) continue
      for (const s of shrinkValue(value[i], elemAst, depth + 1)) {
        const next = value.slice()
        next[i] = s
        yield next
      }
    }
    return
  }

  if (isPlainStruct(value)) {
    for (const key of Object.keys(value)) {
      const fieldAst = childFieldAst(cur, key)
      if (fieldAst === undefined) continue
      for (const s of shrinkValue(value[key], fieldAst, depth + 1)) {
        yield { ...value, [key]: s }
      }
    }
  }
}

/**
 * Shrink a failing `Generated<M>` or `Witness<M>` history to a minimal history
 * of the same origin that still satisfies `stillFails`. Every candidate is
 * re-stepped through `History.generated` / `History.witnessTrace` so the shrunk
 * history has exact `ObservedWrite`s and valid `pins`.
 */
export const shrink = <M extends History.AnyMachine, H extends ShrinkableHistory<M>, R = never>(
  machine: M,
  history: H,
  stillFails: (candidate: H) => Effect.Effect<boolean, never, R>,
  options?: ShrinkOptions,
): Effect.Effect<
  ShrinkResult<M, H>,
  History.HistorySchemaError | History.UnrecordableError | History.HistoryEncodeError,
  R
> => {
  const maxShrinkSteps = options?.maxShrinkSteps ?? 200
  if (!Number.isInteger(maxShrinkSteps) || maxShrinkSteps < 0) {
    throw new Error(
      `[metakit] Temporal.shrink: maxShrinkSteps must be a non-negative integer, got ${String(maxShrinkSteps)}`,
    )
  }
  const preserveStart = options?.preserveStart ?? true

  return Effect.gen(function* () {
    yield* Effect.fromResult(getMachineCodecs(machine))

    const originalEntries = history.entries.length
    const target: ShrinkableHistory<M> = history
    const minEntries: number = Match.valueTags(target, {
      Generated: () => 0,
      Witness: () => 1,
    })

    let bestHistory: H = history
    let bestStart: History.StateOf<M> = history.start
    let bestCommands: ReadonlyArray<History.SentCommand<M>> = history.entries.map(e => e.command)
    let stepsUsed = 0
    let exhausted = false

    const tryCandidate = (
      start: History.StateOf<M>,
      commands: ReadonlyArray<History.SentCommand<M>>,
      startChanged: boolean,
    ): Effect.Effect<
      Option.Option<H>,
      History.HistorySchemaError | History.HistoryEncodeError,
      R
    > =>
      Effect.gen(function* () {
        if (commands.length < minEntries) return Option.none()
        if (stepsUsed >= maxShrinkSteps) {
          exhausted = true
          return Option.none()
        }
        stepsUsed++

        const built: Option.Option<H> = yield* Match.valueTags(target, {
          Generated: gen =>
            History.generated(machine, start, commands, {
              mode: gen.mode,
              seed: gen.seed,
              bounds: gen.bounds,
              assumptions: gen.assumptions,
            }).pipe(
              Effect.map(h => Option.some(h as H)),
              Effect.catchTag(['UnrecordableError', 'ImplementationError'], () =>
                Effect.succeed(Option.none<H>()),
              ),
            ),
          Witness: wit =>
            History.witnessTrace(machine, start, commands, wit.claim, {
              mode: wit.mode,
              reached: startChanged ? false : wit.reached,
            }).pipe(
              Effect.map(h => Option.some(h as H)),
              Effect.catchTag('WitnessError', () => Effect.succeed(Option.none<H>())),
              Effect.catchTag(['UnrecordableError', 'ImplementationError'], () =>
                Effect.succeed(Option.none<H>()),
              ),
            ),
        })

        if (Option.isNone(built)) return Option.none()
        const ok = yield* stillFails(built.value)
        return ok ? built : Option.none()
      })

    // Phase 1: Prefix binary search (O(log n)).
    if (bestCommands.length > minEntries && !exhausted) {
      let lo = minEntries
      let hi = bestCommands.length
      while (lo < hi && !exhausted) {
        const mid = Math.floor((lo + hi) / 2)
        const cand = yield* tryCandidate(bestStart, bestCommands.slice(0, mid), false)
        if (Option.isSome(cand)) {
          bestHistory = cand.value
          bestCommands = bestCommands.slice(0, mid)
          hi = mid
        } else {
          lo = mid + 1
        }
      }
    }

    // Phase 2: Delta debugging (ddmin) entry deletion.
    let chunkSize = Math.floor(bestCommands.length / 2)
    while (chunkSize >= 1 && bestCommands.length > minEntries && !exhausted) {
      let offset = 0
      let madeProgress = false
      while (offset < bestCommands.length && bestCommands.length > minEntries && !exhausted) {
        const end = Math.min(offset + chunkSize, bestCommands.length)
        const candidateCommands = [...bestCommands.slice(0, offset), ...bestCommands.slice(end)]
        if (candidateCommands.length < minEntries) {
          offset += chunkSize
          continue
        }
        const cand = yield* tryCandidate(bestStart, candidateCommands, false)
        if (Option.isSome(cand)) {
          bestHistory = cand.value
          bestCommands = candidateCommands
          madeProgress = true
        } else {
          offset += chunkSize
        }
      }
      if (chunkSize === 1 && madeProgress) continue
      chunkSize = Math.floor(chunkSize / 2)
    }

    // Phase 3: Optional start advancement (only when preserveStart is false).
    if (!preserveStart && bestCommands.length > minEntries && !exhausted) {
      const foreignImpls = Option.getOrUndefined(yield* givenImplementations)
      const readerOpts = foreignImpls === undefined ? undefined : { foreign: foreignImpls }
      const states: Array<History.StateOf<M>> = [bestStart]
      let curState = bestStart
      for (const cmd of bestCommands) {
        const tr = machine.transitions[cmd.arm] as Transition<
          History.StateOf<M>,
          unknown,
          unknown,
          unknown
        >
        const stepped = runStep(
          tr,
          curState,
          cmd.input,
          ...([cmd.supplied, readerOpts] as unknown as Parameters<
            typeof runStep<History.StateOf<M>, unknown, unknown, unknown>
          > extends [any, any, any, ...infer Rest]
            ? Rest
            : never),
        )
        if (Result.isSuccess(stepped)) {
          curState = stepped.success.state
        }
        states.push(curState)
      }

      const baseCommands = bestCommands
      let lo = 1
      let hi = baseCommands.length - minEntries
      while (lo <= hi && !exhausted) {
        const mid = Math.ceil((lo + hi) / 2)
        const nextStart = states[mid]!
        const nextCommands = baseCommands.slice(mid)
        const cand = yield* tryCandidate(nextStart, nextCommands, true)
        if (Option.isSome(cand)) {
          bestHistory = cand.value
          bestStart = nextStart
          bestCommands = nextCommands
          lo = mid + 1
        } else {
          hi = mid - 1
        }
      }
    }

    // Phase 4: Lazy, depth-bounded Schema-guided value shrinking.
    const startChanged = bestStart !== history.start
    for (let i = 0; i < bestCommands.length && !exhausted; i++) {
      const tr = machine.transitions[bestCommands[i]!.arm] as Transition<
        History.StateOf<M>,
        unknown,
        unknown,
        unknown
      >

      const shrinkSlot = (
        slot: 'input' | 'supplied',
        schemaOpt: Option.Option<Schema.Top>,
      ): Effect.Effect<void, History.HistorySchemaError | History.HistoryEncodeError, R> =>
        Effect.gen(function* () {
          if (Option.isNone(schemaOpt)) return
          const schema = schemaOpt.value
          // A shrunk value stays one the arm's answers are about (`covers`).
          const isValid = covers(schema)
          const ast = SchemaAST.toType(schema.ast)

          let improved = true
          while (improved && !exhausted) {
            improved = false
            const currentCmd = bestCommands[i]!
            const currentVal = slot === 'input' ? currentCmd.input : currentCmd.supplied
            for (const candidateVal of shrinkValue(currentVal, ast, 0)) {
              if (exhausted) break
              if (!isValid(candidateVal)) continue
              const nextCmd = {
                ...currentCmd,
                [slot]: candidateVal,
              } as History.SentCommand<M>
              const nextCommands = bestCommands.map((c, idx) => (idx === i ? nextCmd : c))
              const cand = yield* tryCandidate(bestStart, nextCommands, startChanged)
              if (Option.isSome(cand)) {
                bestHistory = cand.value
                bestCommands = nextCommands
                improved = true
                break
              }
            }
          }
        })

      yield* shrinkSlot('input', tr.inputSchema)
      yield* shrinkSlot('supplied', tr.suppliedSchema)
    }

    return {
      history: bestHistory,
      originalEntries,
      shrunkEntries: bestCommands.length,
      stepsUsed,
      exhausted,
    }
  })
}
