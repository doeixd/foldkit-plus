import {
  Clock,
  Context,
  Data,
  Effect,
  Fiber,
  Layer,
  Option,
  Result,
  Semaphore,
  type Scope,
} from 'effect'
import type { Solver as Z3Solver } from 'z3-solver'
import { givenMillis } from '../givenBound.js'
import type * as Node from '../node.js'
import type { Slice } from '../abstract/check.js'
import { withinTime } from '../abstract/readers.js'
import type { ProveOptions } from '../prove.js'
import * as Verdict from '../verdict.js'
import { explain, LowerUnsupportedError } from '../passes/error.js'
import * as Pass from '../passes/pass.js'
import * as Pipeline from '../passes/pipeline.js'
import * as Target from '../passes/target.js'
import { lowering, z3LowerPass, z3TargetId, type Term, type Z3 } from './lower.js'
import { shapeOf } from './shape.js'
import { readModel } from './witness.js'
import { checkOf, hasLoaded, loadsUsedUp, loadZ3 } from './z3Instance.js'

/** `z3-solver`, an optional peer, could not be loaded when a proof needed it. */
export class SolverUnavailableError extends Data.TaggedError('SolverUnavailableError')<{
  readonly cause: unknown
}> {
  override get message(): string {
    return 'metakit/prove needs the optional peer "z3-solver" for a goal its synchronous checks leave undecided'
  }
}

const DEFAULT_TIMEOUT_MS = 10_000

/** The milliseconds a proof under `options` may take. */
export const timeoutOf = (options: { readonly timeoutMs?: number } | undefined): number =>
  givenMillis('timeoutMs', options?.timeoutMs ?? DEFAULT_TIMEOUT_MS)

/**
 * `timeoutOf` as a kept proof's key names it, so one kept under one time is not given back under
 * another. A key holds no `Infinity`, which has no form in JSON: no timeout is the word `none`.
 */
export const timeoutKeyOf = (
  options: { readonly timeoutMs?: number } | undefined,
): number | 'none' => {
  const timeoutMs = timeoutOf(options)
  return timeoutMs === Infinity ? 'none' : timeoutMs
}
// Z3's floating-point theory can run far past what a proof is worth, so a goal over a finite real field is cut to this whatever `timeoutMs` asks; the verdict's reason says so.
const FP_TIMEOUT_MS = 2_000

/** What is left of a budget of `budgetMs` that began at `startedAt`; zero or less means it is spent. */
export const remainingBudget = (budgetMs: number, startedAt: number, now: number): number =>
  budgetMs - (now - startedAt)

// Z3's own timeout ends a fifth (at most a second) before the caller's bound, so Z3 usually stops
// by itself and reports why; the bound is for when it does not. Z3 overran a 10% margin of half
// a second under a loaded test run.
const Z3_MARGIN_MS = 1_000
// Z3 reads its timeout as an unsigned 32-bit integer, whose largest value is no timeout.
const Z3_NO_TIMEOUT = 0xffff_ffff
const z3Timeout = (leftMs: number): number =>
  Math.min(Z3_NO_TIMEOUT, Math.max(1, Math.ceil(leftMs - Math.min(Z3_MARGIN_MS, leftMs / 5))))

const budgetReason = (ms: number, capped: boolean): string =>
  `z3 gave up after ${ms}ms${capped ? ' (the most it spends on a floating-point field)' : ''}`

export type Proof = Verdict.Verdict<Readonly<Record<string, unknown>>>

/** The goal handed to a backend after the synchronous checks. */
export interface SolverProblem {
  readonly slices: ReadonlyArray<Slice>
  /** Rules that hold of every environment considered. They only narrow the search: one the solver cannot read is left out of it. */
  readonly given: ReadonlyArray<Node.Node>
  /** The search is for an environment where one of these does not hold. */
  readonly goals: ReadonlyArray<Node.Node>
  /** How long the caller waits, from the call: a backend answers within it (the built-in one answers `Undecided` when it passes). */
  readonly timeoutMs: number
  /** What of `timeoutMs` the caller's synchronous checks spent before the solver was asked; 0 where absent. */
  readonly spentMs?: number
  /**
   * The lists with no length bound to hold as one row (`Shape.perRow`), by path; none where
   * absent. A backend that holds them as any other list answers no worse than undecided.
   */
  readonly perRow?: ReadonlyArray<string>
  /** Related-slot keys declared whole by `Prove.whole`, clearing slot absence and slot refusal only. */
  readonly wholeSlots?: ReadonlyArray<string>
}

