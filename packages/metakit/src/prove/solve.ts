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
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import type { Slice } from '../abstract/check.js'
import { withinTime } from '../abstract/readers.js'
import type { ProveOptions } from '../prove.js'
import * as Verdict from '../verdict.js'
import { explain, LowerUnsupportedError } from '../passes/error.js'
import * as Pass from '../passes/pass.js'
import * as Pipeline from '../passes/pipeline.js'
import * as Target from '../passes/target.js'
import { partitionFacts } from './facts.js'
import { lowering, z3LowerPass, z3TargetId, type Term, type Z3 } from './lower.js'
import { shapeOf } from './shape.js'
import { holdsOf, readModel, valid } from './witness.js'

/** `z3-solver`, an optional peer, could not be loaded when a proof needed it. */
export class SolverUnavailableError extends Data.TaggedError('SolverUnavailableError')<{
  readonly cause: unknown
}> {
  override get message(): string {
    return 'metakit/prove needs the optional peer "z3-solver" for a goal its synchronous checks leave undecided'
  }
}

export const DEFAULT_TIMEOUT_MS = 10_000
// Z3's floating-point theory can run far past what a proof is worth, so a goal over a finite real field is cut to this whatever `timeoutMs` asks; the verdict's reason says so.
const FP_TIMEOUT_MS = 2_000

/** What is left of a budget of `budgetMs` that began at `startedAt`; zero or less means it is spent. */
export const remainingBudget = (budgetMs: number, startedAt: number, now: number): number =>
  budgetMs - (now - startedAt)

// Z3's own timeout ends a fifth (at most a second) before the caller's bound, so Z3 usually stops
// by itself and reports why; the bound is for when it does not. Z3 overran a 10% margin of half
// a second under a loaded test run.
const Z3_MARGIN_MS = 1_000
const z3Timeout = (leftMs: number): number =>
  Math.max(1, Math.round(leftMs - Math.min(Z3_MARGIN_MS, leftMs / 5)))

const budgetReason = (ms: number, capped: boolean): string =>
  `z3 gave up after ${ms}ms${capped ? ' (the most it spends on a floating-point field)' : ''}`

export type Proof = Verdict.Verdict<Readonly<Record<string, unknown>>>

let loadedZ3: Option.Option<Promise<Z3>> = Option.none() // state: the memo of one import() and one init(); nothing a caller writes or names, so nothing collides; another copy of the package loads an instance of its own

/**
 * Load the backend once, with the one context every solve shares. z3-solver cannot free a context
 * on demand (only a garbage collection that does not come in time does), and about 200 of them
 * exhausted Z3's memory, so a solve takes a fresh Solver and releases it. The gate below
 * runs one solve at a time, so an interrupt reaches only the solve that holds it.
 */
const loadZ3: Effect.Effect<Z3, SolverUnavailableError> = Effect.tryPromise({
  try: () => {
    if (Option.isSome(loadedZ3)) return loadedZ3.value
    const loading = import('z3-solver').then(async ({ init }) => {
      const { Context } = await init()
      return new Context('metakit')
    })
    loadedZ3 = Option.some(loading)
    loading.catch(() => {
      loadedZ3 = Option.none()
    })
    return loading
  },
  catch: cause => new SolverUnavailableError({ cause }),
})

