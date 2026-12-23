/**
 * Regressions for the 2026-12-21 outside reader review of `can.ts` (H1, H2, M1–M4):
 * - H1: `lookupPartial` propagates read-once `Stop` and `heldAt` `Refusal` instead of
 *   swallowing them into `Option.none()` (which let absorbing/reflexive laws answer `True`).
 * - H2: `Machine.affordances` shares one read-once traversal and reads `options` once
 *   across all client arms (Rule 35).
 * - M1: `options.rewritePolicy` and `foreign[name]` are read via own data descriptors
 *   without invoking getters or throwing; `Machine.intent` snapshots `options` once.
 * - M2: `readForeignOption` is shared across `can`, `transitionRun`, `migrationRun`,
 *   `historyMigrate`, `exprRead`, `guardExplain`, and `machinePhaseGraph`.
 * - M3: `Transition.can(t, null as any)` (and non-object `partial`) returns `Unknown`,
 *   never fabricating `null` for `state.<field>`, while `{ state: null }` and bound `null`
 *   elements continue to resolve to `null`.
 */
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Num,
  Opt,
  Path,
  Sets,
  Transition,
  Verdict,
} from '@doeixd/metakit'
import { covers } from '@doeixd/metakit/abstract'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const refusalOf = (
  verdict: Verdict.Verdict<{
    readonly reason: string
    readonly at: string
    readonly detail: string
  }>,
) =>
  Verdict.match(verdict, {
    True: () => undefined,
    False: ({ witness }) => Option.getOrUndefined(witness),
    Unknown: () => undefined,
  })

const someByGetter = <A>(value: A, onGet?: () => void): Option.Option<A> =>
  Object.defineProperty(Option.some(value), 'value', {
    get: () => {
      onGet?.()
      return value
    },
    enumerable: true,
    configurable: true,
  })