/** Why the solver could not tell; `obligation` names it (the conformance sweeps count declines by its kind). */
interface Decline {
  readonly reason: string
  readonly obligation: Verdict.Obligation
}

export type SolverAnswer = Data.TaggedEnum<{
  /** No environment keeps `given` and breaks a goal. */
  Unsat: {}
  /** The solver's assignment, as an environment and as `path -> value`, and what the search did not hold it to. */
  Sat: {
    readonly env: unknown
    readonly flat: Readonly<Record<string, unknown>>
    readonly without?: Decline
  }
  /** The solver could not tell. */
  Undecided: Decline
}>
export const SolverAnswer = Data.taggedEnum<SolverAnswer>()

const undecided = (
  reason: string,
  kind: Verdict.Obligation['kind'],
  detail: string,
): SolverAnswer => SolverAnswer.Undecided({ reason, obligation: { kind, detail } })

const unlowered = (error: LowerUnsupportedError): Decline => {
  const detail = explain(error)
  return {
    reason: `z3 lowering unsupported: ${detail}`,
    obligation: { kind: 'unsupported', detail },
  }
}

const orderless = (path: string): SolverAnswer =>
  undecided(`"${path}" may hold NaN, which the checkers do not order`, 'refused', path)

/** When a solve began (before it waited for the gate), the clock it reads, and where it leaves a counterexample it found before its last ask. */
interface Session {
  readonly startedAt: number
  readonly now: () => number
  readonly found: (answer: SolverAnswer) => void
}