/** The goal handed to a backend after the synchronous checks. */
export interface SolverProblem {
  readonly slices: ReadonlyArray<Slice>
  /** Rules that hold of every environment considered. */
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

export type SolverAnswer = Data.TaggedEnum<{
  /** No environment keeps `given` and breaks a goal. */
  Unsat: {}
  /** The solver's assignment, as an environment and as `path -> value`. */
  Sat: { readonly env: unknown; readonly flat: Readonly<Record<string, unknown>> }
  /** The solver could not tell; `obligation` names why (the conformance sweeps count declines by its kind). */
  Undecided: { readonly reason: string; readonly obligation: Verdict.Obligation }
}>
export const SolverAnswer = Data.taggedEnum<SolverAnswer>()

const undecided = (
  reason: string,
  kind: Verdict.Obligation['kind'],
  detail: string,
): SolverAnswer => SolverAnswer.Undecided({ reason, obligation: { kind, detail } })

/** When a solve began (before it waited for the gate), the clock it reads, and where it leaves a counterexample it found before its last ask. */
interface Session {
  readonly startedAt: number
  readonly now: () => number
  readonly found: (answer: SolverAnswer) => void
}

const solve = async (
  z3: Z3,
  solver: Z3Solver<'metakit'>,
  problem: SolverProblem,
  signal: AbortSignal,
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

  // A term the lowering cannot read throws its refusal, which `z3Solve` fails with.
  for (const rule of problem.given) solver.add(holds(lower(rule)))
  if (problem.goals.length === 0) return SolverAnswer.Unsat()
  const goals: ReadonlyArray<Term> = problem.goals.map(lower)
  solver.add(z3.Or(...goals.map(goal => z3.Not(holds(goal)))))

  let status = await solver.check()
  signal.throwIfAborted()
  // A witness holds no text with a NUL where one without exists: the replay writes none.
  const nul = lowered.nulFlags()
  if (status === 'sat' && nul.length > 0) {
    const left = remainingBudget(effectiveTimeout, startedAt, now())
    if (left <= 0) return undecided(budgetReason(effectiveTimeout, capped), 'budget', 'timeout')
    solver.set('timeout', z3Timeout(left))
    solver.add(z3.And(...nul.map(flag => z3.Not(flag))))
    status = await solver.check()
    signal.throwIfAborted()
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
  if (nanReads.size > 0 && status === 'unsat') {
    const [path] = nanReads
    return undecided(`"${path}" may hold NaN, which the checkers do not order`, 'refused', path!)
  }
  if (status === 'unsat') return SolverAnswer.Unsat()
  if (opaque.size > 0) {
    return undecided(
      'counterexample involves opaque term',
      'opaque',
      Array.from(opaque.keys()).join(', '),
    )
  }

  const read = (): SolverAnswer => {
    const model = solver.model()
    try {
      return Option.match(readModel(z3, model, shape, lowered), {
        onNone: () =>
          undecided(
            'the solver assignment could not be materialized as a witness',
            'unreplayed',
            'the solver assignment',
          ),
        onSome: built => SolverAnswer.Sat(built),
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
        const short = await solver.check()
        signal.throwIfAborted()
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
    const decided = await solver.check()
    signal.throwIfAborted()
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

/**
 * `run`, the synchronous checks a proof makes before the solver, within the caller's
 * `timeoutMs` (`withinTime`), and the milliseconds it spent, which the solver's share leaves
 * out (`SolverProblem.spentMs`); past the bound, the proof's `Unknown` for time.
 */
export const beforeSolver = <A>(
  options: ProveOptions | undefined,
  run: () => A,
): Result.Result<{ readonly value: A; readonly spentMs: number }, Proof> => {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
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
    // interrupt is retried until the call returns, and what it returns goes to no one.
    const owned = yield* Effect.forkDetach(
      z3Gate.withPermit(
        Effect.gen(function* () {
          const z3 = yield* loadZ3
          let running: Promise<SolverAnswer> | undefined
          return yield* Effect.tryPromise({
            try: signal => {
              const solver = new z3.Solver()
              let retry: ReturnType<typeof setInterval> | undefined
              const interrupt = () => {
                z3.interrupt()
                // A cold WASM worker can enter check after the first interrupt.
                retry = setInterval(() => z3.interrupt(), 25)
              }
              signal.addEventListener('abort', interrupt, { once: true })
              running = solve(z3, solver, problem, signal, session).finally(() => {
                signal.removeEventListener('abort', interrupt)
                clearInterval(retry)
                solver.release()
              })
              return running
            },
            catch: cause => cause,
          }).pipe(
            Effect.catch(cause => {
              if (cause instanceof LowerUnsupportedError) return Effect.fail(cause)
              const reason = cause instanceof Error ? cause.message : String(cause)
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
        orElse: () => Effect.succeed(Option.getOrElse(found, () => timedOut(problem.timeoutMs))),
      }),
      // Stop the session without waiting for it: a timed-out or interrupted caller returns now.
      Effect.ensuring(Effect.forkDetach(Fiber.interrupt(owned))),
    )
  })

const z3Backend: SolverBackend = {
  name: 'z3',
  encoding: 'metakit-smt-v1',
  version: z3Version,
  solve: problem =>
    z3Solve(problem).pipe(
      Effect.catchTag('LowerUnsupportedError', error => {
        const detail = explain(error)
        return Effect.succeed(
          undecided(`z3 lowering unsupported: ${detail}`, 'unsupported', detail),
        )
      }),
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

const unreproduced: Proof = Verdict.Unknown(
  'the solver assignment could not be reproduced on a valid environment',
  Option.some({ kind: 'unreplayed', detail: 'the solver assignment' }),
)

const rulesOfSlices = (slices: ReadonlyArray<Slice>): ReadonlyArray<Node.Node> =>
  slices.flatMap(([under, schema]) =>
    Expr.rulesOf(schema).map(rule => Node.prefix(rule.expr.node, under)),
  )

/**
 * Whether the solver shows that no environment the Schemas of `slices` accept
 * keeps `given` and the facts of `options`; `false` where it finds one or
 * cannot tell.
 */
const admitsNothing = (
  slices: ReadonlyArray<Slice>,
  given: ReadonlyArray<Node.Node>,
  options: ProveOptions | undefined,
  spentMs: number,
  perRow: ReadonlyArray<string>,
): Effect.Effect<boolean, SolverUnavailableError> =>
  Effect.gen(function* () {
    const backend = yield* Solver
    const { wholeSlots, assumedNodes } = partitionFacts(options?.facts)
    // A goal of `false` fails in every environment, so the search is for one that keeps `given`.
    const answer = yield* Effect.scoped(
      backend.solve({
        slices,
        given: [...rulesOfSlices(slices), ...given, ...assumedNodes],
        goals: [Node.Lit({ value: false })],
        timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        spentMs,
        perRow,
        ...(wholeSlots.length === 0 ? {} : { wholeSlots }),
      }),
    )
    return SolverAnswer.$is('Unsat')(answer)
  })

/**
 * `verdict` as the answer to a claim under the facts of `options`: a `True`
 * lists them, and is vacuous where they, the Schemas of `slices` and `given`
 * admit no environment, since a proof under stronger assumptions asks again
 * whether anything satisfies them. A `True` reached without the
 * facts holds under them too. Anything else, or no facts, is `verdict`.
 */
export const underFacts = (
  verdict: Proof,
  slices: ReadonlyArray<Slice>,
  given: ReadonlyArray<Node.Node>,
  options: ProveOptions | undefined,
  spentMs: number,
  perRow: ReadonlyArray<string> = [],
): Effect.Effect<Proof, SolverUnavailableError> => {
  const { assumptions } = partitionFacts(options?.facts)
  if (!Verdict.isTrue(verdict) || assumptions.length === 0) return Effect.succeed(verdict)
  return Option.match(verdict.evidence, {
    onNone: () => Effect.succeed(verdict),
    onSome: evidence =>
      Effect.map(
        evidence.vacuous === true
          ? Effect.succeed(true)
          : admitsNothing(slices, given, options, spentMs, perRow),
        (vacuous): Proof =>
          Verdict.True(
            Option.some({
              ...Verdict.Proved(evidence.tier, evidence.solver, assumptions),
              ...(vacuous ? { vacuous: true } : {}),
            }),
          ),
      ),
  })
}

/**
 * Search for an environment the Schemas of `slices` accept where every rule
 * of `given` holds and one of `goals` does not. `True`: there is none, marked
 * vacuous where the facts of `options` leave no environment at all
 * (`underFacts`). `False`: one was found and replayed. Anything else is
 * `Unknown`.
 */
export const refute = (
  slices: ReadonlyArray<Slice>,
  given: ReadonlyArray<Node.Node>,
  goals: ReadonlyArray<Node.Node>,
  options: ProveOptions | undefined,
  reproduces: (env: unknown) => boolean,
  /** What of `timeoutMs` the checks before this one spent (`beforeSolver`). */
  spentMs = 0,
  /** The lists to hold as one row (`SolverProblem.perRow`). */
  perRow: ReadonlyArray<string> = [],
): Effect.Effect<
  { readonly verdict: Proof; readonly env: Option.Option<unknown> },
  SolverUnavailableError
> =>
  Effect.gen(function* () {
    const backend = yield* Solver
    const { wholeSlots, assumedNodes } = partitionFacts(options?.facts)
    const startedAt = Date.now()
    const solved = yield* Effect.scoped(
      backend.solve({
        slices,
        given: [...rulesOfSlices(slices), ...given, ...assumedNodes],
        goals,
        timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        spentMs,
        perRow,
        ...(wholeSlots.length === 0 ? {} : { wholeSlots }),
      }),
    )
    const answered: Effect.Effect<
      { readonly verdict: Proof; readonly env: Option.Option<unknown> },
      SolverUnavailableError
    > = SolverAnswer.$match(solved, {
      Unsat: () =>
        Effect.map(
          underFacts(
            Verdict.True(
              Option.some(
                Verdict.Proved(backend === z3Backend ? 'z3' : 'solver', {
                  backend: backend.name,
                  encoding: backend.encoding,
                }),
              ),
            ),
            slices,
            given,
            options,
            spentMs + (Date.now() - startedAt),
            perRow,
          ),
          proved => ({ verdict: proved, env: Option.none() }),
        ),
      Undecided: ({ reason, obligation }) =>
        Effect.succeed({
          verdict: Verdict.Unknown(reason, Option.some(obligation)),
          env: Option.none(),
        }),
      Sat: ({ env, flat }) =>
        Effect.succeed(
          valid(slices, env) &&
            given.every(rule => holdsOf(rule, env)) &&
            reproduces(env) &&
            assumedNodes.every(rule => holdsOf(rule, env))
            ? { verdict: Verdict.False(Option.some(flat)), env: Option.some(env) }
            : { verdict: unreproduced, env: Option.none() },
        ),
    })
    return yield* answered
  }).pipe(Effect.withSpan('metakit.prove.z3', { attributes: { goals: goals.length } }))
