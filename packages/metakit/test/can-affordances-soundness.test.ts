/**
 * Soundness regressions from the reader review of `Transition.can`,
 * `Machine.affordances`, and `Machine.intent` (H1, H2, H3, M1).
 */
import { Arr, Bool, Eq, Expr, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { applyForeign } from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import { Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const refusalOf = (verdict: Verdict.Verdict<{ readonly reason: string; readonly at: string }>) =>
  Verdict.match(verdict, {
    True: () => undefined,
    False: ({ witness }) => Option.getOrUndefined(witness),
    Unknown: () => undefined,
  })

describe('H1: Machine.each eachGuardFold.judge matches Transition.step', () => {
  const Row = Schema.Struct({ id: Schema.String, ok: Schema.Boolean })
  const Items = Arr.keyed(Row, r => r.id)
  const Parent = Schema.Struct({ items: Items })

  it('refuses non-boolean child guard on Keyed, Keyed.partial, and plain arrays as ill-typed', () => {
    const child = Machine.make({
      state: Row,
      transitions: {
        Act: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          when: ({ state }) =>
            Expr.when(state.ok, { then: 'yes' as unknown as boolean, else: false }),
          apply: ({ state }) => [Transition.set(state.ok, false)],
        }),
        OpaqueAct: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          when: () => Expr.opaque({ name: 'num42', reads: [] }, () => 42 as unknown as boolean),
          apply: ({ state }) => [Transition.set(state.ok, false)],
        }),
      },
    })
    const parent = Machine.make({
      state: Parent,
      transitions: Machine.each(Path.forSchema(Parent).items, child).transitions,
    })

    const keyedState = { items: Keyed.make(Items, [{ id: 'a', ok: true }]) }
    const partialKeyedState = { items: Keyed.partial(Items, [{ id: 'a', ok: true }]) }
    const plainState = { items: [{ id: 'a', ok: true }] }
    const input = { id: 'a' }

    for (const arm of [parent.transitions.Act, parent.transitions.OpaqueAct]) {
      const stepped = Transition.step(arm, keyedState, input)
      expect(Result.isFailure(stepped)).toBe(true)
      expect(stepped).toMatchObject({
        failure: {
          why: { _tag: 'GuardRefused', refusal: { reason: 'ill-typed', at: 'transition guard' } },
        },
      })

      for (const state of [keyedState, partialKeyedState, plainState]) {
        const verdict = Transition.can(arm, { state, input })
        expect(Verdict.isFalse(verdict)).toBe(true)
        expect(refusalOf(verdict)).toMatchObject({ reason: 'ill-typed', at: 'transition guard' })
      }
    }
  })

  it('refuses duplicate matching keys on plain arrays (both passing and failing child guards)', () => {
    const child = Machine.make({
      state: Row,
      transitions: {
        Act: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          when: ({ state }) => state.ok,
          apply: ({ state }) => [Transition.set(state.ok, false)],
        }),
      },
    })
    const parent = Machine.make({
      state: Parent,
      transitions: Machine.each(Path.forSchema(Parent).items, child).transitions,
    })
    const input = { id: 'a' }

    for (const ok of [true, false]) {
      const state = {
        items: [
          { id: 'a', ok },
          { id: 'a', ok },
        ],
      }
      // The step refuses the plain-array start itself (row 291); `can` reads only the guard.
      const stepped = Transition.step(parent.transitions.Act, state as never, input)
      expect(stepped).toMatchObject({
        failure: {
          why: { _tag: 'State' },
        },
      })

      const verdict = Transition.can(parent.transitions.Act, { state: state as never, input })
      expect(Verdict.isFalse(verdict)).toBe(true)
      expect(refusalOf(verdict)).toMatchObject({ reason: 'duplicate-key', at: 'keyed' })
    }
  })

  it('refuses sibling-row NUL and NaN key refusals on plain arrays instead of short-circuiting to True', () => {
    const strChild = Machine.make({
      state: Row,
      transitions: {
        Act: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          when: ({ state }) => state.ok,
          apply: ({ state }) => [Transition.set(state.ok, false)],
        }),
      },
    })
    const strParent = Machine.make({
      state: Parent,
      transitions: Machine.each(Path.forSchema(Parent).items, strChild).transitions,
    })
    const nulState = {
      items: [
        { id: 'a', ok: true },
        { id: 'b\u0000c', ok: false },
      ],
    }
    const nulStep = Transition.step(strParent.transitions.Act, nulState as never, { id: 'a' })
    expect(nulStep).toMatchObject({
      failure: { why: { _tag: 'State' } },
    })
    const nulCan = Transition.can(strParent.transitions.Act, {
      state: nulState as never,
      input: { id: 'a' },
    })
    expect(Verdict.isFalse(nulCan)).toBe(true)
    expect(refusalOf(nulCan)).toMatchObject({ reason: 'unportable', at: 'eq.is' })

    const NumRow = Schema.Struct({ id: Schema.Number, ok: Schema.Boolean })
    const NumItems = Arr.keyed(NumRow, r => r.id)
    const NumParent = Schema.Struct({ items: NumItems })
    const numChild = Machine.make({
      state: NumRow,
      transitions: {
        Act: Transition.make({
          state: NumRow,
          input: Schema.Struct({}),
          when: ({ state }) => state.ok,
          apply: ({ state }) => [Transition.set(state.ok, false)],
        }),
      },
    })
    const numParent = Machine.make({
      state: NumParent,
      transitions: Machine.each(Path.forSchema(NumParent).items, numChild).transitions,
    })
    const nanState = {
      items: [
        { id: 1, ok: true },
        { id: Number.NaN, ok: false },
      ],
    }
    const nanStep = Transition.step(numParent.transitions.Act, nanState as never, { id: 1 })
    expect(nanStep).toMatchObject({
      failure: { why: { _tag: 'State' } },
    })
    const nanCan = Transition.can(numParent.transitions.Act, {
      state: nanState as never,
      input: { id: 1 },
    })
    expect(Verdict.isFalse(nanCan)).toBe(true)
    expect(refusalOf(nanCan)).toMatchObject({ reason: 'non-finite', at: 'eq.is' })
  })
})