const solve = async (
  z3: Z3,
  solver: Z3Solver<'metakit'>,
  check: ReturnType<typeof checkOf>,
  problem: SolverProblem,
  session: Session,
): Promise<SolverAnswer> => {
  const { now } = session
  const shape = shapeOf(problem.slices, new Set(problem.perRow))
  const hasFp = [...shape.paths.values()].some(info => info.sort === 'real')
  // Every ask gets what the caller's budget has left after the gate and the asks before it.
  const capped =
    hasFp && FP_TIMEOUT_MS < remainingBudget(problem.timeoutMs, session.startedAt, now())
  const effectiveTimeout = capped ? FP_TIMEOUT_MS : problem.timeoutMs
  const startedAt = capped ? now() : session.startedAt
  solver.set('timeout', z3Timeout(remainingBudget(effectiveTimeout, startedAt, now())))
  const lowered = lowering(z3, solver, shape)
  const { lower, holds, fails, opaque, nanReads, flagVar } = lowered

  for (const slotKey of problem.wholeSlots ?? []) {
    solver.add(z3.Not(flagVar(`relAbsent:${slotKey}`)))
    solver.add(z3.Not(flagVar(`relRefused:${slotKey}`)))
  }

  // A rule narrows the search, so a proof found without one stands, and a counterexample is replayed
  // under every rule. One the solver cannot read is left out, and one that reads a number that may be
  // NaN, which the solver holds never to be, helps to find a counterexample and proves nothing.
  let without: Decline | undefined
  const overNaN: Array<ReturnType<typeof holds>> = []
  let mayBeNaN = Option.none<string>()
  for (const rule of problem.given) {
    nanReads.clear()
    try {
      const kept = holds(lower(rule))
      const [path] = nanReads
      if (path === undefined) solver.add(kept)
      else {
        overNaN.push(kept)
        mayBeNaN = Option.some(path)
      }
    } catch (error) {
      if (!(error instanceof LowerUnsupportedError)) throw error
      without ??= unlowered(error)
    }
  }
  const opaqueInRules = opaque.size
  if (problem.goals.length === 0) return SolverAnswer.Unsat()
  // A term of a goal the lowering cannot read throws its refusal, which `z3Solve` fails with.
  nanReads.clear()
  const goals: ReadonlyArray<Term> = problem.goals.map(lower)
  solver.add(z3.Or(...goals.map(goal => z3.Not(holds(goal)))))
  // Z3 answers a solver that was pushed by a slower way, so one is pushed only for these.
  if (overNaN.length > 0) solver.push()
  for (const kept of overNaN) solver.add(kept)

  let status = await check()
  if (status === 'unsat' && nanReads.size === 0 && overNaN.length > 0) {
    solver.pop()
    const left = remainingBudget(effectiveTimeout, startedAt, now())
    if (left <= 0) return undecided(budgetReason(effectiveTimeout, capped), 'budget', 'timeout')
    solver.set('timeout', z3Timeout(left))
    if ((await check()) !== 'unsat') return orderless(Option.getOrThrow(mayBeNaN))
  }
  // A witness holds no text with a NUL where one without exists: the replay writes none.
  const nul = lowered.nulFlags()
  if (status === 'sat' && nul.length > 0) {
    const left = remainingBudget(effectiveTimeout, startedAt, now())
    if (left <= 0) return undecided(budgetReason(effectiveTimeout, capped), 'budget', 'timeout')
    solver.set('timeout', z3Timeout(left))
    solver.add(z3.And(...nul.map(flag => z3.Not(flag))))
    status = await check()
    if (status === 'unsat') {
      return undecided(
        'every counterexample holds text with a NUL, which the text operations refuse',
        'refused',
        'text holding a NUL',
      )
    }
  }
  if (status === 'unknown') {
    const why = solver.reasonUnknown()
    return /timeout|canceled/.test(why)
      ? undecided(budgetReason(effectiveTimeout, capped), 'budget', why)
      : undecided(`z3 could not decide: ${why}`, 'nonlinear', why)
  }
  if (status === 'unsat' && nanReads.size > 0) return orderless([...nanReads][0]!)
  if (status === 'unsat') return SolverAnswer.Unsat()
  if (opaque.size > 0) {
    const names = Array.from(opaque.keys()).join(', ')
    const about: Decline = {
      reason: 'counterexample involves opaque term',
      obligation: { kind: 'opaque', detail: names },
    }
    if (opaque.size > opaqueInRules) return SolverAnswer.Undecided(without ?? about)
    without ??= about
  }

  const read = (): SolverAnswer => {
    const model = solver.model()
    try {
      return Option.match(readModel(z3, model, shape, lowered, problem.slices), {
        onNone: () =>
          undecided(
            'the solver assignment could not be materialized as a witness',
            'unreplayed',
            'the solver assignment',
          ),
        onSome: built => SolverAnswer.Sat(without === undefined ? built : { ...built, without }),
      })
    } finally {
      model.release()
    }
  }
  let any = read()
  // If Z3 chose an unmaterializable string length, try once for a short string witness before declining.
  if (SolverAnswer.$is('Undecided')(any) && any.obligation.kind === 'unreplayed') {
    const strLens = Array.from(lowered.lengths).filter(([k]) => k.startsWith('strLen:'))
    const leftForShort = remainingBudget(effectiveTimeout, startedAt, now())
    if (strLens.length > 0 && leftForShort > 0) {
      solver.push()
      try {
        solver.set('timeout', z3Timeout(leftForShort))
        for (const [, v] of strLens) solver.add(v.le(1024))
        const short = await check()
        if (short === 'sat') any = read()
      } finally {
        solver.pop()
      }
    }
  }
  if (SolverAnswer.$is('Sat')(any)) session.found(any)
  else return any
  // A goal the model leaves refused or null is a counterexample evaluation refuses too, so its
  // replay fails (an Int pushed past the safe range). Ask for one where a goal is false; the
  // first stands where there is none, or when the bound passes during the ask.
  const left = remainingBudget(effectiveTimeout, startedAt, now())
  if (left <= 0) return any
  solver.push()
  try {
    solver.set('timeout', z3Timeout(left))
    solver.add(z3.Or(...goals.map(fails)))
    const decided = await check()
    return decided === 'sat' ? read() : any
  } finally {
    solver.pop()
  }
}

