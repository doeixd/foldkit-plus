import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Transition, Verdict } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as Interpreter from '../src/interpreter.js'
import * as Machine from '../src/machine.js'

const Idle = Schema.Struct({ kind: Schema.Literal('idle') })
const Active = Schema.Struct({ kind: Schema.Literal('active'), count: Schema.Int })
const Status = Schema.Union([Idle, Active])

const State = Schema.Struct({
  base: Schema.Int,
  status: Status,
})

describe('custom discriminant unions (kind)', () => {
  it('supports Expr.matchTagsExhaustive across eval, prepare, judge, reads, and Artifact', async () => {
    const score = Fn.make({ state: State }, ({ state }) =>
      Expr.matchTagsExhaustive(state.status, {
        idle: () => 0,
        active: ({ count }) => Num.add(state.base, count),
      }),
    )

    const samples = [
      { state: { base: 10, status: { kind: 'idle' as const } }, expected: 0 },
      { state: { base: 10, status: { kind: 'active' as const, count: 5 } }, expected: 15 },
    ]

    const plan = await Effect.runPromise(Interpreter.prepare(score.body))
    expect(plan.strategy).toBe('compiled')
    expect(plan.portable).toBe(true)

    for (const sample of samples) {
      expect(Fn.run(score, { state: sample.state })).toBe(sample.expected)
      expect(plan.evaluateSync({ state: sample.state })).toBe(sample.expected)
    }

    const isPositive = Expr.in({ state: State }, ({ state }) => Ord.gt(score.bare({ state }), 0))
    expect(
      Verdict.isTrue(
        Expr.judge(isPositive, { state: { base: 10, status: { kind: 'active', count: 5 } } }),
      ),
    ).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(isPositive, { state: { base: 10 } }))).toBe(true)

    const reads = Expr.reads(score.body)
    expect(Option.isSome(reads)).toBe(true)
    if (Option.isSome(reads)) {
      const flat = reads.value.map(path => path.join('.'))
      expect(flat).toContain('state.status.kind')
      expect(flat).toContain('state.status.count')
      expect(flat).not.toContain('state.status._tag')
    }

    const encoded = await Effect.runPromise(Artifact.encodeExpr(score.body))
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(JSON.parse(JSON.stringify(encoded)), {
        env: { state: State },
        result: Schema.Int,
      }),
    )
    for (const sample of samples) {
      expect(Expr.evaluate(decoded, { state: sample.state })).toBe(sample.expected)
    }
  })

  it('supports partial Expr.matchTags with fallback including nullable unions', () => {
    const MaybeStatus = Schema.NullOr(Status)
    const activeCount = Expr.in({ status: MaybeStatus }, ({ status }) =>
      Expr.matchTags(
        status,
        {
          active: ({ count }) => count,
        },
        -1,
      ),
    )

    expect(Expr.evaluate(activeCount, { status: { kind: 'active', count: 7 } })).toBe(7)
    expect(Expr.evaluate(activeCount, { status: { kind: 'idle' } })).toBe(-1)
    expect(Expr.evaluate(activeCount, { status: null })).toBe(-1)
  })

  it('rejects missing or unknown tags at build time', () => {
    expect(() =>
      Expr.in({ status: Status }, ({ status }) =>
        Expr.matchTagsExhaustive(status, {
          idle: () => 0,
        } as never),
      ),
    ).toThrow(/no case for "active"/)

    expect(() =>
      Expr.in({ status: Status }, ({ status }) =>
        Expr.matchTags(
          status,
          {
            paused: () => 0,
          } as never,
          0,
        ),
      ),
    ).toThrow(/"paused" is not a tag/)
  })

  it('prefers _tag when both _tag and kind are valid discriminants', () => {
    const Dual = Schema.Union([
      Schema.Struct({ _tag: Schema.Literal('First'), kind: Schema.Literal('a'), x: Schema.Int }),
      Schema.Struct({ _tag: Schema.Literal('Second'), kind: Schema.Literal('b'), y: Schema.Int }),
    ])
    const pick = Expr.in({ item: Dual }, ({ item }) =>
      Expr.matchTagsExhaustive(item, {
        First: ({ x }) => x,
        Second: ({ y }) => y,
      }),
    )
    expect(Expr.evaluate(pick, { item: { _tag: 'First', kind: 'a', x: 3 } })).toBe(3)
    expect(Expr.evaluate(pick, { item: { _tag: 'Second', kind: 'b', y: 9 } })).toBe(9)
    const reads = Option.getOrThrow(Expr.reads(pick)).map(path => path.join('.'))
    expect(reads).toContain('item._tag')
  })

  it('supports Transition.replace on custom-discriminated unions without passing the discriminant', () => {
    const activate = Transition.make({
      state: State,
      input: Schema.Struct({ delta: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.replace(state.status, Active, { count: Num.add(state.base, input.delta) }),
      ],
    })
    const reset = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.replace(state.status, Idle, {})],
    })

    const activated = Result.getOrThrow(
      Transition.run(activate, { base: 10, status: { kind: 'idle' } }, { delta: 4 }),
    )
    expect(activated).toEqual({ base: 10, status: { kind: 'active', count: 14 } })

    const cleared = Result.getOrThrow(Transition.run(reset, activated, {}))
    expect(cleared).toEqual({ base: 10, status: { kind: 'idle' } })
    expect(Object.hasOwn(cleared.status, 'count')).toBe(false)
  })

  it('supports Machine.phases on a kind-discriminated union (from, to, choose, within, diagram, reachability)', () => {
    const { phase, from, within } = Machine.phases(State, state => state.status)
    expect(Object.keys(phase)).toEqual(['idle', 'active'])

    const Start = from(phase.idle).to(phase.active, ({ state }) => ({
      with: { count: state.base },
    }))
    const Bump = from(phase.active).choose(({ variant }) => [
      { when: Ord.gte(variant.count, 10), to: phase.idle },
      { otherwise: true, to: phase.active, with: { count: Num.add(variant.count, 1) } },
    ])
    const Stop = from(phase.active).to(phase.idle)

    expect(Start.phaseEdges.path).toEqual(['status', 'kind'])

    const machine = Machine.make({
      state: State,
      start: { base: 9, status: { kind: 'idle' } },
      transitions: { Start, Bump, Stop },
    })

    const started = Result.getOrThrow(
      Machine.dispatch(
        machine,
        { base: 9, status: { kind: 'idle' } },
        { _tag: 'Start', input: {} },
      ),
    ).state
    expect(started).toEqual({ base: 9, status: { kind: 'active', count: 9 } })

    const bumped = Result.getOrThrow(
      Machine.dispatch(machine, started, { _tag: 'Bump', input: {} }),
    ).state
    expect(bumped).toEqual({ base: 9, status: { kind: 'active', count: 10 } })

    const finished = Result.getOrThrow(
      Machine.dispatch(machine, bumped, { _tag: 'Bump', input: {} }),
    ).state
    expect(finished).toEqual({ base: 9, status: { kind: 'idle' } })

    const Bounded = State.pipe(
      Expr.refine($ => within(phase.active, active => Ord.lte(active.count, 10)), {
        message: 'active count is at most 10',
      }),
    )
    expect(Schema.is(Bounded)({ base: 9, status: { kind: 'idle' } })).toBe(true)
    expect(Schema.is(Bounded)({ base: 9, status: { kind: 'active', count: 10 } })).toBe(true)
    expect(Schema.is(Bounded)({ base: 9, status: { kind: 'active', count: 11 } })).toBe(false)

    expect(Machine.reachability(machine)).toEqual({
      start: [phase.idle],
      unreachable: [],
      deadEnds: [],
      children: [],
    })
    expect(Machine.diagram(machine)).toContain('idle --> active: Start')
    expect(Machine.phaseTable(machine).format()).toBe(
      [
        '| phase | Start | Bump | Stop |',
        '| --- | --- | --- | --- |',
        '| idle | active | refused | refused |',
        '| active | refused | idle or active | idle |',
      ].join('\n'),
    )
  })

  it('supports Schema.Option and Schema.optionalKey in Expr.matchTags and rejects them in matchTagsExhaustive and Machine.phases', () => {
    const OptState = Schema.Struct({
      opt: Schema.Option(Status),
      maybe: Schema.optionalKey(Status),
      nullable: Schema.NullOr(Status),
    })

    const fromOpt = Expr.in({ state: OptState }, ({ state }) =>
      Expr.matchTags(state.opt, { active: ({ count }) => count }, -1),
    )
    expect(
      Expr.evaluate(fromOpt, {
        state: { opt: Option.some({ kind: 'active' as const, count: 8 }), nullable: null },
      }),
    ).toBe(8)
    expect(
      Expr.evaluate(fromOpt, {
        state: { opt: Option.none(), nullable: null },
      }),
    ).toBe(-1)

    const fromOptionalKey = Expr.in({ state: OptState }, ({ state }) =>
      Expr.matchTags(state.maybe, { active: ({ count }) => count }, -2),
    )
    expect(
      Expr.evaluate(fromOptionalKey, {
        state: {
          opt: Option.none(),
          maybe: { kind: 'active', count: 3 },
          nullable: null,
        },
      }),
    ).toBe(3)
    expect(
      Expr.evaluate(fromOptionalKey, {
        state: { opt: Option.none(), nullable: null },
      }),
    ).toBe(-2)

    expect(() =>
      Expr.in({ state: OptState }, ({ state }) =>
        // @ts-expect-error runtime guard rejects nullable union in matchTagsExhaustive
        Expr.matchTagsExhaustive(state.nullable, {
          idle: () => 0,
          active: () => 1,
        }),
      ),
    ).toThrow(/cannot exhaustively match nullable/)

    expect(() =>
      Expr.in({ state: OptState }, ({ state }) =>
        // @ts-expect-error runtime guard rejects Option union in matchTagsExhaustive
        Expr.matchTagsExhaustive(state.opt, {
          idle: () => 0,
          active: () => 1,
        }),
      ),
    ).toThrow(/cannot exhaustively match nullable/)

    expect(() =>
      Expr.in({ state: OptState }, ({ state }) =>
        // @ts-expect-error runtime guard rejects optionalKey union in matchTagsExhaustive
        Expr.matchTagsExhaustive(state.maybe, {
          idle: () => 0,
          active: () => 1,
        }),
      ),
    ).toThrow(/cannot exhaustively match nullable/)

    expect(() => Machine.phases(OptState, state => state.nullable as never)).toThrow(
      /may be absent/,
    )
    expect(() => Machine.phases(OptState, state => state.opt as never)).toThrow(/may be absent/)
  })

  it('throws explicitly for non-discriminated or ambiguous unions instead of silently falling back', () => {
    const Undiscriminated = Schema.Union([
      Schema.Struct({ a: Schema.Int }),
      Schema.Struct({ b: Schema.String }),
    ])
    const Ambiguous = Schema.Union([
      Schema.Struct({ a: Schema.Literal('x'), b: Schema.Literal('y') }),
      Schema.Struct({ a: Schema.Literal('z'), b: Schema.Literal('w') }),
    ])
    expect(() =>
      Expr.in({ u: Undiscriminated }, ({ u }) =>
        // @ts-expect-error runtime guard rejects undiscriminated union
        Expr.matchTags(u, {}, 0),
      ),
    ).toThrow(/is not a discriminated union of structs/)
    expect(() =>
      Expr.in({ u: Ambiguous }, ({ u }) =>
        // @ts-expect-error runtime guard rejects ambiguous union
        Expr.matchTagsExhaustive(u, { x: () => 1, z: () => 2 }),
      ),
    ).toThrow(/is not a discriminated union of structs/)
  })

  it('ignores shared constant literal fields and non-literal _tag when finding the unique discriminant', () => {
    const Versioned = Schema.Union([
      Schema.Struct({ version: Schema.Literal('v1'), kind: Schema.Literal('a'), x: Schema.Int }),
      Schema.Struct({ version: Schema.Literal('v1'), kind: Schema.Literal('b'), y: Schema.Int }),
    ])
    const pickVersioned = Expr.in({ item: Versioned }, ({ item }) =>
      Expr.matchTagsExhaustive(item, {
        a: ({ x }) => x,
        b: ({ y }) => y,
      }),
    )
    expect(Expr.evaluate(pickVersioned, { item: { version: 'v1', kind: 'a', x: 4 } })).toBe(4)
    expect(Expr.evaluate(pickVersioned, { item: { version: 'v1', kind: 'b', y: 9 } })).toBe(9)

    const IntTagA = Schema.Struct({ _tag: Schema.Int, kind: Schema.Literal('a') })
    const IntTagB = Schema.Struct({ _tag: Schema.Int, kind: Schema.Literal('b') })
    const IntTagState = Schema.Struct({ item: Schema.Union([IntTagA, IntTagB]) })

    const pickIntTag = Expr.in({ state: IntTagState }, ({ state }) =>
      Expr.matchTagsExhaustive(state.item, {
        a: ({ _tag }) => _tag,
        b: ({ _tag }) => Num.add(_tag, 100),
      }),
    )
    expect(Expr.evaluate(pickIntTag, { state: { item: { _tag: 7, kind: 'a' } } })).toBe(7)
    expect(Expr.evaluate(pickIntTag, { state: { item: { _tag: 7, kind: 'b' } } })).toBe(107)

    const toB = Transition.make({
      state: IntTagState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.replace(state.item, IntTagB, { _tag: 42 })],
    })
    expect(Result.getOrThrow(Transition.run(toB, { item: { _tag: 1, kind: 'a' } }, {}))).toEqual({
      item: { _tag: 42, kind: 'b' },
    })

    const { phase, from } = Machine.phases(IntTagState, state => state.item)
    const switchPhase = from(phase.a).to(phase.b, ({ variant }) => ({
      with: { _tag: variant._tag },
    }))
    expect(switchPhase.phaseEdges.path).toEqual(['item', 'kind'])
    expect(
      Result.getOrThrow(Transition.run(switchPhase, { item: { _tag: 5, kind: 'a' } }, {})),
    ).toEqual({ item: { _tag: 5, kind: 'b' } })
  })
})