describe('H1: present unreadable or form-contradicting values refuse instead of answering True', () => {
  const S = Schema.Struct({
    a: Schema.Int,
    b: Schema.Option(Schema.Int),
    u: Schema.Unknown,
    xs: Schema.Array(Schema.UndefinedOr(Schema.Int)),
    box: Schema.Struct({ x: Schema.Int }),
    tags: Sets.of(Schema.String),
  })

  const OrOpt = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Bool.or(Eq.is(state.a, 1), Eq.is(state.b, 2)),
    apply: () => [],
  })
  const ReflOpt = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Eq.is(state.b, state.b),
    apply: () => [],
  })
  const NullAddOpt = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Opt.isNone(Num.add(null, state.b)),
    apply: () => [],
  })
  const InEmptyOpt = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Bool.not(Eq.in(state.b, [])),
    apply: () => [],
  })
  const AmongEmptyOpt = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Bool.not(Eq.among(state.b, [])),
    apply: () => [],
  })
  const AmongUndec = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Bool.not(Eq.among(state.u, [])),
    apply: () => [],
  })
  const AmongSparse = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Bool.not(Eq.among(state.xs, [])),
    apply: () => [],
  })
  const AmongBox = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Bool.not(Eq.among(state.box, [])),
    apply: () => [],
  })
  const AmongTags = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Bool.not(Eq.among(state.tags, [])),
    apply: () => [],
  })

  const base = {
    a: 1,
    b: Option.some(2),
    u: 0 as unknown,
    xs: [1],
    box: { x: 1 },
    tags: new Set(['ok']) as ReadonlySet<string>,
  }

  it('refuses Option with accessor value across all absorbing/reflexive laws, affordances, intent, and residualize', () => {
    let getterCalls = 0
    const st = { ...base, b: someByGetter(2, () => getterCalls++) }
    expect(Schema.is(S)(st)).toBe(true)
    // Reset after `Schema.is` (which invokes the getter): none of the readers below may run it.
    getterCalls = 0

    const M = Machine.make({
      state: S,
      transitions: { OrOpt, ReflOpt, NullAddOpt, InEmptyOpt, AmongEmptyOpt },
    })

    for (const [label, arm] of [
      ['OrOpt', OrOpt],
      ['ReflOpt', ReflOpt],
      ['NullAddOpt', NullAddOpt],
      ['InEmptyOpt', InEmptyOpt],
      ['AmongEmptyOpt', AmongEmptyOpt],
    ] as const) {
      const evaluated = Expr.evalResult(arm.when, { state: st, input: {}, supplied: {} })
      expect(Result.isFailure(evaluated)).toBe(true)
      const want = Result.isFailure(evaluated) ? evaluated.failure : undefined

      const verdict = Transition.can(arm, { state: st })
      expect(Verdict.isFalse(verdict), label).toBe(true)
      expect(refusalOf(verdict), label).toEqual(want)

      const resid = Expr.residualize(arm.when, { state: st })
      expect(Expr.evalResult(resid, { state: st, input: {}, supplied: {} })).toEqual(evaluated)
    }

    expect(Machine.affordances(M, st)).toEqual({
      available: [],
      disabled: ['OrOpt', 'ReflOpt', 'NullAddOpt', 'InEmptyOpt', 'AmongEmptyOpt'],
      pending: [],
    })
    expect(Verdict.isFalse(Machine.intent(M.transitions.OrOpt).can({ state: st }))).toBe(true)
    expect(getterCalls).toBe(0)
  })

  it('refuses undeclared Effect Option at a value position (Schema.Unknown)', () => {
    const st = { ...base, u: Option.none() as unknown }
    expect(Schema.is(S)(st)).toBe(true)

    const evaluated = Expr.evalResult(AmongUndec.when, { state: st, input: {}, supplied: {} })
    expect(Result.isFailure(evaluated)).toBe(true)
    const want = Result.isFailure(evaluated) ? evaluated.failure : undefined
    expect(want).toMatchObject({
      reason: 'unsupported',
      at: 'path',
      detail: 'an Effect Option where its Schema declares none',
    })

    const verdict = Transition.can(AmongUndec, { state: st })
    expect(Verdict.isFalse(verdict)).toBe(true)
    expect(refusalOf(verdict)).toEqual(want)

    const M = Machine.make({ state: S, transitions: { AmongUndec } })
    expect(Machine.affordances(M, st)).toEqual({
      available: [],
      disabled: ['AmongUndec'],
      pending: [],
    })
  })

  it('refuses plain getter field, cyclic object, and non-enumerable key without running getters, and leaves a sparse array open', () => {
    let getterCalls = 0
    const plainGetterState = { ...base }
    Object.defineProperty(plainGetterState, 'b', {
      enumerable: true,
      get: () => {
        getterCalls++
        return Option.some(2)
      },
    })
    expect(Schema.is(S)(plainGetterState)).toBe(true)
    const plainCan = Transition.can(OrOpt, { state: plainGetterState })
    expect(Verdict.isFalse(plainCan)).toBe(true)
    expect(refusalOf(plainCan)).toMatchObject({ reason: 'unsupported', at: 'path' })
    expect(getterCalls).toBe(1) // Schema.is ran it once; Transition.can must not run it again
    Transition.can(ReflOpt, { state: plainGetterState })
    Transition.can(NullAddOpt, { state: plainGetterState })
    Transition.can(InEmptyOpt, { state: plainGetterState })
    expect(getterCalls).toBe(1)

    const sparse: Array<number> = []
    sparse[1] = 1
    const sparseState = { ...base, xs: sparse }
    expect(Schema.is(S)(sparseState)).toBe(true)
    // A hole in what `can` is given is a part not known yet, so it answers as for no list at all;
    // the step, which has the whole, refuses it.
    const { xs: _, ...noList } = base
    expect(Transition.can(AmongSparse, { state: sparseState })).toEqual(
      Transition.can(AmongSparse, { state: noList }),
    )
    expect(Result.isFailure(Transition.step(AmongSparse, sparseState, {}))).toBe(true)

    const cyc: Record<string, unknown> = {}
    cyc['self'] = cyc
    const cycState = { ...base, u: cyc }
    expect(Schema.is(S)(cycState)).toBe(true)
    expect(refusalOf(Transition.can(AmongUndec, { state: cycState }))).toMatchObject({
      reason: 'unsupported',
      at: 'path',
      detail: 'a value that holds itself',
    })

    const nonEnumBox = Object.defineProperty({ x: 1 }, 'hidden', { value: 2, enumerable: false })
    const nonEnumState = { ...base, box: nonEnumBox }
    expect(Schema.is(S)(nonEnumState)).toBe(true)
    expect(refusalOf(Transition.can(AmongBox, { state: nonEnumState }))).toMatchObject({
      reason: 'unsupported',
      at: 'path',
    })

    // Sets.of path with an unreadable getter passes refusal through lookupRead instead of calling path.set.read(refusal).
    const getterTagsState = { ...base }
    Object.defineProperty(getterTagsState, 'tags', {
      enumerable: true,
      get: () => new Set(['ok']),
    })
    expect(refusalOf(Transition.can(AmongTags, { state: getterTagsState }))).toMatchObject({
      reason: 'unsupported',
      at: 'path',
    })
  })

  it('refuses intermediate-segment Stop (onTheWay) and heldAt Refusal along nested paths', () => {
    const Nested = Schema.Struct({
      optBox: Schema.Option(Schema.Struct({ x: Schema.Int })),
      plainBox: Schema.Unknown,
    })
    const ReadOptNested = Transition.make({
      state: Nested,
      input: Schema.Struct({}),
      when: ({ state }) => Bool.or(true, Eq.is(state.optBox.x, 1)),
      apply: () => [],
    })
    const stAccessor = { optBox: someByGetter({ x: 1 }), plainBox: { x: 1 } }
    const vAccessor = Transition.can(ReadOptNested, { state: stAccessor })
    expect(Verdict.isFalse(vAccessor)).toBe(true)
    expect(refusalOf(vAccessor)).toMatchObject({
      reason: 'unsupported',
      at: 'path',
      detail: 'an Option whose tag or value is an accessor',
    })

    const ReadPlainNested = Transition.make({
      state: Nested,
      input: Schema.Struct({}),
      when: ({ state }) => {
        const p = Path.make<{ readonly state: typeof Nested.Type }, unknown>([
          'state',
          'plainBox',
          'x',
        ])
        const typed = Expr.fromNode<{ readonly state: typeof Nested.Type }, unknown>(
          Node.Path({ ...p.node, forms: ['storage', 'storage', 'value', 'storage'] }),
        )
        return Bool.or(true, Eq.is(typed, 1))
      },
      apply: () => [],
    })
    const stUndec = { optBox: Option.some({ x: 1 }), plainBox: Option.none() as unknown }
    const vUndec = Transition.can(ReadPlainNested, { state: stUndec })
    expect(Verdict.isFalse(vUndec)).toBe(true)
    expect(refusalOf(vUndec)).toMatchObject({
      reason: 'unsupported',
      at: 'path',
      detail: 'an Effect Option where its Schema declares none',
    })
  })

  it('refuses getter-backed input and supplied even when state satisfies covers(State)', () => {
    const State = Schema.Struct({ a: Schema.Int })
    const Input = Schema.Struct({ b: Schema.Int })
    const T = Transition.make({
      state: State,
      input: Input,
      supplied: { s: Schema.Int },
      when: ({ state, input, supplied }) =>
        Bool.or(Eq.is(state.a, 1), Bool.or(Eq.is(input.b, 2), Eq.is(supplied.s, 3))),
      apply: () => [],
    })

    const validState = { a: 1 }
    expect(covers(State)(validState)).toBe(true)

    let inputGets = 0
    const getterInput = {} as { b: number }
    Object.defineProperty(getterInput, 'b', {
      enumerable: true,
      get: () => {
        inputGets++
        return 2
      },
    })
    const vIn = Transition.can(T, { state: validState, input: getterInput, supplied: { s: 3 } })
    expect(inputGets).toBe(0)
    expect(Verdict.isFalse(vIn)).toBe(true)
    expect(refusalOf(vIn)).toMatchObject({ reason: 'unsupported', at: 'path' })

    let supGets = 0
    const getterSupplied = {} as { s: number }
    Object.defineProperty(getterSupplied, 's', {
      enumerable: true,
      get: () => {
        supGets++
        return 3
      },
    })
    const vSup = Transition.can(T, { state: validState, input: { b: 2 }, supplied: getterSupplied })
    expect(supGets).toBe(0)
    expect(Verdict.isFalse(vSup)).toBe(true)
    expect(refusalOf(vSup)).toMatchObject({ reason: 'unsupported', at: 'path' })
  })

  it('does not invoke Opaque.run when a declared read resolves to a path refusal', () => {
    const State = Schema.Struct({ a: Schema.Int })
    let opaqueCalls = 0
    let getterCalls = 0
    const T = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) =>
        Expr.opaque({ name: 'checkA', reads: [state.a] }, () => {
          opaqueCalls++
          return true
        }),
      apply: () => [],
    })
    const badState = {} as { a: number }
    Object.defineProperty(badState, 'a', {
      enumerable: true,
      get: () => {
        getterCalls++
        return 1
      },
    })
    const verdict = Transition.can(T, { state: badState })
    expect(Verdict.isUnknown(verdict)).toBe(true)
    expect(opaqueCalls).toBe(0)
    expect(getterCalls).toBe(0)

    const resid = Expr.residualize(T.when, { state: badState })
    expect(resid.node._tag).toBe('Opaque')
    expect(opaqueCalls).toBe(0)
    expect(getterCalls).toBe(0)
  })
})