/** A backend solves one problem at a time per call and can register resources in its scope. */
export interface SolverBackend {
  readonly name: string
  readonly encoding: string
  /**
   * The solver's version, which a stored proof's evidence key holds (an
   * `EvidenceStore`): a backend without one keeps no proof, so a proof is
   * never reused across solvers that could answer differently.
   */
  readonly version?: Effect.Effect<string, SolverUnavailableError>
  readonly solve: (
    problem: SolverProblem,
  ) => Effect.Effect<SolverAnswer, SolverUnavailableError, Scope.Scope>
}

const timedOutReason = (timeoutMs: number): string => `no answer within the ${timeoutMs}ms timeout`

const timedOut = (timeoutMs: number): SolverAnswer =>
  undecided(timedOutReason(timeoutMs), 'budget', 'timeout')

/** The answer at the bound of a proof whose turn never came: it says nothing of the claim. */
const neverAsked = (timeoutMs: number): SolverAnswer =>
  undecided(
    `the solver was still loading or busy with another proof when the ${timeoutMs}ms timeout passed`,
    'budget',
    'waiting for the solver',
  )

/**
 * `run`, the synchronous checks a proof makes before the solver, within the caller's
 * `timeoutMs` (`withinTime`), and the milliseconds it spent, which the solver's share leaves
 * out (`SolverProblem.spentMs`); past the bound, the proof's `Unknown` for time.
 */
export const beforeSolver = <A>(
  options: ProveOptions | undefined,
  run: () => A,
): Result.Result<{ readonly value: A; readonly spentMs: number }, Proof> => {
  const timeoutMs = timeoutOf(options)
  const startedAt = Date.now()
  return Option.match(withinTime(timeoutMs, run), {
    onNone: () =>
      Result.fail(
        Verdict.Unknown(
          timedOutReason(timeoutMs),
          Option.some({ kind: 'budget', detail: 'timeout' }),
        ),
      ),
    onSome: value => Result.succeed({ value, spentMs: Date.now() - startedAt }),
  })
}

// z3-solver serializes WASM checks internally. Keep calls out of that queue so
// an interrupted caller either cancels its own active context or never starts.
const z3Gate = Semaphore.makeUnsafe(1) // state: the gate of the instance this copy's init() made; nothing a caller writes or names, so nothing collides; another copy gates its own instance and the two never meet
// The package's version, read without loading Z3; the specifier is a value so neither TypeScript nor a bundler resolves the optional peer.
const z3Package = 'z3-solver/package.json'
const z3Version = Effect.tryPromise({
  try: () =>
    import(/* @vite-ignore */ z3Package, { with: { type: 'json' } }).then(
      (module: { readonly default: { readonly version: string } }) => module.default.version,
    ),
  catch: cause => new SolverUnavailableError({ cause }),
})

const reasonOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause)

/**
 * One problem asked of the shared Z3 context: the answer, or the refusal of a
 * term its lowering cannot read.
 */
