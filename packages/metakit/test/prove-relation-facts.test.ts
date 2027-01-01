import { Effect, Layer, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Num,
  Opt,
  Ord,
  Path,
  Transition,
  Verdict,
} from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import type { Question } from '../src/change.js'
import { expectUnknown } from './support/unknownVerdict.js'

const Order = Schema.Struct({ id: Schema.String, note: Schema.String })
const Company = Schema.Struct({ id: Schema.String })
const Profile = Schema.Struct({
  id: Schema.String,
  orderId: Schema.String,
  score: Schema.Int,
  divisor: Schema.Int,
  name: Schema.String,
})
const AltProfile = Schema.Struct({
  id: Schema.String,
  orderId: Schema.String,
  active: Schema.Boolean,
})

const $ = Path.from(Order)
const $company = Path.from(Company)

const Profiles = Relation.define({
  name: 'Profile.order',
  from: Profile,
  by: p => p.orderId,
  to: Order,
  key: o => o.id,
})

const SameNameOtherProfiles = Relation.define({
  name: 'Profile.order',
  from: AltProfile,
  by: p => p.orderId,
  to: Order,
  key: o => o.id,
})

const options = (facts?: ReadonlyArray<Prove.ProveFact<typeof Order.Type>>) => ({
  timeoutMs: 10_000,
  ...(facts === undefined ? {} : { facts }),
})

const Owners = Schema.Struct({
  x: Schema.Option(Schema.Int),
  a: Order,
  b: Order,
})
const owners = {
  x: Option.none(),
  a: { id: 'a', note: '' },
  b: Relation.withRows({ id: 'b', note: '' }, Profiles, []),
}
// An exact read gives the Option as it is held, which is there. The same segments without forms open it to nothing.
const stored = <E, A>(path: Path.Path<E, A>) =>
  Expr.fromNode<E, A>(
    Node.Path({
      segments: Path.segmentsOf(path),
      ast: Option.none(),
      forms: {
        positions: [...Node.formsAlong(Path.nodeOf(path)).slice(0, -1), 'exact'],
        terminal: 'declared',
      },
    }),
  )