describe('H2: Machine.affordances reads state and options ONCE across all client arms (Rule 35)', () => {
  it('never reports mutually exclusive arms both available on a flipping Proxy state', () => {
    const State = Schema.Struct({ status: Schema.Literals(['open', 'closed']), n: Schema.Int })
    const M = Machine.make({
      state: State,
      transitions: {
        OpenOnly: Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: ({ state }) => Eq.is(state.status, 'open'),
          apply: () => [],
        }),
        ClosedOnly: Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: ({ state }) => Eq.is(state.status, 'closed'),
          apply: () => [],
        }),
      },
    })
    let statusReads = 0
    const flipping = new Proxy(
      { status: 'open' as const, n: 1 },
      {
        getOwnPropertyDescriptor(target, prop) {
          if (prop === 'status') {
            statusReads++
            return {
              value: statusReads === 1 ? 'open' : 'closed',
              writable: true,
              enumerable: true,
              configurable: true,
            }
          }
          return Reflect.getOwnPropertyDescriptor(target, prop)
        },
      },
    )

    const aff = Machine.affordances(M, flipping)
    expect(statusReads).toBe(1)
    expect(aff).toEqual({ available: ['OpenOnly'], disabled: ['ClosedOnly'], pending: [] })
  })

  it('reads options.foreign and options.rewritePolicy once across multiple client arms', () => {
    const add0 = Operation.define({
      id: 'test.canReview.add0',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' } },
    })
    const impl = Operation.implementations(
      'can-review',
      Operation.implement(add0, (a, b) => a + b),
    )
    const State = Schema.Struct({ n: Schema.Int })
    const M = Machine.make({
      state: State,
      transitions: {
        A1: Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: ({ state }) => Eq.is(add0(state.n, 0), state.n),
          apply: () => [],
        }),
        A2: Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: ({ state }) => Bool.not(Eq.is(add0(state.n, 0), state.n)),
          apply: () => [],
        }),
      },
    })

    let foreignReads = 0
    let policyReads = 0
    const proxyOpts = new Proxy(
      { foreign: impl, rewritePolicy: Expr.RewritePolicy.trusted } as Expr.ReaderOptions,
      {
        getOwnPropertyDescriptor(target, prop) {
          if (prop === 'foreign') foreignReads++
          if (prop === 'rewritePolicy') policyReads++
          return Reflect.getOwnPropertyDescriptor(target, prop)
        },
      },
    )

    const aff = Machine.affordances(M, {}, proxyOpts)
    expect(foreignReads).toBe(1)
    expect(policyReads).toBe(1)
    expect(aff).toEqual({ available: ['A1'], disabled: ['A2'], pending: [] })
  })
})