describe('H2: isWhole walks Redacted, Schema.Class, and ReadonlyMap values', () => {
  const SecretObj = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const outsideEquality = { reason: 'unsupported', at: 'eq.is' }

  it('leaves Redacted wrapping a partial struct Unknown until completed', () => {
    const S = Schema.Struct({
      secret: Schema.Redacted(SecretObj),
      secret2: Schema.Redacted(SecretObj),
    })
    const CheckEq = Transition.make({
      state: S,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.secret as never, state.secret2 as never),
      apply: () => [],
    })
    const CheckNeq = Transition.make({
      state: S,
      input: Schema.Struct({}),
      when: ({ state }) => Bool.not(Eq.is(state.secret as never, state.secret2 as never)),
      apply: () => [],
    })
    const partial = {
      secret: Redacted.make({ a: 1 } as never),
      secret2: Redacted.make({ a: 1, b: 2 }),
    }
    const full = {
      secret: Redacted.make({ a: 1, b: 2 }),
      secret2: Redacted.make({ a: 1, b: 2 }),
    }

    expect(Verdict.isUnknown(Transition.can(CheckEq, { state: partial as never }))).toBe(true)
    expect(Verdict.isUnknown(Transition.can(CheckNeq, { state: partial as never }))).toBe(true)
    expect(Verdict.isTrue(Transition.can(CheckEq, { state: full }))).toBe(true)
    expect(Verdict.isFalse(Transition.can(CheckNeq, { state: full }))).toBe(true)
    expect(Result.isSuccess(Transition.step(CheckEq, full, {}))).toBe(true)
  })

  it('leaves a partial Schema.Class instance Unknown until completed', () => {
    class Box extends Schema.Class<Box>('Box')({ a: Schema.Int, b: Schema.Int }) {}
    const S = Schema.Struct({ box: Box, box2: Box })
    const CheckEq = Transition.make({
      state: S,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.box as never, state.box2 as never),
      apply: () => [],
    })
    const CheckNeq = Transition.make({
      state: S,
      input: Schema.Struct({}),
      when: ({ state }) => Bool.not(Eq.is(state.box as never, state.box2 as never)),
      apply: () => [],
    })
    const partial = {
      box: Object.assign(Object.create(Box.prototype), { a: 1 }),
      box2: new Box({ a: 1, b: 2 }),
    }
    const full = {
      box: new Box({ a: 1, b: 2 }),
      box2: new Box({ a: 1, b: 2 }),
    }

    expect(Verdict.isUnknown(Transition.can(CheckEq, { state: partial as never }))).toBe(true)
    expect(Verdict.isUnknown(Transition.can(CheckNeq, { state: partial as never }))).toBe(true)
    // Whole, an instance is read as the fields its class declares, and two of the same fields are equal.
    expect(Verdict.isTrue(Transition.can(CheckEq, { state: full }))).toBe(true)
    expect(Verdict.isFalse(Transition.can(CheckNeq, { state: full }))).toBe(true)
    expect(Result.isSuccess(Transition.step(CheckEq, full, {}))).toBe(true)
    expect(Result.isFailure(Transition.step(CheckNeq, full, {}))).toBe(true)
  })

  it('leaves a ReadonlyMap holding a partial struct Unknown until completed', () => {
    const S = Schema.Struct({
      m1: Schema.ReadonlyMap(Schema.String, SecretObj),
      m2: Schema.ReadonlyMap(Schema.String, SecretObj),
    })
    const CheckEq = Transition.make({
      state: S,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.m1 as never, state.m2 as never),
      apply: () => [],
    })
    const CheckNeq = Transition.make({
      state: S,
      input: Schema.Struct({}),
      when: ({ state }) => Bool.not(Eq.is(state.m1 as never, state.m2 as never)),
      apply: () => [],
    })
    const partial = {
      m1: new Map([['k', { a: 1 }]]),
      m2: new Map([['k', { a: 1, b: 2 }]]),
    }
    const full = {
      m1: new Map([['k', { a: 1, b: 2 }]]),
      m2: new Map([['k', { a: 1, b: 2 }]]),
    }

    expect(Verdict.isUnknown(Transition.can(CheckEq, { state: partial as never }))).toBe(true)
    expect(Verdict.isUnknown(Transition.can(CheckNeq, { state: partial as never }))).toBe(true)
    // Whole, the maps reach equality, which has no meaning for a Map (semantics.md).
    expect(refusalOf(Transition.can(CheckEq, { state: full }))).toMatchObject(outsideEquality)
    expect(Result.isFailure(Transition.step(CheckEq, full, {}))).toBe(true)
  })
})

