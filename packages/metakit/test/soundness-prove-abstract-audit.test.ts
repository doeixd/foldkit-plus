/**
 * Regression tests closing Codex's retroactive soundness audit findings
 * (H1, H2, M1, M2, M3) across `Prove.*`, `Abstract.*`, and `mutantEquivalence*`.
 *
 * See `docs/design/metakit/probes/audit-prove-abstract-codex-2026-12-21.md`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Abstract } from '../src/abstract.js'
import { observeTransitionStep, type ObservedStep } from '../src/abstract/readers.js'
import * as Artifact from '../src/artifact.js'
import * as Change from '../src/change.js'
import * as Fn from '../src/fn.js'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Sets, Verdict } from '../src/index.js'
import * as Interpreter from '../src/interpreter.js'
import * as Language from '../src/language.js'
import * as Machine from '../src/machine.js'
import { proveTransitionEquivalent } from '../src/mutantEquivalence.js'
import { sameTransitionSchemas, writeSafetyGoals } from '../src/mutantEquivalenceGoals.js'
import * as Node from '../src/node.js'
import { isNullOp } from '../src/ops/optOps.js'
import { makeOp } from '../src/ops/rec.js'
import * as Prove from '../src/prove.js'
import { PROVER } from '../src/prove/evidence.js'
import { refute, shapeOf } from '../src/prove/readers.js'
import { candidateOf } from '../src/prove/witness.js'
import * as Transition from '../src/transition.js'
import { Refused, Why } from '../src/transitionStep.js'
import { Check, Rule } from '../src/valueCheck.js'
import { expectUnknown } from './support/unknownVerdict.js'

const NoInput = Schema.Struct({})
const NonNegInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

describe('H1 — transition equivalence checks complete admission and written obligations', () => {
  it('never proves { n: Finite } equivalent to { n: Int } when writing n := 0.5', async () => {
    const NumState = Schema.Struct({ n: Schema.Finite })
    const IntState = Schema.Struct({ n: Schema.Int })

    const orig = Transition.make({
      state: NumState,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, 0.5)],
    })
    const mut = Transition.make({
      state: IntState,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, 0.5)],
    })

    // Concrete outcomes disagree at the admitted starting state `{ n: 0 }`.
    const c1 = Transition.step(orig, { n: 0 }, {})
    const c2 = Transition.step(mut, { n: 0 }, {})
    expect(Result.isSuccess(c1)).toBe(true)
    expect(Result.isFailure(c2)).toBe(true)
    if (Result.isFailure(c2)) expect(c2.failure.why._tag).toBe('Invalid')

    expect(sameTransitionSchemas(orig, mut)).toBe(false)
    const verdict = await Effect.runPromise(
      proveTransitionEquivalent(NumState, orig, mut, { timeoutMs: 5_000 }),
    )
    expect(Verdict.isTrue(verdict)).toBe(false)
    expectUnknown(verdict, 'Schemas differ')
  })

  it('never proves looser and stricter refinements with the same TS type equivalent', async () => {
    const Loose = Schema.Struct({ n: Schema.Int })
    const Strict = Schema.Struct({ n: Schema.Int.check(Schema.isLessThanOrEqualTo(0)) })

    const orig = Transition.make({
      state: Loose,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    const mut = Transition.make({
      state: Strict,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })

    expect(Result.isSuccess(Transition.step(orig, { n: 0 }, {}))).toBe(true)
    expect(Result.isFailure(Transition.step(mut, { n: 0 }, {}))).toBe(true)

    const verdict = await Effect.runPromise(
      proveTransitionEquivalent(Loose, orig, mut, { timeoutMs: 5_000 }),
    )
    expect(Verdict.isTrue(verdict)).toBe(false)
    expectUnknown(verdict, 'Schemas differ')
  })

  it('declines schema-less loaded transitions with differing recorded input/state checks', async () => {
    const StateNullable = Schema.Struct({ n: Schema.NullOr(Schema.Int) })
    const StateInt = Schema.Struct({ n: Schema.Int })
    const LooseIn = Schema.Struct({ x: Schema.NullOr(Schema.Int) })
    const StrictIn = Schema.Struct({ x: Schema.Int })

    const tLooseIn = Transition.make({
      state: StateNullable,
      input: LooseIn,
      apply: ({ state, input }) => [Transition.set(state.n, input.x)],
    })
    const tStrictIn = Transition.make({
      state: StateNullable,
      input: StrictIn,
      apply: ({ state, input }) => [Transition.set(state.n, input.x)],
    })
    const tLooseState = Transition.make({
      state: StateNullable,
      input: StrictIn,
      apply: ({ state, input }) => [Transition.set(state.n, input.x)],
    })
    const tStrictState = Transition.make({
      state: StateInt,
      input: StrictIn,
      apply: ({ state, input }) => [Transition.set(state.n, input.x)],
    })

    const loadTr = async (tr: Transition.Transition<any, any, any, any>) => {
      const loadable = await Effect.runPromise(
        Artifact.encodeLoadable(tr, { profile: Language.safeIntK3 }),
      )
      return Result.getOrThrow(Interpreter.load(loadable, [])) as Transition.Transition<
        any,
        any,
        any,
        any
      >
    }

    const loadedLooseIn = await loadTr(tLooseIn)
    const loadedStrictIn = await loadTr(tStrictIn)
    expect(Option.isNone(loadedLooseIn.inputSchema)).toBe(true)
    expect(Option.isNone(loadedStrictIn.inputSchema)).toBe(true)
    expect(sameTransitionSchemas(loadedLooseIn, loadedStrictIn)).toBe(false)
    const vIn = await Effect.runPromise(
      proveTransitionEquivalent(StateNullable, loadedLooseIn, loadedStrictIn, {
        timeoutMs: 5_000,
      }),
    )
    expect(Verdict.isTrue(vIn)).toBe(false)
    expectUnknown(vIn, 'Schemas differ')

    const loadedLooseState = await loadTr(tLooseState)
    const loadedStrictState = await loadTr(tStrictState)
    expect(sameTransitionSchemas(loadedLooseState, loadedStrictState)).toBe(false)
    const vState = await Effect.runPromise(
      proveTransitionEquivalent(StateNullable, loadedLooseState, loadedStrictState, {
        timeoutMs: 5_000,
      }),
    )
    expect(Verdict.isTrue(vState)).toBe(false)
    expectUnknown(vState, 'Schemas differ')

    // Direct structural check on `accepts.input` with identical `keeps` / schemas.
    const checkOnlyDiff = {
      ...tStrictState,
      accepts: {
        ...tStrictState.accepts,
        input: [
          Check.Struct({
            fields: [
              { name: 'x', optional: false, check: Check.Number({ rules: [Rule.Finite()] }) },
            ],
          }) as Check,
        ],
      },
    }
    expect(sameTransitionSchemas(tStrictState, checkOnlyDiff)).toBe(false)
  })

  it('declines transitions with differing write-hold plans on the same target', async () => {
    const PlainState = Schema.Struct({ tags: Schema.Array(Schema.String) })
    const SetState = Schema.Struct({ tags: Sets.of(Schema.String) })
    const In = Schema.Struct({ t: Schema.String })

    const plainTr = Transition.make({
      state: PlainState,
      input: In,
      apply: ({ state }) => [Transition.set(state.tags, state.tags)],
    })
    const setTr = Transition.make({
      state: SetState,
      input: In,
      apply: ({ state }) => [Transition.set(state.tags, state.tags)],
    })
    expect(setTr.writes[0]!.holds).toBeDefined()
    expect(plainTr.writes[0]!.holds).toBeUndefined()

    // Also test identical schemas except one write carries a different hold plan.
    const sameSchemaDifferentHold = {
      ...plainTr,
      writes: [
        {
          ...plainTr.writes[0]!,
          holds: setTr.writes[0]!.holds,
        },
      ],
    }
    expect(sameTransitionSchemas(plainTr, sameSchemaDifferentHold)).toBe(false)
  })

  it('declines differing write lists when transition stateSchema is stricter than external schema', async () => {
    const OuterNull = Schema.Struct({
      a: Schema.NullOr(Schema.Int),
      n: Schema.NullOr(Schema.Int),
    })
    const InnerStrict = Schema.Struct({
      a: Schema.NullOr(NonNegInt),
      n: Schema.NullOr(Schema.Int),
    })

    const orig = Transition.make({
      state: InnerStrict,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.a, state.a), Transition.set(state.n, state.n)],
    })
    const mut = Transition.make({
      state: InnerStrict,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, state.n)],
    })

    const verdict = await Effect.runPromise(
      proveTransitionEquivalent(OuterNull, orig, mut, { timeoutMs: 5_000 }),
    )
    expect(Verdict.isTrue(verdict)).toBe(false)
    expectUnknown(verdict, 'state Schema differs from the external state Schema')
  })

  it('still proves equivalent transitions with identical schemas and obligations', async () => {
    const IntState = Schema.Struct({ n: Schema.Int })
    const orig = Transition.make({
      state: IntState,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 0))],
    })
    const mut = Transition.make({
      state: IntState,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, state.n)],
    })

    expect(sameTransitionSchemas(orig, mut)).toBe(true)
    const verdict = await Effect.runPromise(
      proveTransitionEquivalent(IntState, orig, mut, { timeoutMs: 5_000 }),
    )
    expect(Verdict.isTrue(verdict)).toBe(true)
  })
})

describe('H2 — single immutable ProofRequest prevents cache-key / execution drift', () => {
  it('keeps proofs from before the immutable request out of the current namespace', () => {
    // version-keys.test.ts checks the exact current reader against its recorded code.
    const revision = /\+prove@(\d+)$/.exec(PROVER.version)
    expect(Number(revision?.[1])).toBeGreaterThanOrEqual(15)
  })

  it('Prove.fn snapshots options.facts at construction time and never poisons EvidenceStore', async () => {
    const fn = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .ensures(({ result }) => Ord.gte(result, 0))
      .body(({ x }) => x)

    const p = Path.from(fn.paramsSchema)
    const facts: Array<Prove.ProveFact<{ readonly x: number }>> = []
    const opts = { facts, timeoutMs: 5_000 }

    // Construct with empty facts, then mutate the array BEFORE running.
    const deferred = Prove.fn(fn, opts)
    facts.push(Prove.assume(Ord.gte(p.x, 0), 'declared', 'non-negative x'))

    const [fromDeferred, unrestricted] = await Effect.runPromise(
      Effect.all([deferred, Prove.fn(fn, { timeoutMs: 5_000 })]).pipe(
        Effect.provide(Artifact.EvidenceStore.layerMemory),
      ),
    )

    expect(Verdict.isFalse(fromDeferred)).toBe(true)
    expect(Verdict.isFalse(unrestricted)).toBe(true)
  })

  it('Prove.fn reads options.facts once (getter trap) and isolates mutated fact objects', async () => {
    const fn = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .ensures(({ result }) => Ord.gte(result, 0))
      .body(({ x }) => x)
    const p = Path.from(fn.paramsSchema)
    const assumeNonNeg = Prove.assume(Ord.gte(p.x, 0), 'declared')

    let reads = 0
    const hostileOpts: Prove.ProveOptions = {
      timeoutMs: 5_000,
      get facts() {
        reads += 1
        return reads === 1 ? [] : [assumeNonNeg]
      },
    }

    const eff = Prove.fn(fn, hostileOpts)
    expect(reads).toBe(1)

    const [first, second] = await Effect.runPromise(
      Effect.all([eff, Prove.fn(fn, { timeoutMs: 5_000 })]).pipe(
        Effect.provide(Artifact.EvidenceStore.layerMemory),
      ),
    )
    expect(Verdict.isFalse(first)).toBe(true)
    expect(Verdict.isFalse(second)).toBe(true)

    // Mutating a fact object in place after construction cannot change repeated runs.
    const mutableFact = { ...assumeNonNeg } as {
      _tag: 'Assumed'
      expr: typeof assumeNonNeg extends { readonly expr: infer E } ? E : never
      evidence: 'declared'
    }
    const factList = [mutableFact]
    const conditional = Prove.fn(fn, { facts: factList, timeoutMs: 5_000 })
    factList.length = 0
    mutableFact.expr = Ord.lt(p.x, -100) as typeof mutableFact.expr

    const [run1, run2] = await Effect.runPromise(
      Effect.all([conditional, conditional]).pipe(
        Effect.provide(Artifact.EvidenceStore.layerMemory),
      ),
    )
    expect(Verdict.isTrue(run1)).toBe(true)
    expect(Verdict.isTrue(run2)).toBe(true)
  })

  it('Prove.machine snapshots options.facts at construction time and never poisons EvidenceStore', async () => {
    const State = Schema.Struct({ n: NonNegInt })
    const In = Schema.Struct({ d: Schema.Int })
    const Bump = Transition.make({
      state: State,
      input: In,
      apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.d))],
    })
    const M = Machine.make({ state: State, transitions: { Bump } })

    const paths = Transition.pathsOf(State, In, {})
    const facts: Array<Prove.ProveFact<any>> = []
    const opts = { facts, timeoutMs: 5_000 }

    const deferred = Prove.machine(M, opts)
    facts.push(Prove.assume(Ord.gte(paths.input.d, 0), 'declared'))

    const [fromDeferred, unrestricted] = await Effect.runPromise(
      Effect.all([deferred, Prove.machine(M, { timeoutMs: 5_000 })]).pipe(
        Effect.provide(Artifact.EvidenceStore.layerMemory),
      ),
    )
    expect(fromDeferred.ok).toBe(false)
    expect(fromDeferred.entries[0]!.status).toBe('refuted')
    expect(unrestricted.ok).toBe(false)
    expect(unrestricted.entries[0]!.status).toBe('refuted')
    expect(unrestricted.entries[0]!.reused).toBe(false)
  })

  it('Prove.transition and Prove.changeDecider snapshot options.facts at construction time', async () => {
    const State = Schema.Struct({ n: NonNegInt })
    const In = Schema.Struct({ d: Schema.Int })
    const Bump = Transition.make({
      state: State,
      input: In,
      apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.d))],
    })
    const paths = Transition.pathsOf(State, In, {})
    const trFacts: Array<Prove.ProveFact<any>> = []
    const deferredTr = Prove.transition(State, Bump, { facts: trFacts, timeoutMs: 5_000 })
    trFacts.push(Prove.assume(Ord.gte(paths.input.d, 0), 'declared'))

    const trVerdict = await Effect.runPromise(deferredTr)
    expect(Verdict.isFalse(trVerdict)).toBe(true)

    // Prove.changeDecider snapshots options at decider construction time.
    const S = Schema.Struct({ x: Schema.Int, y: Schema.Int })
    const sPaths = Path.from(S)
    const statePaths = Transition.pathsOf(S, NoInput, {}).state
    const question: Change.Question = {
      state: S,
      input: Option.none(),
      supplied: Option.none(),
      given: Node.Lit({ value: true }),
      before: Node.If({
        cond: Path.nodeOf(Ord.lt(statePaths.x, 0)),
        then: Path.nodeOf(statePaths.y),
        otherwise: Node.Lit({ value: 0 }),
      }),
      after: Node.If({
        cond: Path.nodeOf(Ord.lt(statePaths.x, 0)),
        then: Path.nodeOf(Num.add(statePaths.y, 1)),
        otherwise: Node.Lit({ value: 0 }),
      }),
    }
    const changeFacts: Array<Prove.ProveFact<any>> = []
    const decider = Prove.changeDecider({ facts: changeFacts, timeoutMs: 5_000 })
    // Mutating changeFacts after changeDecider(...) must not make `x >= 0` hold.
    changeFacts.push(Prove.assume(Ord.gte(sPaths.x, 0), 'declared'))

    const [fromDeferred, unrestricted] = await Effect.runPromise(
      Effect.all([decider(question), Prove.changeDecider({ timeoutMs: 5_000 })(question)]).pipe(
        Effect.provide(Artifact.EvidenceStore.layerMemory),
      ),
    )
    expect(Verdict.isFalse(fromDeferred)).toBe(true)
    expect(Verdict.isFalse(unrestricted)).toBe(true)
  })
})

describe('M1 — shared concrete transition replay observer classifies Invalid provenance', () => {
  it('classifies carried-owner rejection separately from requested external schema violation', async () => {
    const ChildStrict = Schema.Struct({ n: NonNegInt })
    const OuterLoose = Schema.Struct({ child: Schema.Struct({ n: Schema.Int }) })

    const childWrite = Transition.make({
      state: ChildStrict,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, -1)],
      // Pure Int + false ensures forces Z3 to find a candidate state and invoke Prove.transition's replay callback.
      ensures: ({ next }) => Eq.is(next.n, 1),
    })
    const lifted = Transition.lift(Path.from(OuterLoose).child, childWrite)

    // Concrete execution fails with Invalid from the carried ChildStrict owner, while
    // the candidate `{ child: { n: -1 } }` IS valid under OuterLoose.
    const stepped = Transition.step(lifted, { child: { n: 0 } }, {})
    expect(Result.isFailure(stepped)).toBe(true)
    if (Result.isFailure(stepped)) expect(stepped.failure.why._tag).toBe('Invalid')

    const observed: ObservedStep = observeTransitionStep(OuterLoose, lifted, {
      state: { child: { n: 0 } },
      input: {},
      supplied: {},
    })
    expect(observed.kind).toBe('carried-owner')
    if (observed.kind === 'carried-owner') {
      expect(observed.candidate).toEqual({ child: { n: -1 } })
    }

    // Neither Abstract nor Prove may report a false counterexample against OuterLoose!
    const absVerdict = Abstract.checkTransition(OuterLoose, lifted)
    expect(Verdict.isFalse(absVerdict)).toBe(false)

    const proveVerdict = await Effect.runPromise(
      Prove.transition(OuterLoose, lifted, { timeoutMs: 5_000 }),
    )
    expect(Verdict.isFalse(proveVerdict)).toBe(false)
  })

  it('classifies nested evaluation refusal propagating Invalid as eval-refusal, not a schema violation', async () => {
    const State = Schema.Struct({ n: NonNegInt })
    const innerInvalid = new Refused({
      why: Why.Invalid({ origin: { _tag: 'Selection', place: [] }, at: [] }),
    })
    const refusesWithInvalid = Expr.opaque<
      Transition.TransitionEnv<{ readonly n: number }, {}>,
      number
    >(
      { name: 'nestedInvalidStep' },
      () =>
        Object.assign(
          new Node.Refusal({
            reason: 'unsupported',
            at: 'nestedInvalidStep',
            detail: 'nested step refused',
          }),
          { cause: innerInvalid },
        ) as unknown as number,
    )

    const tr = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, refusesWithInvalid)],
    })

    const observed = observeTransitionStep(State, tr, {
      state: { n: 0 },
      input: {},
      supplied: {},
    })
    expect(observed.kind).toBe('eval-refusal')

    expect(Verdict.isFalse(Abstract.checkTransition(State, tr))).toBe(false)
    const proved = await Effect.runPromise(Prove.transition(State, tr, { timeoutMs: 5_000 }))
    expect(Verdict.isFalse(proved)).toBe(false)
  })

  it('classifies external written-schema rejection and write-hold rejection accurately', async () => {
    const State = Schema.Struct({ n: NonNegInt })
    const In = Schema.Struct({ v: Schema.NullOr(Schema.Int) })

    const writesNeg = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, -1)],
    })
    const obsWritten = observeTransitionStep(State, writesNeg, {
      state: { n: 0 },
      input: {},
      supplied: {},
    })
    expect(obsWritten.kind).toBe('written-schema')
    if (obsWritten.kind === 'written-schema') {
      expect(obsWritten.candidate).toEqual({ n: -1 })
    }

    const writesNull = Transition.make({
      state: State,
      input: In,
      apply: ({ state, input }) => [Transition.set(state.n, input.v as unknown as number)],
    })
    const obsHold = observeTransitionStep(State, writesNull, {
      state: { n: 5 },
      input: { v: null },
      supplied: {},
    })
    expect(obsHold.kind).toBe('write-hold')

    expect(Verdict.isFalse(await Effect.runPromise(Prove.transition(State, writesNeg)))).toBe(true)
    expect(Verdict.isFalse(await Effect.runPromise(Prove.transition(State, writesNull)))).toBe(true)
  })
})

describe('M2 — witness reports carry discriminated provenance, supplied values, and never fake after = before', () => {
  it('reports an ensures failure as Ensures (never a state-Schema check)', async () => {
    const State = Schema.Struct({ n: Schema.Int })
    const BadEnsures = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, 1)],
      ensures: ({ next }) => Eq.is(next.n, 0),
    })
    const M = Machine.make({ state: State, transitions: { BadEnsures } })

    const report = await Effect.runPromise(Prove.machine(M, { timeoutMs: 5_000 }))
    expect(report.ok).toBe(false)
    const entry = report.entries[0]!
    expect(entry.status).toBe('refuted')
    expect(Option.isSome(entry.witness)).toBe(true)
    if (Option.isSome(entry.witness)) {
      const w = entry.witness.value
      expect(w.cause).toBe('Ensures')
      expect(w.after).toEqual({ n: 1 })
      expect(w.afterUnavailable).toBeUndefined()
      expect(w.violated[0]).toMatch(/^ensures:/)
      expect(w.violated[0]).toContain('next.n')
      expect(w.violated.join(' ')).not.toContain('a check of the state Schema that is no rule')
    }
  })

  it('includes supplied value in WitnessReport and reproducer when transition declares supplied', async () => {
    const State = Schema.Struct({ n: Schema.Int })
    const WithSupplied = Transition.make({
      state: State,
      input: NoInput,
      supplied: { amount: Schema.Int },
      apply: ({ state, supplied }) => [Transition.set(state.n, supplied.amount)],
      ensures: ({ next }) => Ord.gte(next.n, 0),
    })
    const M = Machine.make({ state: State, transitions: { WithSupplied } })

    const report = await Effect.runPromise(Prove.machine(M, { timeoutMs: 5_000 }))
    expect(report.ok).toBe(false)
    const entry = report.entries[0]!
    expect(entry.status).toBe('refuted')
    expect(Option.isSome(entry.witness)).toBe(true)
    if (Option.isSome(entry.witness)) {
      const w = entry.witness.value
      expect(w.cause).toBe('Ensures')
      expect(w.supplied).toBeDefined()
      expect(typeof (w.supplied as { readonly amount: number }).amount).toBe('number')
      expect((w.supplied as { readonly amount: number }).amount).toBeLessThan(0)
      expect(w.reproducer).toBe(
        `Transition.run(WithSupplied, ${JSON.stringify(w.before)}, ${JSON.stringify(w.input)}, ${JSON.stringify(w.supplied)})`,
      )
      // Replaying with the witness's supplied value reproduces `after`.
      const replayed = Transition.run(
        WithSupplied,
        w.before as { readonly n: number },
        w.input as {},
        w.supplied as { readonly amount: number },
      )
      expect(Result.isSuccess(replayed)).toBe(true)
      if (Result.isSuccess(replayed)) {
        expect(replayed.success).toEqual(w.after)
      }
    }
  })

  it('does not fall back to before when WriteHold prevents candidate reconstruction', async () => {
    const State = Schema.Struct({ n: Schema.Int })
    const In = Schema.Struct({ v: Schema.NullOr(Schema.Int) })
    const NullWrite = Transition.make({
      state: State,
      input: In,
      apply: ({ state, input }) => [Transition.set(state.n, input.v as unknown as number)],
    })

    // Direct check on candidateOf: must return Option.none(), never { n: 5 }.
    expect(Option.isNone(candidateOf(NullWrite, { n: 5 }, { v: null }, {}))).toBe(true)

    const M = Machine.make({ state: State, transitions: { NullWrite } })
    const report = await Effect.runPromise(Prove.machine(M, { timeoutMs: 5_000 }))
    expect(report.ok).toBe(false)
    const entry = report.entries[0]!
    expect(entry.status).toBe('refuted')
    expect(Option.isSome(entry.witness)).toBe(true)
    if (Option.isSome(entry.witness)) {
      const w = entry.witness.value
      expect(w.cause).toBe('WriteHold')
      expect(w.afterUnavailable).toBe(true)
      expect(w.after).toBeUndefined()
      expect(w.after).not.toEqual(w.before)
      expect(w.violated[0]).toContain('write hold on "n" refused null')
    }
  })
})

describe('M3 — mutant writeSafetyGoals uses prefix-substituted parent reachability', () => {
  const ParentState = Schema.Struct({
    p: Schema.NullOr(Schema.Struct({ n: Schema.Int })),
  })

  it('refuses later child write when an earlier write clears the nullable parent to null', async () => {
    const shape = shapeOf([[['state'], ParentState]])
    const writes = [
      { target: ['p'], value: Node.Lit({ value: null }) },
      { target: ['p', 'n'], value: Node.Lit({ value: 1 }) },
    ]
    const goals = writeSafetyGoals(
      ParentState as Schema.Codec<unknown, unknown, unknown, unknown>,
      [],
      writes,
      shape,
    )

    // Even when the original state has a non-null `p`, write 1 cleared `p` to null,
    // so write 2's parent predicate MUST be unsatisfiable (`Lit(false)`), never proved True!
    const statePaths = Transition.pathsOf(ParentState, NoInput, {}).state
    const originallyPresent = Node.Call({
      op: Bool.notOp,
      args: [Node.Call({ op: isNullOp, args: [Path.nodeOf(statePaths.p)] })],
    })
    const res = await Effect.runPromise(
      refute(
        [[['state'], ParentState]],
        [originallyPresent],
        goals,
        { timeoutMs: 5_000 },
        () => true,
      ),
    )
    expect(Verdict.isTrue(res.verdict)).toBe(false)
    expect(Verdict.isFalse(res.verdict)).toBe(true)
  })

  it('allows later child write when an earlier write creates the nullable parent as a record', async () => {
    const shape = shapeOf([[['state'], ParentState]])
    const makeParent = Node.Call({
      op: makeOp,
      args: [Node.Lit({ value: ['n'] }), Node.Lit({ value: 0 })],
    })
    const writes = [
      { target: ['p'], value: makeParent },
      { target: ['p', 'n'], value: Node.Lit({ value: 1 }) },
    ]
    const goals = writeSafetyGoals(
      ParentState as Schema.Codec<unknown, unknown, unknown, unknown>,
      [],
      writes,
      shape,
    )

    // Even when the original state has `p === null`, write 1 created `p`,
    // so write 2's parent is present and all safety goals MUST prove True!
    const statePaths = Transition.pathsOf(ParentState, NoInput, {}).state
    const originallyNull = Node.Call({ op: isNullOp, args: [Path.nodeOf(statePaths.p)] })
    const res = await Effect.runPromise(
      refute([[['state'], ParentState]], [originallyNull], goals, { timeoutMs: 5_000 }, () => true),
    )
    expect(Verdict.isTrue(res.verdict)).toBe(true)
  })
})