describe('M1: options.rewritePolicy, Machine.intent snapshotting, and foreign[name] descriptor safety', () => {
  const add0 = Operation.define({
    id: 'test.canReview.m1.add0',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    nulls: 'strict',
    claims: { identity: { value: 0, side: 'both' } },
  })
  const impl = Operation.implementations(
    'can-review-m1',
    Operation.implement(add0, (a, b) => a + b),
  )
  const State = Schema.Struct({ n: Schema.Int })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: ({ state }) => Eq.is(add0(state.n, 0), state.n),
    apply: () => [],
  })
  const M = Machine.make({ state: State, transitions: { T } })

  it('refuses throwing getter, throwing proxy, and malformed rewritePolicy without throwing across readers', () => {
    let getterCalls = 0
    const throwPolicyOpts: Expr.ReaderOptions = { foreign: impl }
    Object.defineProperty(throwPolicyOpts, 'rewritePolicy', {
      enumerable: true,
      get: () => {
        getterCalls++
        throw new Error('policy boom')
      },
    })

    const badPolicyOpts = {
      foreign: impl,
      rewritePolicy: {} as unknown as Expr.RewritePolicy.ForeignRewritePolicy,
    }
    const getterMemberPolicyOpts = {
      foreign: impl,
      rewritePolicy: {
        applies: () => true,
        get rewrite() {
          getterCalls++
          throw new Error('member boom')
        },
        callCannotRefuse: () => false,
      } as unknown as Expr.RewritePolicy.ForeignRewritePolicy,
    }
    const throwingProxyOpts = new Proxy({} as Expr.ReaderOptions, {
      getOwnPropertyDescriptor(_target, prop) {
        if (prop === 'rewritePolicy') throw new Error('proxy policy boom')
        return undefined
      },
    })

    for (const opts of [
      throwPolicyOpts,
      badPolicyOpts,
      getterMemberPolicyOpts,
      throwingProxyOpts,
    ]) {
      const vCan = Transition.can(T, {}, opts)
      expect(Verdict.isUnknown(vCan)).toBe(true)
      expect(Verdict.isUnknown(vCan) && vCan.obligation).toEqual(
        Option.some({ kind: 'unsupported', detail: 'options.rewritePolicy' }),
      )

      const vJudge = Expr.judge(T.when, {}, opts)
      expect(Verdict.isUnknown(vJudge)).toBe(true)

      expect(Machine.affordances(M, {}, opts)).toEqual({
        available: [],
        disabled: [],
        pending: ['T'],
      })
      expect(Verdict.isUnknown(Machine.intent(M.transitions.T, opts).can({}))).toBe(true)
      expect(Verdict.isUnknown(Transition.explain(T, {}, opts).verdict)).toBe(true)
      expect(Transition.refusal(T, {}, opts)).toEqual({
        outcome: 'unknown',
        fields: [],
        labels: [],
      })
    }
    expect(getterCalls).toBe(0)
  })

  it('Machine.intent snapshots options once at construction', () => {
    let reads = 0
    const flippingOpts = new Proxy(
      { foreign: impl, rewritePolicy: Expr.RewritePolicy.trusted } as Expr.ReaderOptions,
      {
        getOwnPropertyDescriptor(target, prop) {
          if (prop === 'rewritePolicy') {
            reads++
            return {
              value: reads === 1 ? Expr.RewritePolicy.trusted : undefined,
              writable: true,
              enumerable: true,
              configurable: true,
            }
          }
          return Reflect.getOwnPropertyDescriptor(target, prop)
        },
      },
    )

    const itnt = Machine.intent(M.transitions.T, flippingOpts)
    expect(reads).toBe(1)
    expect(Verdict.isTrue(itnt.can({}))).toBe(true)
    expect(Verdict.isTrue(itnt.can({}))).toBe(true)
    expect(reads).toBe(1)
  })

  it('refuses getter-backed, malformed, or throwing foreign[name] entries without throwing', () => {
    let entryGets = 0
    const badForeign = {} as Record<string, unknown>
    Object.defineProperty(badForeign, 'test.canReview.m1.add0@1', {
      enumerable: true,
      get: () => {
        entryGets++
        throw new Error('entry boom')
      },
    })
    const badOpts = { foreign: badForeign as unknown as Expr.ReaderOptions['foreign'] }
    const badTrustedOpts = { ...badOpts, rewritePolicy: Expr.RewritePolicy.trusted }

    // Known args: can/judge return Unknown (no implementation) without invoking getter; step/evalResult refuse unsupported.
    expect(Verdict.isUnknown(Transition.can(T, { state: { n: 1 } }, badOpts))).toBe(true)
    expect(Verdict.isUnknown(Transition.can(T, {}, badTrustedOpts))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(T.when, { state: { n: 1 } }, badOpts))).toBe(true)
    expect(Expr.residualize(T.when, {}, badTrustedOpts).node._tag).toBe('Call')

    const stepped = Transition.step(T, { n: 1 }, {}, undefined, badOpts)
    expect(stepped).toMatchObject({
      failure: { why: { _tag: 'GuardRefused', refusal: { reason: 'unsupported' } } },
    })
    const evalRes = Expr.evalResult(T.when, { state: { n: 1 }, input: {}, supplied: {} }, badOpts)
    expect(Result.isFailure(evalRes) && evalRes.failure.reason).toBe('unsupported')
    expect(entryGets).toBe(0)

    // Entry whose `mismatch` is a getter refuses as unsupported without invoking the getter.
    let mismatchGets = 0
    const badMismatchEntry = { run: ([a, b]: ReadonlyArray<number>) => a! + b! }
    Object.defineProperty(badMismatchEntry, 'mismatch', {
      enumerable: true,
      get: () => {
        mismatchGets++
        throw new Error('mismatch boom')
      },
    })
    const badMismatchOpts = {
      foreign: {
        'test.canReview.m1.add0@1': badMismatchEntry,
      } as unknown as Expr.ReaderOptions['foreign'],
    }
    const mmRes = Expr.evalResult(
      T.when,
      { state: { n: 1 }, input: {}, supplied: {} },
      badMismatchOpts,
    )
    expect(Result.isFailure(mmRes) && mmRes.failure.reason).toBe('unsupported')
    expect(mismatchGets).toBe(0)
  })
})

describe('M2: shared readForeignOption refuses non-object foreign across migrationRun and historyMigrate', () => {
  const V1 = Schema.Struct({ n: Schema.Int })
  const V2 = Schema.Struct({ n: Schema.Int })
  const mig = Migration.make({
    from: V1,
    to: V2,
    transform: ({ from }) => Migration.carry(from, V2, {}),
  })

  it('Migration.run and Migration.can refuse null or primitive options.foreign as Supplied', () => {
    for (const bad of [null, 42, 'bad']) {
      const opts = { foreign: bad as unknown as Expr.ReaderOptions['foreign'] }
      expect(Migration.can(mig, { n: 1 }, opts)).toBe(false)
      const ran = Migration.run(mig, { n: 1 }, opts)
      expect(ran).toMatchObject({ failure: { why: { _tag: 'Supplied' } } })
    }
  })

  it('History.upcastCommand refuses null or primitive options.foreign as Supplied', () => {
    const M1 = Machine.make({
      state: V1,
      transitions: {
        Bump: Transition.make({
          state: V1,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.add(state.n, 1)],
        }),
      },
    })
    const M2 = Machine.make({
      state: V2,
      transitions: {
        Bump: Transition.make({
          state: V2,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.add(state.n, 1)],
        }),
      },
    })
    const mm = Migration.machine({
      from: M1,
      to: M2,
      state: mig,
      commands: ({ from, to }) => [Migration.keep(from.Bump, to.Bump)],
    })

    for (const bad of [null, 42]) {
      const up = History.upcastCommand(
        mm,
        { n: 1 },
        { _tag: 'Sent', arm: 'Bump', input: {}, supplied: {} },
        { foreign: bad as unknown as NonNullable<Expr.ReaderOptions['foreign']> },
      )
      expect(up).toMatchObject({ failure: { why: 'Supplied' } })
    }
  })
})