describe('H3: Machine.affordances and Machine.intent exclude internal and answer arms', () => {
  it('excludes Machine.internal arms from affordances and refuses them in Machine.intent', () => {
    const S = Schema.Struct({ count: Schema.Int })
    const PublicInc = Transition.make({
      state: S,
      input: Schema.Struct({}),
      when: ({ state }) => Ord.lt(state.count, 10),
      apply: ({ state }) => [Transition.add(state.count, 1)],
    })
    const InternalReset = Machine.internal(
      Transition.make({
        state: S,
        input: Schema.Struct({}),
        when: ({ state }) => Ord.gte(state.count, 0),
        apply: ({ state }) => [Transition.set(state.count, 0)],
      }),
    )
    const m = Machine.make({ state: S, transitions: { PublicInc, InternalReset } })

    expect(Machine.affordances(m, { count: 5 })).toEqual({
      available: ['PublicInc'],
      disabled: [],
      pending: [],
    })
    expect(Machine.affordances(m, {})).toEqual({
      available: [],
      disabled: [],
      pending: ['PublicInc'],
    })
    expect(() => Machine.intent(m.transitions.InternalReset as never)).toThrow(
      'Machine.intent: transition "InternalReset" is an internal arm, not a client intent',
    )
    const clientRefused = Machine.dispatchClient(m, { count: 5 }, {
      _tag: 'InternalReset',
      input: {},
    } as never)
    expect(clientRefused).toMatchObject({
      failure: { why: { _tag: 'UnknownMessage', tag: 'InternalReset' } },
    })
  })

  it('excludes AnswerArm arms from affordances and refuses them in Machine.intent', () => {
    const LoadingStates = Machine.states({
      Idle: {},
      Loading: { url: Schema.String },
      Done: { data: Schema.String },
    })
    const mStates = Machine.make({
      states: LoadingStates,
      transitions: ({ from, state }) => ({
        Start: from(state.Idle).to(state.Loading, () => ({ url: 'https://example.com' })),
        Loaded: from(state.Loading).to(state.Done, () => ({ data: 'ok' })),
      }),
      answers: ({ state, transitions }) => [state.Loading.answers(transitions.Loaded)],
    })
    const loadingState = { _tag: 'Loading' as const, url: 'https://example.com' }

    expect(Machine.affordances(mStates, loadingState)).toEqual({
      available: [],
      disabled: ['Start'],
      pending: [],
    })
    expect(() => Machine.intent(mStates.transitions.Loaded as never)).toThrow(
      'Machine.intent: transition "Loaded" is an answer arm, not a client intent',
    )
    const clientRefused = Machine.dispatchClient(mStates, loadingState, {
      _tag: 'Loaded',
      input: {},
    } as never)
    expect(clientRefused).toMatchObject({
      failure: { why: { _tag: 'UnknownMessage', tag: 'Loaded' } },
    })
  })
})

