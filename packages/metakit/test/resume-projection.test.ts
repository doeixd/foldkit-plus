/**
 * A resumed page holds a projection of the state, which is no value of the
 * state Schema. It steps bound to the projection's own Schema (`plan.schema`,
 * `holding`), so the `Written` stage checks what it holds: a valid projection
 * is taken, an invalid one refused, and a check that reads across the parts
 * of a node keeps that node whole in the plan.
 */
import { Effect, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Policy from '@doeixd/metakit/policy'
import { holding, resume } from '../src/graph/resume.js'

const Positive = Schema.Int.check(Schema.isGreaterThan(0))
const Ordered = Schema.Struct({ lo: Schema.Number, hi: Schema.Number }).check(
  Schema.makeFilter(({ lo, hi }) => lo <= hi),
)
const State = Schema.Struct({
  price: Positive,
  secret: Schema.String,
  box: Ordered,
})
const start: typeof State.Type = { price: 3, secret: 'hidden', box: { lo: 1, hi: 5 } }

const machine = Machine.make({
  state: State,
  transitions: {
    Reprice: Transition.make({
      state: State,
      input: Schema.Struct({ price: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.price, input.price)],
    }),
    Lower: Transition.make({
      state: State,
      input: Schema.Struct({ lo: Schema.Number }),
      apply: ({ state, input }) => [Transition.set(state.box.lo, input.lo)],
    }),
  },
})
const { Reprice, Lower } = machine.transitions
const policy = Policy.make({
  row: State,
  principal: Schema.Struct({}),
  rules: () => ({ public: Expr.lit(true) }),
})
const fields = Path.from(State)
const options = (
  messages: ReadonlyArray<typeof Reprice | typeof Lower>,
  paths: ReadonlyArray<Path.Path<typeof State.Type, unknown>>,
) => ({
  policy,
  principal: {},
  bindings: {},
  messages,
  grants: paths.map(path => ({ path, rule: policy.rules.public })),
})

const step = (arm: unknown, state: unknown, input: unknown) => {
  if (!Transition.isTransition(arm)) throw new Error('expected a transition')
  return Machine.stepObserved(arm, state, input)
}

const whyOf = (stepped: ReturnType<typeof step>) =>
  Result.isFailure(stepped) ? stepped.failure.why : 'taken'

it('takes a valid projection and refuses an invalid one, by the projection Schema', () => {
  const plan = Result.getOrThrow(resume(machine, start, options([Reprice], [fields.price])))
  expect(plan.state).toEqual({ price: 3 })
  expect(Schema.is(plan.schema)(plan.state)).toBe(true)
  const page = holding(Reprice, plan)
  const taken = step(page, plan.state, { price: 5 })
  expect(Result.isSuccess(taken) && taken.success.state).toEqual({ price: 5 })
  expect(whyOf(step(page, plan.state, { price: -1 }))).toMatchObject({
    _tag: 'Invalid',
    at: [Path.Segment.Field({ name: 'price' })],
  })
  // The state Schema refuses the projection itself, as a start (row 291): the page holds no
  // secret and no box.
  expect(whyOf(step(Reprice, plan.state, { price: 5 }))).toMatchObject({ _tag: 'State' })
})

it('keeps whole a node whose check reads across its parts', () => {
  const plan = Result.getOrThrow(resume(machine, start, options([Lower], [fields.box])))
  expect(plan.paths).toEqual([['box']])
  expect(plan.state).toEqual({ box: { lo: 1, hi: 5 } })
  const page = holding(Lower, plan)
  expect(Result.isSuccess(step(page, plan.state, { lo: 4 }))).toBe(true)
  expect(whyOf(step(page, plan.state, { lo: 9 }))).toMatchObject({
    _tag: 'Invalid',
    at: [Path.Segment.Field({ name: 'box' })],
  })
})

it('keeps the tag of a tagged union a write passes through, and cuts its members', () => {
  const Phase = Schema.Union([
    Schema.TaggedStruct('Low', { n: Positive, note: Schema.String }),
    Schema.TaggedStruct('High', { n: Positive, note: Schema.String }),
  ])
  const Tagged = Schema.Struct({ phase: Phase })
  const Bump = Transition.make({
    state: Tagged,
    input: Schema.Struct({ n: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.phase.n, input.n)],
  })
  const tagged = Machine.make({ state: Tagged, transitions: { Bump } })
  const rules = Policy.make({
    row: Tagged,
    principal: Schema.Struct({}),
    rules: () => ({ public: Expr.lit(true) }),
  })
  const at = Path.from(Tagged)
  const plan = Result.getOrThrow(
    resume(
      tagged,
      { phase: { _tag: 'Low', n: 1, note: 'private' } },
      {
        policy: rules,
        principal: {},
        bindings: {},
        messages: [tagged.transitions.Bump],
        grants: [at.phase._tag, at.phase.n].map(path => ({ path, rule: rules.rules.public })),
      },
    ),
  )
  expect(plan.paths).toEqual(
    expect.arrayContaining([
      ['phase', '_tag'],
      ['phase', 'n'],
    ]),
  )
  expect(plan.state).toEqual({ phase: { _tag: 'Low', n: 1 } })
  const page = holding(tagged.transitions.Bump, plan)
  expect(Result.isSuccess(step(page, plan.state, { n: 4 }))).toBe(true)
  expect(whyOf(step(page, plan.state, { n: 0 }))).toMatchObject({ _tag: 'Invalid' })
})

it('refuses to resume where the node a check reads across is not granted whole', () => {
  const denied = resume(machine, start, options([Lower], [fields.box.lo]))
  expect(Result.isFailure(denied) && denied.failure.path).toEqual(['box'])
})

it('a loaded transition, whose recorded check has no Schema to cut, resumes where its state is granted whole', async () => {
  const Priced = Schema.Struct({ price: Schema.Int, secret: Schema.String })
  const Set = Transition.make({
    state: Priced,
    input: Schema.Struct({ price: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.price, input.price)],
  })
  const written = await Effect.runPromise(
    Artifact.encodeLoadable(Set, { profile: Language.safeIntK3 }),
  )
  const loaded = Result.getOrThrow(Interpreter.load(structuredClone(written), []))
  const priced = Machine.make({ state: Priced, transitions: { Loaded: loaded } })
  const rules = Policy.make({
    row: Priced,
    principal: Schema.Struct({}),
    rules: () => ({ public: Expr.lit(true) }),
  })
  const at = Path.from(Priced)
  const planned = (grants: ReadonlyArray<Path.Path<typeof Priced.Type, unknown>>) =>
    resume(
      priced,
      { price: 3, secret: 'hidden' },
      {
        policy: rules,
        principal: {},
        bindings: {},
        messages: [priced.transitions.Loaded],
        grants: grants.map(path => ({ path, rule: rules.rules.public })),
      },
    )
  const denied = planned([at.price])
  expect(Result.isFailure(denied) && denied.failure.path).toEqual([])
  const plan = Result.getOrThrow(planned([at]))
  expect(plan.state).toEqual({ price: 3, secret: 'hidden' })
  const taken = step(holding(priced.transitions.Loaded, plan), plan.state, { price: 5 })
  expect(Result.isSuccess(taken) && taken.success.state).toEqual({ price: 5, secret: 'hidden' })
})

it('refuses to bind a transition a caller copied', () => {
  const plan = Result.getOrThrow(resume(machine, start, options([Reprice], [fields.price])))
  expect(() => holding({ ...Reprice, keeps: { ...Reprice.keeps } }, plan)).toThrow(/MetaKit/)
})