describe('M3: null or non-object partial root returns Unknown, while nullable state and bound null still yield null', () => {
  const S = Schema.Struct({ x: Schema.NullOr(Schema.Int) })
  const T_IsNone = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Opt.isNone(state.x),
    apply: () => [],
  })

  it('returns Unknown for null, undefined, and primitive partial in Transition.can and Transition.refusal', () => {
    for (const bad of [null, undefined, 42, 'bad']) {
      const v = Transition.can(T_IsNone, bad as never)
      expect(Verdict.isUnknown(v)).toBe(true)
      expect(Transition.refusal(T_IsNone, bad as never)).toEqual({
        outcome: 'unknown',
        fields: [],
        labels: [],
      })
    }
  })

  it('preserves null resolution for { state: null } and for bound null elements in a list', () => {
    const NullableState = Schema.NullOr(Schema.Struct({ x: Schema.Int }))
    const T_NullState = Transition.make({
      state: NullableState,
      input: Schema.Struct({}),
      when: ({ state }) => Opt.isNone(state.x),
      apply: () => [],
    })
    expect(Verdict.isTrue(Transition.can(T_NullState, { state: null }))).toBe(true)

    const ListEnv = Schema.Struct({
      rows: Schema.Array(Schema.NullOr(Schema.Struct({ x: Schema.Int }))),
    })
    const $ = Path.forSchema(ListEnv)
    const hasNullRowX = Arr.any($.rows, r => Opt.isNone(r.x))
    expect(Verdict.isTrue(Expr.judge(hasNullRowX, { rows: [null] }))).toBe(true)
    expect(Expr.residualize(hasNullRowX, { rows: [null] }).node).toEqual({
      _tag: 'Lit',
      value: true,
    })
  })
})

describe('Confirming review H1: foreign table & entry snapshotted once per decision', () => {
  const flagOp = Operation.define({
    id: 'test.canConfirm.h1.flag',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Boolean,
    nulls: 'strict',
  })
  const State = Schema.Struct({ n: Schema.Int })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: ({ state }) => flagOp(state.n),
    apply: () => [],
  })
  const M = Machine.make({
    state: State,
    transitions: {
      T1: T,
      T2: Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: ({ state }) => Bool.not(flagOp(state.n)),
        apply: () => [],
      }),
    },
  })

  const makeFlippingForeign = () => {
    let reads = 0
    const first = { run: () => false }
    const second = { run: () => true }
    const proxy = new Proxy({ 'test.canConfirm.h1.flag@1': first } as Record<string, unknown>, {
      getOwnPropertyDescriptor(target, prop) {
        if (prop === 'test.canConfirm.h1.flag@1') {
          reads++
          return {
            value: reads === 1 ? first : second,
            writable: true,
            enumerable: true,
            configurable: true,
          }
        }
        return Reflect.getOwnPropertyDescriptor(target, prop)
      },
    })
    return {
      foreign: proxy as unknown as NonNullable<Expr.ReaderOptions['foreign']>,
      reads: () => reads,
    }
  }

  it('Transition.can agrees with Expr.evalResult on a flipping Proxy foreign table (reads once)', () => {
    const fCan = makeFlippingForeign()
    const fEval = makeFlippingForeign()
    const fRes = makeFlippingForeign()
    const fAff = makeFlippingForeign()

    const vCan = Transition.can(T, { state: { n: 1 } }, { foreign: fCan.foreign })
    const rEval = Expr.evalResult(
      T.when,
      { state: { n: 1 }, input: {}, supplied: {} },
      { foreign: fEval.foreign },
    )
    const rRes = Expr.residualize(T.when, { state: { n: 1 } }, { foreign: fRes.foreign })
    const aff = Machine.affordances(M, { n: 1 }, { foreign: fAff.foreign })

    expect(fCan.reads()).toBe(1)
    expect(fEval.reads()).toBe(1)
    expect(fRes.reads()).toBe(1)
    expect(fAff.reads()).toBe(1)
    expect(Verdict.isFalse(vCan)).toBe(true)
    expect(rEval).toEqual(Result.succeed(false))
    expect(rRes.node).toEqual({ _tag: 'Lit', value: false })
    expect(aff).toEqual({ available: ['T2'], disabled: ['T1'], pending: [] })
  })

  it('Machine.intent snapshots foreign entries once across repeated .can() calls', () => {
    const f = makeFlippingForeign()
    const itnt = Machine.intent(M.transitions.T1, { foreign: f.foreign })
    expect(f.reads()).toBe(1)
    expect(Verdict.isFalse(itnt.can({ state: { n: 1 } }))).toBe(true)
    expect(Verdict.isFalse(itnt.can({ state: { n: 1 } }))).toBe(true)
    expect(f.reads()).toBe(1)
  })

  it('snapshots entry.run once by descriptor, never triggers Proxy get trap, and preserves receiver', () => {
    let getTraps = 0
    let receiver: unknown
    const rawEntry = {
      run(this: unknown) {
        receiver = this
        return true
      },
    }
    const proxyEntry = new Proxy(rawEntry, {
      get() {
        getTraps++
        throw new Error('entry get trap must not run')
      },
    })
    const foreign = {
      'test.canConfirm.h1.flag@1': proxyEntry,
    } as unknown as NonNullable<Expr.ReaderOptions['foreign']>

    expect(Verdict.isTrue(Transition.can(T, { state: { n: 1 } }, { foreign }))).toBe(true)
    expect(receiver).toBe(proxyEntry)
    expect(getTraps).toBe(0)
  })
})