describe('Prove.whole and Prove.assume explicit slot facts', () => {
  it('never transfers a whole-slot proof to a different owner when lifting the fact', async () => {
    const typed = Path.from(Owners)
    const free = Path.of<typeof Owners.Type>()
    const owner = (x: Expr.Expr<typeof Owners.Type, number | null>) =>
      Expr.when(Opt.isNone(x), { then: typed.a, else: typed.b })
    const held = owner(stored(free.x))
    const other = owner(free.x)
    const goal = Ord.gte(Relation.count(other, Profiles), 0)
    const question: Question = {
      state: Owners,
      input: Option.none(),
      supplied: Option.none(),
      given: Path.nodeOf(Expr.lit(true)),
      before: Node.inSlice(Path.nodeOf(goal), ['state']),
      after: Path.nodeOf(Expr.lit(true)),
    }
    expect(Schema.is(Owners)(owners)).toBe(true)
    expect(Expr.evaluate(held, owners).id).toBe('b')
    expect(Expr.evaluate(other, owners).id).toBe('a')
    expect(Expr.evaluate(Relation.count(held, Profiles), owners)).toBe(0)
    expect(Expr.evaluate(Expr.fromNode(question.before), { state: owners })).toBeNull()
    const verdict = await Effect.runPromise(
      Prove.changeDecider({ facts: [Prove.whole(held, Profiles)] })(question),
    )
    expectUnknown(verdict, 'opaque term', { kind: 'opaque', detail: 'relCount:' })
  })

  it('keeps explicit storage when moving a guard under an untyped parent', () => {
    const { state } = Path.of<{ readonly state: typeof Owners.Type }>()
    const child = Transition.make({
      state: Owners,
      input: Schema.Struct({}),
      when: () => Opt.isNone(stored(state.x)),
      apply: () => [],
    })
    const parent = Transition.lift(Path.of<{ readonly child: typeof Owners.Type }>().child, child)
    const env = { state: owners, input: {}, supplied: {} }
    expect(Expr.evaluate(child.when, env)).toBe(false)
    expect(Expr.evaluate(parent.when, { ...env, state: { child: owners } })).toBe(false)
  })

  it('refuses to lift a write to a bound row through an empty suffix', () => {
    const step = Transition.make({
      state: Order,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.note, 'changed')],
    })
    const rows = Path.from(Schema.Array(Order))
    expect(() =>
      Arr.any(rows, row => {
        Transition.lift(Path.compose(row, Path.from(Order)), step)
        return Eq.is(row.id, 'a')
      }),
    ).toThrow(/Transition.lift: a fold's element/)
  })

  it('proves count >= 0 with Prove.whole and leaves it Unknown without it', async () => {
    const goal = Ord.gte(Relation.count($, Profiles), 0)

    const withoutFact = await Effect.runPromise(Prove.invariant(Order, goal, options()))
    expectUnknown(withoutFact, 'opaque term', { kind: 'opaque', detail: 'relCount:' })

    const withWhole = await Effect.runPromise(
      Prove.invariant(Order, goal, options([Prove.whole($, Profiles)])),
    )
    expect(Verdict.isTrue(withWhole)).toBe(true)
    if (Verdict.isTrue(withWhole)) {
      expect(Option.isSome(withWhole.evidence)).toBe(true)
      if (Option.isSome(withWhole.evidence)) {
        expect(withWhole.evidence.value.assumptions).toEqual([
          { kind: 'whole-slot', detail: 'whole($, Profile.order)' },
        ])
      }
    }
  })

  it('proves count <= 1 under Prove.assume and leaves it Unknown without it', async () => {
    const bound = Ord.lte(Relation.count($, Profiles), 1)
    const looser = Ord.lte(Relation.count($, Profiles), 2)

    const withoutBound = await Effect.runPromise(
      Prove.invariant(Order, bound, options([Prove.whole($, Profiles)])),
    )
    expectUnknown(withoutBound, 'opaque term', { kind: 'opaque', detail: 'relCount:' })

    const withDeclared = await Effect.runPromise(
      Prove.invariant(
        Order,
        bound,
        options([Prove.whole($, Profiles), Prove.assume(bound, 'declared')]),
      ),
    )
    expect(Verdict.isTrue(withDeclared)).toBe(true)
    if (Verdict.isTrue(withDeclared) && Option.isSome(withDeclared.evidence)) {
      expect(withDeclared.evidence.value.assumptions).toEqual([
        { kind: 'whole-slot', detail: 'whole($, Profile.order)' },
        { kind: 'declared', detail: Expr.show(bound) },
      ])
    }

    const withTrustedReason = await Effect.runPromise(
      Prove.invariant(
        Order,
        looser,
        options([Prove.assume(bound, 'trusted', 'unique index on orderId')]),
      ),
    )
    expect(Verdict.isTrue(withTrustedReason)).toBe(true)
    if (Verdict.isTrue(withTrustedReason) && Option.isSome(withTrustedReason.evidence)) {
      expect(withTrustedReason.evidence.value.assumptions).toEqual([
        { kind: 'trusted', detail: `unique index on orderId: ${Expr.show(bound)}` },
      ])
    }
  })

  it('clears slot refusal under Prove.whole without clearing refusable where bodies', async () => {
    const safeWhere = Ord.gte(
      Relation.count($, Profiles, p => Ord.gt(p.score, 0)),
      0,
    )
    const divByZeroWhere = Ord.gte(
      Relation.count($, Profiles, p =>
        Ord.gt(Num.div(p.score, p.divisor, { rounding: 'floor' }), 0),
      ),
      0,
    )
    const nulTextWhere = Ord.gte(
      Relation.count($, Profiles, p => Eq.equals(p.name, 'a')),
      0,
    )

    const safeVerdict = await Effect.runPromise(
      Prove.invariant(Order, safeWhere, options([Prove.whole($, Profiles)])),
    )
    expect(Verdict.isTrue(safeVerdict)).toBe(true)

    const divVerdict = await Effect.runPromise(
      Prove.invariant(Order, divByZeroWhere, options([Prove.whole($, Profiles)])),
    )
    expectUnknown(divVerdict, 'opaque term', { kind: 'opaque', detail: 'relMatch:' })

    const nulVerdict = await Effect.runPromise(
      Prove.invariant(Order, nulTextWhere, options([Prove.whole($, Profiles)])),
    )
    expectUnknown(nulVerdict, 'opaque term', { kind: 'opaque', detail: 'relMatch:' })

    const anySafe = Relation.any($, Profiles, p => Ord.gt(p.score, 0))
    const anyTautology = Bool.or(anySafe, Bool.not(anySafe))
    const anyWithoutWhole = await Effect.runPromise(Prove.invariant(Order, anyTautology, options()))
    expectUnknown(anyWithoutWhole, 'opaque term', { kind: 'opaque', detail: 'relMatch:' })
    const anyWithWhole = await Effect.runPromise(
      Prove.invariant(Order, anyTautology, options([Prove.whole($, Profiles)])),
    )
    expect(Verdict.isTrue(anyWithWhole)).toBe(true)
  })

  it('does not let Prove.whole for one relation clear another relation with the same name', async () => {
    const goal = Ord.gte(Relation.count($, SameNameOtherProfiles), 0)

    const wrongRel = await Effect.runPromise(
      Prove.invariant(Order, goal, options([Prove.whole($, Profiles)])),
    )
    expectUnknown(wrongRel, 'opaque term', { kind: 'opaque', detail: 'relCount:' })

    const rightRel = await Effect.runPromise(
      Prove.invariant(Order, goal, options([Prove.whole($, SameNameOtherProfiles)])),
    )
    expect(Verdict.isTrue(rightRel)).toBe(true)
  })

  it('omits ProofEvidence.assumptions when no facts are supplied', async () => {
    const goal = Ord.gte(Num.add(1, 2), 0)
    const verdict = await Effect.runPromise(Prove.invariant(Order, goal, options()))
    expect(Verdict.isTrue(verdict)).toBe(true)
    if (Verdict.isTrue(verdict) && Option.isSome(verdict.evidence)) {
      expect(verdict.evidence.value.assumptions).toBeUndefined()
    }
  })

  it('rejects evidence other than declared or trusted in types and at runtime', () => {
    const bound = Ord.lte(Relation.count($, Profiles), 1)
    expect(() =>
      // @ts-expect-error caller-supplied assumption cannot claim 'proved'
      Prove.assume(bound, 'proved'),
    ).toThrow(/declared.*trusted/)
    expect(() =>
      // @ts-expect-error caller-supplied assumption requires 'declared' | 'trusted'
      Prove.assume(bound, 'other'),
    ).toThrow(/declared.*trusted/)
    // @ts-expect-error wrong target row type for Profiles
    const _badWhole = () => Prove.whole($company, Profiles)
    expect(typeof _badWhole).toBe('function')
  })

  it('keys and persists assumptions in EvidenceStore so facts never poison unassumed calls', async () => {
    const $state = Path.from(Schema.Struct({ state: Order }))
    const countExpr = Relation.count($state.state, Profiles)
    const question: Question = {
      state: Order,
      input: Option.none(),
      supplied: Option.none(),
      given: Path.nodeOf(Expr.lit(true)),
      before: Path.nodeOf(Ord.gte(countExpr, 0)),
      after: Path.nodeOf(Expr.lit(true)),
    }

    const withWholeFact = [Prove.whole($, Profiles)] as const
    const withDifferentFact = [
      Prove.whole($, Profiles),
      Prove.assume(Ord.lte(Relation.count($, Profiles), 1), 'declared', 'singleton'),
    ] as const

    const runInStore = await Effect.runPromise(
      Effect.gen(function* () {
        const first = yield* Prove.changeDecider({ facts: withWholeFact })(question)
        const freeOwner = yield* Prove.changeDecider({
          facts: [Prove.whole(Path.of<typeof Order.Type>(), Profiles)],
        })(question)
        const withoutFacts = yield* Prove.changeDecider()(question)
        const withDifferent = yield* Prove.changeDecider({ facts: withDifferentFact })(question)
        return { first, freeOwner, withoutFacts, withDifferent }
      }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
    )

    expect(Verdict.isTrue(runInStore.first)).toBe(true)
    expectUnknown(runInStore.freeOwner, 'opaque term', { kind: 'opaque', detail: 'relCount:' })
    expectUnknown(runInStore.withoutFacts, 'opaque term', { kind: 'opaque', detail: 'relCount:' })
    expect(Verdict.isTrue(runInStore.withDifferent)).toBe(true)

    // Verify cache hit on identical facts restores assumptions without re-invoking the solver.
    let solverCalls = 0
    const countingSolver = Layer.succeed(Prove.Solver, {
      name: 'counting-fixture',
      encoding: 'test-v1',
      version: Effect.succeed('1'),
      solve: () =>
        Effect.sync(() => {
          solverCalls += 1
          return Prove.SolverAnswer.Unsat()
        }),
    })

    const cached = await Effect.runPromise(
      Effect.gen(function* () {
        const cold = yield* Prove.changeDecider({ facts: withWholeFact })(question)
        const warm = yield* Prove.changeDecider({ facts: withWholeFact })(question)
        const unassumed = yield* Prove.changeDecider()(question)
        return { cold, warm, unassumed }
      }).pipe(Effect.provide(Layer.merge(countingSolver, Artifact.EvidenceStore.layerMemory))),
    )

    // Cold: the proof, then the ask whether its facts admit anything; warm: none; unassumed: one.
    expect(solverCalls).toBe(3)
    expect(Verdict.isTrue(cached.cold)).toBe(true)
    expect(Verdict.isTrue(cached.warm)).toBe(true)
    if (Verdict.isTrue(cached.warm) && Option.isSome(cached.warm.evidence)) {
      expect(cached.warm.evidence.value.assumptions).toEqual([
        { kind: 'whole-slot', detail: 'whole(state, Profile.order)' },
      ])
    }
  })
})