const z3Solve = (
  problem: SolverProblem,
): Effect.Effect<SolverAnswer, LowerUnsupportedError | SolverUnavailableError> =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock
    const now = () => clock.currentTimeMillisUnsafe()
    let found: Option.Option<SolverAnswer> = Option.none()
    let asked = false
    const spentMs = problem.spentMs ?? 0
    const session: Session = {
      startedAt: now() - spentMs,
      now,
      found: answer => {
        found = Option.some(answer)
      },
    }
    // The session runs on a fiber of its own, so the caller can answer at its bound while the
    // session keeps the permit until its native call returns: a check runs on a WASM thread,
    // a Z3 context is not safe to use from two threads, and so the next solve may not lower
    // or ask on the shared context before it. Z3 does not always stop at its timeout or at the
    // first interrupt (a long tactic, a cold worker), so that can be after the bound; the
    // interrupt is retried until the call returns or its instance is discarded (`checkOf`),
    // and what it returns goes to no one.
    const owned = yield* Effect.forkDetach(
      z3Gate.withPermit(
        Effect.gen(function* () {
          const usedUp = loadsUsedUp()
          if (Option.isSome(usedUp)) {
            return undecided(usedUp.value, 'unsupported', 'z3 loads used up')
          }
          const ready = yield* Effect.result(
            Effect.tryPromise({
              try: loadZ3,
              catch: cause => new SolverUnavailableError({ cause }),
            }),
          )
          if (Result.isFailure(ready)) {
            const { cause } = ready.failure
            // Z3 is here where it loaded before, or where what it lacks is memory (a `RangeError`).
            if (!hasLoaded() && !(cause instanceof RangeError)) {
              return yield* Effect.fail(ready.failure)
            }
            const reason = reasonOf(cause)
            return undecided(`z3 could not be loaded: ${reason}`, 'unsupported', reason)
          }
          const loaded = ready.success
          let running: Promise<SolverAnswer> | undefined
          return yield* Effect.tryPromise({
            try: signal => {
              asked = true
              const { z3 } = loaded
              const solver = new z3.Solver()
              const check = checkOf(loaded, solver, signal, now)
              running = solve(z3, solver, check, problem, session).finally(() => {
                if (!loaded.isDiscarded()) solver.release()
              })
              return running
            },
            catch: cause => cause,
          }).pipe(
            Effect.catch(cause => {
              if (cause instanceof LowerUnsupportedError) return Effect.fail(cause)
              const reason = reasonOf(cause)
              return Effect.succeed(undecided(`z3 solver failed: ${reason}`, 'unsupported', reason))
            }),
            Effect.ensuring(
              Effect.promise(async () => {
                // Do not let the next context start until the interrupted call has returned.
                await running?.catch(() => undefined)
              }),
            ),
          )
        }),
      ),
    )
    // The bound starts before the gate, so a wait for another solve's turn counts against it.
    return yield* Fiber.join(owned).pipe(
      Effect.timeoutOrElse({
        duration: Math.max(0, problem.timeoutMs - spentMs),
        // A counterexample read before the last ask still stands.
        orElse: () =>
          Effect.succeed(
            Option.getOrElse(found, () => (asked ? timedOut : neverAsked)(problem.timeoutMs)),
          ),
      }),
      // Stop the session without waiting for it: a timed-out or interrupted caller returns now.
      Effect.ensuring(Effect.forkDetach(Fiber.interrupt(owned))),
    )
  })

export const z3Backend: SolverBackend = {
  name: 'z3',
  encoding: 'metakit-smt-v1',
  version: z3Version,
  solve: problem =>
    z3Solve(problem).pipe(
      Effect.catchTag('LowerUnsupportedError', error =>
        Effect.succeed(SolverAnswer.Undecided(unlowered(error))),
      ),
    ),
}

/** Lowers a problem's goals to the solver's terms and asks Z3; a term it cannot read fails it. */
const z3ProvePass = Pass.effect<
  SolverProblem,
  SolverAnswer,
  LowerUnsupportedError | SolverUnavailableError
>({
  ...z3LowerPass,
  kind: 'lower',
  run: z3Solve,
})

/**
 * The solver target: a problem's goals lowered to Z3's terms and asked of
 * the solver, the answer being its output. A proof (`Prove.*`) reads a
 * refusal as an undecided goal, of the kind `unsupported`.
 */
export const z3Target = Target.make({
  id: z3TargetId,
  capabilities: { prove: Pipeline.start(z3ProvePass) },
  endings: {},
  runtime: [],
})

/** The solver used for escalation. Supply another backend with `Layer.succeed`. */
export const Solver = Context.Reference<SolverBackend>('metakit/prove/Solver', {
  defaultValue: () => z3Backend,
})

/** The built-in lazy local Z3 backend. */
export const z3SolverLayer = Layer.succeed(Solver, z3Backend)