describe('Confirming review H2: Opaque execution consumes shared read-once traversal', () => {
  const State = Schema.Struct({ n: Schema.Int })

  const makeSplitProxy = () => {
    let descReads = 0
    let getTraps = 0
    const proxy = new Proxy(
      { n: 1 },
      {
        getOwnPropertyDescriptor(target, prop) {
          if (prop === 'n') {
            descReads++
            return {
              value: descReads === 1 ? 1 : 2,
              writable: true,
              enumerable: true,
              configurable: true,
            }
          }
          return Reflect.getOwnPropertyDescriptor(target, prop)
        },
        get(_target, prop) {
          if (prop === 'n') {
            getTraps++
            return 2
          }
          return undefined
        },
      },
    )
    return { proxy, descReads: () => descReads, getTraps: () => getTraps }
  }

  it('mutually exclusive normal and Opaque arms never both report available on a split Proxy', () => {
    const NormalArm = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.n, 1),
      apply: () => [],
    })
    const OpaqueArm = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) =>
        Expr.opaque({ name: 'isTwo', reads: [state.n] }, ({ state: s }) => s.n === 2),
      apply: () => [],
    })

    const M1 = Machine.make({ state: State, transitions: { NormalArm, OpaqueArm } })
    const M2 = Machine.make({ state: State, transitions: { OpaqueArm, NormalArm } })

    const p1 = makeSplitProxy()
    expect(Machine.affordances(M1, p1.proxy)).toEqual({
      available: ['NormalArm'],
      disabled: ['OpaqueArm'],
      pending: [],
    })
    expect(p1.descReads()).toBe(1)
    expect(p1.getTraps()).toBe(0)

    const p2 = makeSplitProxy()
    expect(Machine.affordances(M2, p2.proxy)).toEqual({
      available: ['NormalArm'],
      disabled: ['OpaqueArm'],
      pending: [],
    })
    expect(p2.descReads()).toBe(1)
    expect(p2.getTraps()).toBe(0)

    // Transition.can, Expr.residualize, and Expr.evalResult all agree and never trigger `get`.
    const p3 = makeSplitProxy()
    expect(Verdict.isFalse(Transition.can(OpaqueArm, { state: p3.proxy }))).toBe(true)
    expect(p3.getTraps()).toBe(0)

    const p4 = makeSplitProxy()
    expect(Expr.residualize(OpaqueArm.when, { state: p4.proxy }).node).toEqual({
      _tag: 'Lit',
      value: false,
    })
    expect(p4.getTraps()).toBe(0)

    const p5 = makeSplitProxy()
    expect(Expr.evalResult(OpaqueArm.when, { state: p5.proxy, input: {}, supplied: {} })).toEqual(
      Result.succeed(false),
    )
    expect(p5.getTraps()).toBe(0)
  })

  it('nested evaluate(body, at) inside Opaque shares the enclosing read-once traversal', () => {
    const Child = Schema.Struct({ n: Schema.Int })
    const Outer = Schema.Struct({ child: Child })
    const ChildArm = Transition.make({
      state: Child,
      input: Schema.Struct({}),
      when: ({ state }) =>
        Expr.opaque({ name: 'childCheck', reads: [state.n] }, ({ state: s }) => s.n === 2),
      apply: () => [],
    })
    const Lifted = Transition.lift(Path.from(Outer).child, ChildArm)
    const Direct = Transition.make({
      state: Outer,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.child.n, 1),
      apply: () => [],
    })
    const M = Machine.make({ state: Outer, transitions: { Direct, Lifted } })

    const split = makeSplitProxy()
    expect(Machine.affordances(M, { child: split.proxy })).toEqual({
      available: ['Direct'],
      disabled: ['Lifted'],
      pending: [],
    })
    expect(split.descReads()).toBe(1)
    expect(split.getTraps()).toBe(0)
  })
})

describe('Confirming review M1: rewritePolicy snapshot, class rejection, mismatch safety & receiver', () => {
  const add0 = Operation.define({
    id: 'test.canConfirm.m1.add0',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    nulls: 'strict',
    claims: { identity: { value: 0, side: 'both' } },
  })
  const impl = Operation.implementations(
    'can-confirm-m1',
    Operation.implement(add0, (a, b) => a + b),
  )
  const State = Schema.Struct({ n: Schema.Int })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: ({ state }) => Eq.is(add0(state.n, 0), state.n),
    apply: () => [],
  })

  it('snapshots rewritePolicy members once and never hits a Proxy get trap', () => {
    let getTraps = 0
    const proxyPolicy = new Proxy(Expr.RewritePolicy.trusted, {
      get() {
        getTraps++
        throw new Error('policy get trap must not run')
      },
    })
    expect(
      Verdict.isTrue(Transition.can(T, {}, { foreign: impl, rewritePolicy: proxyPolicy })),
    ).toBe(true)
    expect(getTraps).toBe(0)
  })

  it('rejects class instances as rewritePolicy, foreign table, and foreign entry', () => {
    class ClassPolicy {
      applies = Expr.RewritePolicy.trusted.applies
      rewrite = Expr.RewritePolicy.trusted.rewrite
      callCannotRefuse = Expr.RewritePolicy.trusted.callCannotRefuse
    }
    const vPolicy = Transition.can(
      T,
      {},
      {
        foreign: impl,
        rewritePolicy: new ClassPolicy() as unknown as Expr.RewritePolicy.ForeignRewritePolicy,
      },
    )
    expect(Verdict.isUnknown(vPolicy)).toBe(true)
    expect(Verdict.isUnknown(vPolicy) && vPolicy.obligation).toEqual(
      Option.some({ kind: 'unsupported', detail: 'options.rewritePolicy' }),
    )

    class ClassForeign {
      'test.canConfirm.m1.add0@1' = { run: ([a, b]: ReadonlyArray<number>) => a! + b! }
    }
    const vForeign = Transition.can(
      T,
      { state: { n: 1 } },
      { foreign: new ClassForeign() as unknown as NonNullable<Expr.ReaderOptions['foreign']> },
    )
    expect(Verdict.isUnknown(vForeign)).toBe(true)
    expect(Verdict.isUnknown(vForeign) && vForeign.obligation).toEqual(
      Option.some({ kind: 'unsupported', detail: 'options.foreign' }),
    )

    class ClassEntry {
      run = ([a, b]: ReadonlyArray<number>) => a! + b!
    }
    const classEntryTable = {
      'test.canConfirm.m1.add0@1': new ClassEntry(),
    } as unknown as NonNullable<Expr.ReaderOptions['foreign']>
    expect(
      Verdict.isUnknown(Transition.can(T, { state: { n: 1 } }, { foreign: classEntryTable })),
    ).toBe(true)
  })

  it('catches throwing mismatch as failed, preserves mismatch receiver, and refuses non-Option mismatch', () => {
    let mismatchReceiverOk = false
    const sum = ([a, b]: ReadonlyArray<unknown>) => (a as number) + (b as number)
    const okEntry = {
      marker: 'mm-receiver',
      run: sum,
      mismatch(this: { readonly marker?: string }) {
        mismatchReceiverOk = this?.marker === 'mm-receiver'
        return Option.none<string>()
      },
    }
    expect(
      Verdict.isTrue(
        Transition.can(
          T,
          { state: { n: 3 } },
          { foreign: { 'test.canConfirm.m1.add0@1': okEntry } },
        ),
      ),
    ).toBe(true)
    expect(mismatchReceiverOk).toBe(true)

    const throwingMismatch = {
      run: sum,
      mismatch: () => {
        throw new Error('mismatch exploded')
      },
    }
    const vThrow = Transition.can(
      T,
      { state: { n: 3 } },
      { foreign: { 'test.canConfirm.m1.add0@1': throwingMismatch } },
    )
    expect(Verdict.isFalse(vThrow)).toBe(true)
    expect(refusalOf(vThrow)).toMatchObject({ reason: 'failed' })

    const badReturnMismatch = {
      run: sum,
      mismatch: () => 'not-an-option' as unknown as Option.Option<string>,
    }
    const vBad = Transition.can(
      T,
      { state: { n: 3 } },
      { foreign: { 'test.canConfirm.m1.add0@1': badReturnMismatch } },
    )
    expect(Verdict.isFalse(vBad)).toBe(true)
    expect(refusalOf(vBad)).toMatchObject({ reason: 'unsupported' })
  })
})