describe('M1: options.foreign getter and null safety across can, step, and applyForeign', () => {
  const isPositive = Operation.define({
    id: 'test.canSoundness.isPositive',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Boolean,
    nulls: 'strict',
  })
  const foreign = Operation.implementations(
    'can-soundness',
    Operation.implement(isPositive, n => n > 0),
  )
  const State = Schema.Struct({ x: Schema.Int })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: ({ state }) => isPositive(state.x),
    apply: () => [],
  })

  it('does not invoke a getter on options.foreign in Transition.can or Transition.step', () => {
    let getterCalls = 0
    const getterOpts: Expr.ReaderOptions = {}
    Object.defineProperty(getterOpts, 'foreign', {
      enumerable: true,
      get: () => {
        getterCalls++
        return foreign
      },
    })

    const verdict = Transition.can(T, { state: { x: 1 } }, getterOpts)
    expect(Verdict.isUnknown(verdict)).toBe(true)
    expect(getterCalls).toBe(0)

    const stepped = Transition.step(T, { x: 1 }, {}, undefined, getterOpts)
    expect(stepped).toMatchObject({
      failure: { why: { _tag: 'Evaluation', refusal: { at: 'options.foreign' } } },
    })
    expect(getterCalls).toBe(0)
  })

  it('handles options.foreign = null cleanly without throwing TypeError', () => {
    const nullOpts = { foreign: null as unknown as Expr.ReaderOptions['foreign'] }

    const verdict = Transition.can(T, { state: { x: 1 } }, nullOpts)
    expect(Verdict.isUnknown(verdict)).toBe(true)

    const stepped = Transition.step(T, { x: 1 }, {}, undefined, nullOpts)
    expect(stepped).toMatchObject({ failure: { why: { _tag: 'Evaluation' } } })

    const applied = applyForeign(isPositive.descriptor, [1], null as never)
    expect(applied).toMatchObject({ reason: 'unsupported' })
  })
})