describe('Confirming review M2: throwing prototype traps, revoked proxies, and hostile class instances', () => {
  const S = Schema.Struct({
    a: Schema.Int,
    box: Schema.Struct({ x: Schema.Int }),
    xs: Schema.Array(Schema.Int),
  })
  const TBox = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Bool.or(Eq.is(state.a, 1), Eq.is(state.box.x, 2)),
    apply: () => [],
  })
  const TAmongBox = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Bool.not(Eq.among(state.box, [])),
    apply: () => [],
  })
  const TAnyXs = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Arr.any(state.xs, x => Eq.is(x, 1)),
    apply: () => [],
  })

  it('refuses throwing getPrototypeOf traps and revoked proxies without throwing across readers', () => {
    const throwProto = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error('prototype boom')
        },
      },
    )
    const rev = Proxy.revocable({ a: 1, box: { x: 2 }, xs: [1] }, {})
    rev.revoke()

    for (const hostile of [throwProto, rev.proxy]) {
      // As root partial
      const vRoot = Transition.can(TBox, hostile as never)
      expect(Verdict.isFalse(vRoot)).toBe(true)
      expect(refusalOf(vRoot)).toMatchObject({
        reason: 'unsupported',
        at: 'path',
        detail: 'a value whose reading throws',
      })
      expect(Transition.refusal(TBox, hostile as never)).toEqual({
        outcome: 'refused',
        fields: [],
        labels: [],
      })

      // As state
      const vState = Transition.can(TBox, { state: hostile as never })
      expect(Verdict.isFalse(vState)).toBe(true)
      expect(refusalOf(vState)).toMatchObject({ reason: 'unsupported', at: 'path' })
      expect(
        Result.isFailure(
          Expr.evalResult(TBox.when, { state: hostile as never, input: {}, supplied: {} }),
        ),
      ).toBe(true)

      // As intermediate box
      const vMid = Transition.can(TBox, { state: { a: 1, box: hostile as never } })
      expect(Verdict.isFalse(vMid)).toBe(true)
      expect(refusalOf(vMid)).toMatchObject({ reason: 'unsupported', at: 'path' })

      // As list read in Rows
      const vList = Transition.can(TAnyXs, { state: { a: 1, box: { x: 2 }, xs: hostile as never } })
      expect(Verdict.isFalse(vList)).toBe(true)
      expect(
        Result.isFailure(
          Expr.evalResult(TAnyXs.when, {
            state: { a: 1, box: { x: 2 }, xs: hostile as never },
            input: {},
            supplied: {},
          }),
        ),
      ).toBe(true)

      // As options / options.foreign / options.rewritePolicy
      expect(Verdict.isUnknown(Transition.can(TBox, {}, { foreign: hostile as never }))).toBe(true)
      expect(Verdict.isUnknown(Transition.can(TBox, {}, { rewritePolicy: hostile as never }))).toBe(
        true,
      )
    }
  })

  it('refuses class instance with own getter without invoking getter and rejects empty class as whole Struct', () => {
    let gets = 0
    class HostileBox {}
    const evil = new HostileBox()
    Object.defineProperty(evil, 'x', {
      enumerable: true,
      get() {
        gets++
        throw new Error('class getter boom')
      },
    })
    const vEvil = Transition.can(TAmongBox, { state: { a: 1, box: evil as never, xs: [] } })
    expect(Verdict.isFalse(vEvil)).toBe(true)
    expect(refusalOf(vEvil)).toMatchObject({ reason: 'unsupported', at: 'path' })
    expect(gets).toBe(0)

    class EmptyClass {}
    const vEmpty = Transition.can(
      Transition.make({
        state: S,
        input: Schema.Struct({}),
        when: ({ state }) => Eq.is(state.box, { x: 1 }),
        apply: () => [],
      }),
      { state: { a: 1, box: new EmptyClass() as never, xs: [] } },
    )
    expect(Verdict.isUnknown(vEmpty)).toBe(true)
  })
})

describe('Confirming review M3: Transition.explain and Transition.refusal read caller inputs once', () => {
  const State = Schema.Struct({ n: Schema.Int })
  const Input = Schema.Struct({ amount: Schema.Int.check(Schema.isGreaterThan(0)) })
  const T = Transition.make({
    state: State,
    input: Input,
    when: ({ state, input }) => Bool.and(Eq.is(state.n, 1), Eq.is(input.amount, 5)),
    apply: () => [],
  })

  it('Transition.explain and Expr.explain share one walk across verdict and parts', () => {
    let reads = 0
    const flippingState = new Proxy(
      { n: 2 },
      {
        getOwnPropertyDescriptor(target, prop) {
          if (prop === 'n') {
            reads++
            return {
              value: reads === 1 ? 2 : 1,
              writable: true,
              enumerable: true,
              configurable: true,
            }
          }
          return Reflect.getOwnPropertyDescriptor(target, prop)
        },
      },
    )
    const exp = Transition.explain(T, { state: flippingState, input: { amount: 5 } })
    expect(reads).toBe(1)
    expect(Verdict.isFalse(exp.verdict)).toBe(true)
    expect(exp.parts.length).toBe(1)
    expect(exp.parts[0]!.reads[0]!.value).toEqual(Option.some(2))
  })

  it('Transition.refusal reads partial.input once, avoids has/inherited traps, and refuses getters', () => {
    // Flipping input Proxy: read 1 gives valid 5 (guard passes), read 2 would give invalid -1.
    let inputReads = 0
    const flippingInput = new Proxy(
      { amount: 5 },
      {
        getOwnPropertyDescriptor(target, prop) {
          if (prop === 'amount') {
            inputReads++
            return {
              value: inputReads === 1 ? 5 : -1,
              writable: true,
              enumerable: true,
              configurable: true,
            }
          }
          return Reflect.getOwnPropertyDescriptor(target, prop)
        },
      },
    )
    expect(Transition.refusal(T, { state: { n: 1 }, input: flippingInput })).toEqual({
      outcome: 'allowed',
      fields: [],
      labels: [],
    })
    expect(inputReads).toBe(1)

    // Throwing `has` trap on partial must never be triggered.
    let hasTraps = 0
    const noHasPartial = new Proxy(
      { state: { n: 1 }, input: { amount: 5 } },
      {
        has() {
          hasTraps++
          throw new Error('has trap must not run')
        },
      },
    )
    expect(Transition.refusal(T, noHasPartial)).toEqual({
      outcome: 'allowed',
      fields: [],
      labels: [],
    })
    expect(hasTraps).toBe(0)

    // Inherited `input` on prototype chain must not influence admission.
    const inheritedPartial = Object.assign(Object.create({ input: { amount: -99 } }), {
      state: { n: 1 },
    })
    expect(Transition.refusal(T, inheritedPartial)).toEqual({
      outcome: 'unknown',
      fields: [],
      labels: [],
    })

    // Getter on `partial.input` or `input.amount` refuses cleanly without running the getter.
    let getterCalls = 0
    const getterPartial = { state: { n: 1 } } as {
      state: { n: number }
      input?: { amount: number }
    }
    Object.defineProperty(getterPartial, 'input', {
      enumerable: true,
      get() {
        getterCalls++
        throw new Error('input getter boom')
      },
    })
    expect(Transition.refusal(T, getterPartial)).toEqual({
      outcome: 'refused',
      fields: [{ field: [], reason: 'invalid', label: Option.none() }],
      labels: [],
    })
    expect(getterCalls).toBe(0)

    const getterAmount = {} as { amount: number }
    Object.defineProperty(getterAmount, 'amount', {
      enumerable: true,
      get() {
        getterCalls++
        throw new Error('amount getter boom')
      },
    })
    expect(Transition.refusal(T, { state: { n: 1 }, input: getterAmount })).toEqual({
      outcome: 'refused',
      fields: [{ field: [], reason: 'invalid', label: Option.none() }],
      labels: [],
    })
    expect(getterCalls).toBe(0)
  })
})

describe('Confirming review M4: reentrant public Transition.can never inherits enclosing affordances walk', () => {
  const State = Schema.Struct({ status: Schema.Literals(['open', 'closed']) })

  it('reentrant Transition.can inside Opaque callback uses its own traversal, not affordances walk', () => {
    const Inner = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.status, 'closed'),
      apply: () => [],
    })

    let statusReads = 0
    const flipping = new Proxy(
      { status: 'open' as const },
      {
        getOwnPropertyDescriptor(target, prop) {
          if (prop === 'status') {
            statusReads++
            return {
              value: statusReads === 1 ? 'open' : 'closed',
              writable: true,
              enumerable: true,
              configurable: true,
            }
          }
          return Reflect.getOwnPropertyDescriptor(target, prop)
        },
      },
    )

    let reentrantVerdict: Verdict.Verdict<unknown> | undefined
    const Outer = Machine.make({
      state: State,
      transitions: {
        First: Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: ({ state }) => Eq.is(state.status, 'open'),
          apply: () => [],
        }),
        Trigger: Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: ({ state }) =>
            Expr.opaque({ name: 'reenter', reads: [state.status] }, () => {
              reentrantVerdict = Transition.can(Inner, { state: flipping })
              return true
            }),
          apply: () => [],
        }),
        Second: Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: ({ state }) => Eq.is(state.status, 'closed'),
          apply: () => [],
        }),
      },
    })

    const aff = Machine.affordances(Outer, flipping)
    // Outer affordances saw 'open' consistently across First and Second (1 read of flipping for affordances),
    // while the independent reentrant Transition.can got its own fresh read (seeing 'closed' -> True).
    expect(aff).toEqual({
      available: ['First', 'Trigger'],
      disabled: ['Second'],
      pending: [],
    })
    expect(reentrantVerdict !== undefined && Verdict.isTrue(reentrantVerdict)).toBe(true)
    expect(statusReads).toBe(2)
  })
})
