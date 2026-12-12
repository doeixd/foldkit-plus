/**
 * Regression tests and seeded refusal non-interference property for Highs
 * H12 (SECURITY), H6, H10, and H11 of the second fresh machine core soundness
 * pass (`docs/design/metakit/probes/soundness-machine2-2026-12-06.md`).
 *
 * Mutations: `pnpm mutate packages/metakit/test/soundness-machine2a.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Sets, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { lowerablePlan } from '../src/writeHolds.js'
import { compileHoldPlan } from '../src/writeHoldsOf.js'

// ---------------------------------------------------------------------------
// H12 (SECURITY): Transition.refusal never leaks state/supplied facts on
// unlabeled guards across If, Match, Bool.and/or/not, and Rows folds.
// ---------------------------------------------------------------------------
describe('H12 (SECURITY): Transition.refusal never varies with state/supplied on unlabeled guards', () => {
  it('closes the reported If(Bool.and(...)) state-refusal oracle leak (NaN, NUL, overflow)', () => {
    const State = Schema.Struct({
      secret: Schema.Number,
      secretStr: Schema.String,
    })
    const Input = Schema.Struct({
      x: Schema.Number,
      s: Schema.String,
      b: Schema.Boolean,
    })

    // Minimal counterexample from p08 [8e]: NaN refuses inside Bool.and condition of If
    const IfAndNum = Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        Expr.when(Bool.and(Ord.gt(input.x, 0), Ord.gt(state.secret, 0)), {
          then: true,
          else: Bool.not(input.b),
        }),
      apply: () => [],
    })
    const expectedEmpty = { outcome: 'refused', fields: [], labels: [] }
    expect(
      Transition.refusal(IfAndNum, {
        state: { secret: 1, secretStr: 'ok' },
        input: { x: -1, s: 'a', b: true },
      }),
    ).toEqual(expectedEmpty)
    expect(
      Transition.refusal(IfAndNum, {
        state: { secret: Number.NaN, secretStr: 'ok' },
        input: { x: -1, s: 'a', b: true },
      }),
    ).toEqual(expectedEmpty)

    // Same leak triggered via NUL string equality and safe-integer overflow
    const IfAndNulOverflow = Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        Expr.when(
          Bool.and(
            Ord.gt(input.x, 0),
            Bool.and(Eq.is(state.secretStr, input.s), Ord.gt(Num.add(state.secret, 1), 0)),
          ),
          { then: true, else: Bool.not(input.b) },
        ),
      apply: () => [],
    })
    for (const state of [
      { secret: 1, secretStr: 'ok' },
      { secret: 1, secretStr: 'bad\u0000str' },
      { secret: Number.MAX_SAFE_INTEGER, secretStr: 'ok' },
    ]) {
      expect(
        Transition.refusal(IfAndNulOverflow, {
          state,
          input: { x: -1, s: 'a', b: true },
        }),
      ).toEqual(expectedEmpty)
    }
  })

  it('closes literal-arm If, Match (all branches), and Rows folds mixing input and state', () => {
    const State = Schema.Struct({ secret: Schema.Number, tag: Schema.String })
    const Row = Schema.Struct({ id: Schema.String, qty: Schema.Int })
    const Input = Schema.Struct({
      x: Schema.Number,
      b: Schema.Boolean,
      id: Schema.String,
      items: Schema.Array(Row),
    })
    const emptyRefusal = { outcome: 'refused', fields: [], labels: [] }
    const inputVal = {
      x: 1,
      b: false,
      id: 'a',
      items: [
        { id: 'a', qty: -1 },
        { id: 'b', qty: 10 },
      ],
    }

    // If with a literal `then: false` arm over Bool.or(input, state)
    const IfLitArm = Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        Expr.when(Bool.or(Ord.gt(input.x, 0), Ord.gt(state.secret, 0)), {
          then: false,
          else: input.b,
        }),
      apply: () => [],
    })
    expect(
      Transition.refusal(IfLitArm, { state: { secret: 1, tag: 'a' }, input: inputVal }),
    ).toEqual(emptyRefusal)
    expect(
      Transition.refusal(IfLitArm, { state: { secret: Number.NaN, tag: 'a' }, input: inputVal }),
    ).toEqual(emptyRefusal)

    // Match whose `on` mixes input and state (refusing on NaN vs taking otherwise)
    const MatchMixedOn = Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        Expr.matchOrElse(
          Expr.when(Bool.and(Ord.gt(input.x, 0), Ord.gt(state.secret, 0)), {
            then: 'yes',
            else: 'no',
          }),
          { yes: true },
          Bool.not(input.b),
        ),
      apply: () => [],
    })
    const matchInput = { ...inputVal, x: -1, b: true }
    expect(
      Transition.refusal(MatchMixedOn, { state: { secret: 1, tag: 'a' }, input: matchInput }),
    ).toEqual(emptyRefusal)
    expect(
      Transition.refusal(MatchMixedOn, {
        state: { secret: Number.NaN, tag: 'a' },
        input: matchInput,
      }),
    ).toEqual(emptyRefusal)

    // Match with a literal arm over Bool.or(input, state)
    const MatchLitArm = Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        Expr.matchOrElse(
          Expr.when(Bool.or(Ord.gt(input.x, 0), Ord.gt(state.secret, 0)), {
            then: 'yes',
            else: 'no',
          }),
          { yes: false },
          input.b,
        ),
      apply: () => [],
    })
    expect(
      Transition.refusal(MatchLitArm, { state: { secret: 1, tag: 'a' }, input: inputVal }),
    ).toEqual(emptyRefusal)
    expect(
      Transition.refusal(MatchLitArm, { state: { secret: Number.NaN, tag: 'a' }, input: inputVal }),
    ).toEqual(emptyRefusal)

    // Match without otherwise whose `on` has a state branch while taking an unmatched input branch
    const MatchUnmatchedMixed = Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        Expr.match(
          Expr.when(input.b, {
            then: input.id,
            else: state.tag,
          }),
          { yes: true },
        ),
      apply: () => [],
    })
    expect(
      Transition.refusal(MatchUnmatchedMixed, {
        state: { secret: 1, tag: 'yes' },
        input: { ...inputVal, b: true, id: 'no' },
      }),
    ).toEqual(emptyRefusal)

    // Match without otherwise (unmatched / Refusal)
    const MatchNoOtherwise = Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        Expr.match(
          Expr.when(Bool.and(Ord.gt(input.x, 0), Ord.gt(state.secret, 0)), {
            then: input.id,
            else: state.tag,
          }),
          { yes: true },
        ),
      apply: () => [],
    })
    expect(
      Transition.refusal(MatchNoOtherwise, { state: { secret: 1, tag: 'a' }, input: matchInput }),
    ).toEqual(emptyRefusal)
    expect(
      Transition.refusal(MatchNoOtherwise, {
        state: { secret: Number.NaN, tag: 'a' },
        input: matchInput,
      }),
    ).toEqual(emptyRefusal)

    // Pinned Arr.any over input.items whose body combines input and state in Bool.and
    const RowsPinnedAnd = Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        Arr.any(input.items, r =>
          Expr.when(Eq.is(r.id, input.id), {
            then: Bool.and(Ord.gt(r.qty, 0), Ord.gt(state.secret, 0)),
            else: false,
          }),
        ),
      apply: () => [],
    })
    expect(
      Transition.refusal(RowsPinnedAnd, { state: { secret: 1, tag: 'a' }, input: inputVal }),
    ).toEqual(emptyRefusal)
    expect(
      Transition.refusal(RowsPinnedAnd, {
        state: { secret: Number.NaN, tag: 'a' },
        input: inputVal,
      }),
    ).toEqual(emptyRefusal)

    // Pinned Arr.any over input.items whose body reads state (via `if pin then ... else false`)
    const RowsPinnedMixed = Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        Arr.any(input.items, r =>
          Expr.when(Eq.is(r.id, input.id), {
            then: Expr.when(Bool.and(Ord.gt(r.qty, 0), Ord.gt(state.secret, 0)), {
              then: true,
              else: Bool.not(input.b),
            }),
            else: false,
          }),
        ),
      apply: () => [],
    })
    expect(
      Transition.refusal(RowsPinnedMixed, { state: { secret: 1, tag: 'a' }, input: matchInput }),
    ).toEqual(emptyRefusal)
    expect(
      Transition.refusal(RowsPinnedMixed, {
        state: { secret: Number.NaN, tag: 'a' },
        input: matchInput,
      }),
    ).toEqual(emptyRefusal)

    // Pinned Arr.any over input.items whose body mixes input and state on the pinned row
    const RowsCrossRowLeak = Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        Arr.any(input.items, r =>
          Bool.and(
            Eq.is(r.id, input.id),
            Expr.when(Eq.is(r.id, 'b'), {
              then: Ord.gt(state.secret, 0),
              else: Ord.gt(r.qty, 0),
            }),
          ),
        ),
      apply: () => [],
    })
    expect(
      Transition.refusal(RowsCrossRowLeak, { state: { secret: 1, tag: 'a' }, input: inputVal }),
    ).toEqual(emptyRefusal)
    expect(
      Transition.refusal(RowsCrossRowLeak, {
        state: { secret: Number.NaN, tag: 'a' },
        input: inputVal,
      }),
    ).toEqual(emptyRefusal)

    // Pure input-only If, Match, and pinned Rows still report failing input fields
    const PureInputIf = Transition.make({
      state: State,
      input: Input,
      when: ({ input }) => Expr.when(input.b, { then: Ord.gt(input.x, 0), else: false }),
      apply: () => [],
    })
    expect(
      Transition.refusal(PureInputIf, {
        state: { secret: 1, tag: 'a' },
        input: { ...inputVal, b: true, x: -5 },
      }),
    ).toEqual({
      outcome: 'refused',
      fields: [{ field: ['x'], reason: 'guard', label: Option.none() }],
      labels: [],
    })

    const PureInputMatch = Transition.make({
      state: State,
      input: Input,
      when: ({ input }) => Expr.matchOrElse(input.id, { a: Ord.gt(input.x, 0) }, false),
      apply: () => [],
    })
    expect(
      Transition.refusal(PureInputMatch, {
        state: { secret: 1, tag: 'a' },
        input: { ...inputVal, id: 'a', x: -5 },
      }),
    ).toEqual({
      outcome: 'refused',
      fields: [{ field: ['x'], reason: 'guard', label: Option.none() }],
      labels: [],
    })

    const PureInputRows = Transition.make({
      state: State,
      input: Input,
      when: ({ input }) =>
        Arr.any(input.items, r => Bool.and(Eq.is(r.id, input.id), Ord.gt(r.qty, 0))),
      apply: () => [],
    })
    expect(
      Transition.refusal(PureInputRows, { state: { secret: 1, tag: 'a' }, input: inputVal }),
    ).toEqual({
      outcome: 'refused',
      fields: [{ field: ['items', 'qty'], reason: 'guard', label: Option.none() }],
      labels: [],
    })

    // Author-attached Transition.label still surfaces on a state-dependent If condition
    const LabeledIf = Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        Transition.label(
          Expr.when(Bool.and(Ord.gt(input.x, 0), Ord.gt(state.secret, 0)), {
            then: true,
            else: Bool.not(input.b),
          }),
          'Policy check failed',
        ),
      apply: () => [],
    })
    const labeled = Transition.refusal(LabeledIf, {
      state: { secret: Number.NaN, tag: 'a' },
      input: matchInput,
    })
    expect(labeled.outcome).toBe('refused')
    expect(labeled.labels).toEqual(['Policy check failed'])
  })

  it('seeded non-interference: Transition.refusal never varies with state/supplied across generated unlabeled guards', () => {
    let seed = 0x5eed12c0
    const next = (): number => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
    }
    const randInt = (n: number): number => Math.floor(next() * n)
    const pick = <A>(items: ReadonlyArray<A>): A => items[randInt(items.length)]!

    const PrivRow = Schema.Struct({ id: Schema.String, qty: Schema.NullOr(Schema.Number) })
    const PrivState = Schema.Struct({
      SECRET_NUM: Schema.NullOr(Schema.Number),
      SECRET_STR: Schema.NullOr(Schema.String),
      SECRET_BOOL: Schema.NullOr(Schema.Boolean),
    })
    const PrivInput = Schema.Struct({
      x: Schema.NullOr(Schema.Number),
      s: Schema.NullOr(Schema.String),
      b: Schema.NullOr(Schema.Boolean),
      id: Schema.String,
      items: Schema.Array(PrivRow),
    })
    const PrivSupplied = {
      SECRET_ROLE: Schema.NullOr(Schema.String),
    }
    type PrivEnv = Transition.TransitionEnv<
      typeof PrivState.Type,
      typeof PrivInput.Type,
      { readonly SECRET_ROLE: string | null }
    >
    type PrivPaths = Transition.TransitionPaths<
      typeof PrivState.Type,
      typeof PrivInput.Type,
      { readonly SECRET_ROLE: string | null }
    >

    const genNum = (env: PrivPaths, depth: number): Expr.Expr<PrivEnv, number | null> => {
      if (depth <= 0 || next() < 0.5) {
        return pick<Expr.Expr<PrivEnv, number | null>>([
          env.state.SECRET_NUM,
          env.input.x,
          Expr.lit(0),
          Expr.lit(5),
          Expr.lit(null),
        ])
      }
      return pick([
        Num.add(genNum(env, depth - 1), genNum(env, depth - 1)),
        Opt.getOrElse(genNum(env, depth - 1), Expr.lit(1)),
      ])
    }

    const genBool = (env: PrivPaths, depth: number): Expr.Expr<PrivEnv, boolean | null> => {
      if (depth <= 0 || next() < 0.25) {
        return pick<Expr.Expr<PrivEnv, boolean | null>>([
          env.state.SECRET_BOOL,
          env.input.b,
          Ord.gt(env.input.x, Expr.lit(0)),
          Ord.gt(env.state.SECRET_NUM, Expr.lit(0)),
          Ord.gt(genNum(env, 1), Expr.lit(0)),
          Eq.is(env.state.SECRET_STR, env.input.s),
          Eq.is(env.state.SECRET_STR, Expr.lit('CANARY_A')),
          Eq.is(env.supplied.SECRET_ROLE, Expr.lit('CANARY_ADMIN')),
          Eq.is(env.input.s, Expr.lit('ok')),
          Expr.lit(true),
          Expr.lit(false),
          Expr.lit(null),
        ])
      }
      const kind = randInt(9)
      if (kind === 0) return Bool.and(genBool(env, depth - 1), genBool(env, depth - 1))
      if (kind === 1) return Bool.or(genBool(env, depth - 1), genBool(env, depth - 1))
      if (kind === 2) return Bool.not(genBool(env, depth - 1))
      if (kind === 3 || kind === 4) {
        const cond =
          next() < 0.5
            ? pick([
                Bool.and(genBool(env, depth - 1), genBool(env, depth - 1)),
                Bool.or(genBool(env, depth - 1), genBool(env, depth - 1)),
              ])
            : genBool(env, depth - 1)
        return Expr.when(cond, {
          then: next() < 0.3 ? pick([Expr.lit(true), Expr.lit(false)]) : genBool(env, depth - 1),
          else: next() < 0.3 ? pick([Expr.lit(true), Expr.lit(false)]) : genBool(env, depth - 1),
        })
      }
      if (kind === 5) {
        return Expr.matchOrElse(
          pick<Expr.Expr<PrivEnv, string | null>>([
            env.state.SECRET_STR,
            env.supplied.SECRET_ROLE,
            env.input.s,
          ]),
          { CANARY_A: genBool(env, depth - 1), ok: genBool(env, depth - 1) },
          genBool(env, depth - 1),
        )
      }
      if (kind === 6) {
        return Expr.matchOrElse(
          Expr.when(genBool(env, depth - 1), { then: Expr.lit('yes'), else: Expr.lit('no') }),
          { yes: genBool(env, depth - 1) },
          genBool(env, depth - 1),
        )
      }
      if (kind === 7) {
        return Expr.match(
          Opt.getOrElse(
            Expr.when(genBool(env, depth - 1), {
              then: env.input.s,
              else: env.state.SECRET_STR,
            }),
            Expr.lit('none'),
          ),
          { ok: genBool(env, depth - 1) },
        )
      }
      const mixState = next() < 0.5
      return Arr.any(env.input.items, row =>
        Expr.when(Eq.is(row.id, env.input.id), {
          then: mixState
            ? Bool.and(Ord.gt(row.qty, Expr.lit(0)), Ord.gt(env.state.SECRET_NUM, Expr.lit(0)))
            : Ord.gt(row.qty, Expr.lit(0)),
          else: Expr.lit(false),
        }),
      )
    }

    const states: ReadonlyArray<{
      readonly state: typeof PrivState.Type
      readonly supplied: { readonly SECRET_ROLE: string | null }
    }> = [
      {
        state: { SECRET_NUM: 77777, SECRET_STR: 'CANARY_A', SECRET_BOOL: true },
        supplied: { SECRET_ROLE: 'CANARY_ADMIN' },
      },
      {
        state: { SECRET_NUM: -88888, SECRET_STR: 'CANARY_B', SECRET_BOOL: false },
        supplied: { SECRET_ROLE: 'CANARY_GUEST' },
      },
      {
        state: { SECRET_NUM: null, SECRET_STR: null, SECRET_BOOL: null },
        supplied: { SECRET_ROLE: null },
      },
      {
        state: { SECRET_NUM: Number.NaN, SECRET_STR: 'CANARY_A\u0000', SECRET_BOOL: true },
        supplied: { SECRET_ROLE: 'CANARY_ADMIN\u0000' },
      },
      {
        state: {
          SECRET_NUM: Number.MAX_SAFE_INTEGER,
          SECRET_STR: 'ok',
          SECRET_BOOL: false,
        },
        supplied: { SECRET_ROLE: 'ok' },
      },
    ]

    const inputs: ReadonlyArray<typeof PrivInput.Type> = [
      {
        x: 1,
        s: 'ok',
        b: true,
        id: 'a',
        items: [
          { id: 'a', qty: -1 },
          { id: 'b', qty: 5 },
        ],
      },
      {
        x: -1,
        s: 'no',
        b: false,
        id: 'a',
        items: [
          { id: 'a', qty: 2 },
          { id: 'b', qty: -1 },
        ],
      },
      {
        x: null,
        s: null,
        b: null,
        id: 'b',
        items: [{ id: 'a', qty: null }],
      },
      {
        x: Number.NaN,
        s: 'ok\u0000',
        b: true,
        id: 'a',
        items: [{ id: 'a', qty: Number.NaN }],
      },
      {
        x: Number.MAX_SAFE_INTEGER,
        s: 'CANARY_A',
        b: false,
        id: 'a',
        items: [
          { id: 'a', qty: -1 },
          { id: 'b', qty: 1 },
        ],
      },
    ]

    const forbidden = [
      'SECRET_NUM',
      'SECRET_STR',
      'SECRET_BOOL',
      'SECRET_ROLE',
      'CANARY_A',
      'CANARY_B',
      'CANARY_ADMIN',
      'CANARY_GUEST',
      '77777',
      '88888',
    ]

    let cases = 0
    let refusedGroupsChecked = 0
    for (let gi = 0; gi < 200; gi++) {
      const tx = Transition.make({
        state: PrivState,
        input: PrivInput,
        supplied: PrivSupplied,
        when: env => genBool(env, 3),
        apply: () => [],
      })
      for (const input of inputs) {
        let firstRefused: Option.Option<string> = Option.none()
        let refusedInGroup = 0
        for (const { state, supplied } of states) {
          cases++
          const refusal = Transition.refusal(tx, { state, input, supplied })
          const wire = JSON.stringify(refusal)
          for (const secret of forbidden) {
            expect(wire, `guard ${gi} leaked "${secret}"`).not.toContain(secret)
          }
          if (refusal.outcome === 'refused') {
            refusedInGroup++
            if (Option.isNone(firstRefused)) {
              firstRefused = Option.some(wire)
            } else {
              expect(
                wire,
                `guard ${gi} varied with state on input ${JSON.stringify(input)}: ${Expr.show(tx.when)}`,
              ).toBe(firstRefused.value)
            }
          }
        }
        if (refusedInGroup >= 2) refusedGroupsChecked++
      }
    }

    expect(cases).toBe(5_000)
    expect(refusedGroupsChecked).toBeGreaterThan(500)
  })
})

// ---------------------------------------------------------------------------
// H6: Schema.Record (`indexSignatures`) preserves held values (`Keyed`,
// `Set`, `Option`) in the single hold plan (`writeHolds*.ts`).
// ---------------------------------------------------------------------------
describe('H6: Schema.Record index signatures rebuild Keyed, Set, and Option in the hold plan', () => {
  const Row = Schema.Struct({ id: Schema.String, label: Schema.String })
  const Items = Arr.keyed(Row, r => r.id)

  it('rebuilds Keyed, Sets.of, and Option inside Schema.Record on Machine.states child start and whole-record writes', () => {
    const ChildState = Schema.Struct({
      buckets: Schema.Record(Schema.String, Items),
      setsMap: Schema.Record(Schema.String, Sets.of(Schema.String)),
      optsMap: Schema.Record(Schema.String, Schema.Option(Schema.String)),
      nestedOptKeyed: Schema.Record(Schema.String, Schema.Option(Items)),
    })
    const Child = Machine.make({
      state: ChildState,
      start: {
        buckets: { a: Keyed.make(Items, [{ id: '1', label: 'one' }]) },
        setsMap: { a: new Set(['x', 'y']) },
        optsMap: { a: Option.some('hello'), b: Option.none() },
        nestedOptKeyed: {
          k1: Option.some(Keyed.make(Items, [{ id: '2', label: 'two' }])),
          k2: Option.none(),
        },
      },
      transitions: {
        Noop: Transition.make({
          state: ChildState,
          input: Schema.Struct({}),
          apply: () => [],
        }),
      },
    })
    const Parent = Machine.make({
      states: Machine.states({
        Idle: {},
        Active: { child: Child },
      }),
      start: ({ state }) => state.Idle(),
      transitions: ({ state, from }) => ({
        Enter: from(state.Idle).to(state.Active),
      }),
    })

    const entered = Result.getOrThrow(
      Machine.dispatch(Parent, Parent.states.Idle(), { _tag: 'Enter', input: {} }),
    )
    expect(Schema.is(Parent.stateSchema)(entered.state)).toBe(true)
    expect(entered.state._tag).toBe('Active')
    if (entered.state._tag !== 'Active') return

    const { child } = entered.state
    expect(Keyed.isKeyed(child.buckets['a'])).toBe(true)
    expect(Keyed.toArray(child.buckets['a']!)).toEqual([{ id: '1', label: 'one' }])
    expect(child.setsMap['a']).toBeInstanceOf(Set)
    expect([...child.setsMap['a']!].sort()).toEqual(['x', 'y'])
    expect(Option.isOption(child.optsMap['a'])).toBe(true)
    expect(child.optsMap['a']).toEqual(Option.some('hello'))
    expect(child.optsMap['b']).toEqual(Option.none())
    expect(Option.isSome(child.nestedOptKeyed['k1']!)).toBe(true)
    if (Option.isSome(child.nestedOptKeyed['k1']!)) {
      expect(Keyed.isKeyed(child.nestedOptKeyed['k1'].value)).toBe(true)
    }
    expect(child.nestedOptKeyed['k2']).toEqual(Option.none())
  })

  it('rebuilds whole-record Transition.step writes and refuses duplicate keys inside a Record value', () => {
    const State = Schema.Struct({
      buckets: Schema.Record(Schema.String, Items),
      setsMap: Schema.Record(Schema.String, Sets.of(Schema.String)),
      optsMap: Schema.Record(Schema.String, Schema.Option(Schema.String)),
    })

    const WriteWhole = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: () => [
        {
          _tag: 'WriteEquation' as const,
          target: ['buckets'],
          value: Expr.lit({ a: [{ id: '1', label: 'one' }] }),
        },
        {
          _tag: 'WriteEquation' as const,
          target: ['setsMap'],
          value: Expr.lit({ a: ['b', 'a', 'b'] }),
        },
        {
          _tag: 'WriteEquation' as const,
          target: ['optsMap'],
          value: Expr.lit({ a: 'hi', b: null }),
        },
      ],
    })
    const stepped = Result.getOrThrow(
      Transition.step(WriteWhole, { buckets: {}, setsMap: {}, optsMap: {} }, {}),
    )
    expect(Schema.is(State)(stepped.state)).toBe(true)
    expect(Keyed.isKeyed(stepped.state.buckets['a'])).toBe(true)
    expect(stepped.state.setsMap['a']).toBeInstanceOf(Set)
    expect([...stepped.state.setsMap['a']!].sort()).toEqual(['a', 'b'])
    expect(stepped.state.optsMap['a']).toEqual(Option.some('hi'))
    expect(stepped.state.optsMap['b']).toEqual(Option.none())

    // Duplicate key inside a Schema.Record entry must refuse with Evaluation(duplicate-key)
    const WriteDup = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: () => [
        {
          _tag: 'WriteEquation' as const,
          target: ['buckets'],
          value: Expr.lit({
            a: [
              { id: 'dup', label: '1' },
              { id: 'dup', label: '2' },
            ],
          }),
        },
      ],
    })
    const dup = Transition.step(WriteDup, { buckets: {}, setsMap: {}, optsMap: {} }, {})
    expect(Result.isFailure(dup)).toBe(true)
    if (Result.isFailure(dup)) {
      expect(dup.failure.why._tag).toBe('Evaluation')
      if (dup.failure.why._tag === 'Evaluation') {
        expect(dup.failure.why.refusal.reason).toBe('duplicate-key')
      }
    }

    // Hold plan for Schema.Record(String, Keyed) is not lowerable to fixed-field Holds
    const compiled = Option.getOrThrow(compileHoldPlan(State.ast, ['buckets']))
    expect(compiled.hasKeyedOrSet).toBe(true)
    expect(lowerablePlan(compiled.plan)).toBeUndefined()
  })

  it('respects declared property signatures alongside index signatures (StructWithRest)', () => {
    const Mixed = Schema.StructWithRest(
      Schema.Struct({
        title: Schema.String,
        primary: Items,
      }),
      [
        Schema.Record(
          Schema.TemplateLiteral(['opt_', Schema.String]),
          Schema.Option(Schema.String),
        ),
      ],
    )
    const State = Schema.Struct({ mixed: Mixed })
    const WriteMixed = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: () => [
        {
          _tag: 'WriteEquation' as const,
          target: ['mixed'],
          value: Expr.lit({
            title: 'plain-title',
            primary: [{ id: 'p1', label: 'first' }],
            opt_extra: 'wrapped',
            opt_empty: null,
          }),
        },
      ],
    })
    const res = Result.getOrThrow(
      Transition.step(WriteMixed, { mixed: { title: 'init', primary: Keyed.empty(Items) } }, {}),
    )
    // Declared `title: Schema.String` stays a plain string; `primary` becomes Keyed; dynamic keys become Option
    expect(res.state.mixed.title).toBe('plain-title')
    expect(Keyed.isKeyed(res.state.mixed.primary)).toBe(true)
    expect(res.state.mixed['opt_extra']).toEqual(Option.some('wrapped'))
    expect(res.state.mixed['opt_empty']).toEqual(Option.none())

    // StructWithRest mixing a lowerable Keyed property and a Keyed index signature is NOT lowerable
    const MixedKeyedRest = Schema.StructWithRest(Schema.Struct({ primary: Items }), [
      Schema.Record(Schema.TemplateLiteral(['rec_', Schema.String]), Items),
    ])
    const compiledMixed = Option.getOrThrow(compileHoldPlan(MixedKeyedRest.ast, []))
    expect(compiledMixed.hasKeyedOrSet).toBe(true)
    expect(lowerablePlan(compiledMixed.plan)).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// H10 & H11: Machine.make oneWriter refuses every second writer and nothing else.
// ---------------------------------------------------------------------------
describe('H10 & H11: Machine.make oneWriter precision and completeness', () => {
  const Row = Schema.Struct({ id: Schema.String, label: Schema.String })
  const Items = Arr.keyed(Row, r => r.id)
  const ListParentState = Schema.Struct({ items: Items })
  const RowMachine = Machine.make({
    state: Row,
    transitions: {
      Rename: Transition.make({
        state: Row,
        input: Schema.Struct({ label: Schema.String }),
        apply: ({ state, input }) => [Transition.set(state.label, input.label)],
      }),
    },
  })

  const ChildState = Schema.Struct({ count: Schema.Int })
  const ChildWithStart = Machine.make({
    state: ChildState,
    start: { count: 0 },
    transitions: {
      Inc: Transition.make({
        state: ChildState,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.add(state.count, 1)],
      }),
    },
  })
  const ChildNoStart = Machine.make({
    state: ChildState,
    transitions: {
      Inc: Transition.make({
        state: ChildState,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.add(state.count, 1)],
      }),
    },
  })
  const ParentState = Schema.Struct({
    child: ChildState,
    spare: Schema.NullOr(ChildState),
    other: Schema.Int,
  })

  it('H10: accepts append, insert, and move on a Machine.each list when new-row or key expressions use Expr.opaque', () => {
    const composed = Machine.compose({
      state: ListParentState,
      transitions: {
        AddOpaque: Transition.make({
          state: ListParentState,
          input: Schema.Struct({ id: Schema.String, raw: Schema.String }),
          apply: ({ state, input }) => [
            Transition.append(state.items, {
              id: input.id,
              label: Expr.opaque({ name: 'slug', reads: [input.raw] }, env => env.input.raw.trim()),
            }),
          ],
        }),
        InsertOpaque: Transition.make({
          state: ListParentState,
          input: Schema.Struct({ id: Schema.String, raw: Schema.String }),
          apply: ({ state, input }) => [
            Transition.insert(state.items, {
              id: input.id,
              label: Expr.opaque({ name: 'slug', reads: [input.raw] }, env => env.input.raw.trim()),
            }),
          ],
        }),
        MoveOpaque: Transition.make({
          state: ListParentState,
          input: Schema.Struct({ rawId: Schema.String }),
          apply: ({ state, input }) => [
            Transition.move(
              state.items,
              Expr.opaque({ name: 'normId', reads: [input.rawId] }, env => env.input.rawId.trim()),
              0,
            ),
          ],
        }),
        Clear: Transition.make({
          state: ListParentState,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.items, [])],
        }),
      },
      children: { Row: Machine.each(Path.from(ListParentState).items, RowMachine) },
    })

    const s0 = { items: Keyed.empty(Items) }
    const s1 = Result.getOrThrow(
      Machine.dispatch(composed, s0, { _tag: 'AddOpaque', input: { id: 'a', raw: '  hello  ' } }),
    )
    expect(Keyed.toArray(s1.state.items)).toEqual([{ id: 'a', label: 'hello' }])

    const s2 = Result.getOrThrow(
      Machine.dispatch(composed, s1.state, {
        _tag: 'InsertOpaque',
        input: { id: 'b', raw: '  world ' },
      }),
    )
    expect(Keyed.toArray(s2.state.items)).toEqual([
      { id: 'a', label: 'hello' },
      { id: 'b', label: 'world' },
    ])

    const s3 = Result.getOrThrow(
      Machine.dispatch(composed, s2.state, { _tag: 'MoveOpaque', input: { rawId: ' b ' } }),
    )
    expect(Keyed.toArray(s3.state.items).map(r => r.id)).toEqual(['b', 'a'])

    const s4 = Result.getOrThrow(Machine.dispatch(composed, s3.state, { _tag: 'Clear', input: {} }))
    expect(Keyed.toArray(s4.state.items)).toEqual([])
  })

  it('H11(1): refuses whole-child writes at place.at (set, opaque, root lift, ancestor overwrite) while allowing reset to child.start and clearing nullable child', () => {
    // 1a. Transition.set(state.child, { count: 999 }) — not Child.start
    expect(() =>
      Machine.compose({
        state: ParentState,
        transitions: {
          SetWholeChild: Transition.make({
            state: ParentState,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.child, { count: 999 })],
          }),
        },
        children: { C: Machine.lift(Path.from(ParentState).child, ChildWithStart) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 1b. Transition.opaque writing state.child whole
    expect(() =>
      Machine.compose({
        state: ParentState,
        transitions: {
          OpaqueWholeChild: Transition.opaque({
            name: 'OpaqueWholeChild',
            state: ParentState,
            input: Schema.Struct({}),
            reads: ({ state }) => [state.child],
            writes: ({ state }) => [state.child],
            run: state => ({ ...state, child: { count: 999 } }),
          }),
        },
        children: { C: Machine.lift(Path.from(ParentState).child, ChildWithStart) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 1c. Root lift [] + Transition.set(state, { count: 999 })
    expect(() =>
      Machine.compose({
        state: ChildState,
        transitions: {
          OverwriteRoot: Transition.make({
            state: ChildState,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state, { count: 999 })],
          }),
        },
        children: { C: Machine.lift(Path.from(ChildState), ChildWithStart) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 1d. Child with no start cannot be overwritten with any concrete value
    expect(() =>
      Machine.compose({
        state: ParentState,
        transitions: {
          SetNoStartChild: Transition.make({
            state: ParentState,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.child, { count: 0 })],
          }),
        },
        children: { C: Machine.lift(Path.from(ParentState).child, ChildNoStart) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 1e. Non-opaque ancestor write overwriting child with non-start value is refused
    expect(() =>
      Machine.compose({
        state: ParentState,
        transitions: {
          OverwriteAncestor: Transition.make({
            state: ParentState,
            input: Schema.Struct({}),
            apply: ({ state }) => [
              Transition.set(state, { child: { count: 999 }, spare: null, other: 1 }),
            ],
          }),
        },
        children: { C: Machine.lift(Path.from(ParentState).child, ChildWithStart) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // Authorized whole-child operations are still accepted: reset to ChildWithStart.start, clear nullable spare to null, keep state.child
    expect(() =>
      Machine.compose({
        state: ParentState,
        transitions: {
          ResetChild: Transition.make({
            state: ParentState,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.child, { count: 0 })],
          }),
          ClearSpare: Transition.make({
            state: ParentState,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.spare, null)],
          }),
        },
        children: {
          C: Machine.lift(Path.from(ParentState).child, ChildWithStart),
          S: Machine.lift(Path.from(ParentState).spare, ChildNoStart),
        },
      }),
    ).not.toThrow()
  })

  it('H11(2): refuses wholesale replacement of a Machine.each list (input, literal, opaque, branched)', () => {
    // 2a. Transition.set(state.items, input.items)
    expect(() =>
      Machine.compose({
        state: ListParentState,
        transitions: {
          OverwriteFromInput: Transition.make({
            state: ListParentState,
            input: Schema.Struct({ items: Items }),
            apply: ({ state, input }) => [Transition.set(state.items, input.items)],
          }),
        },
        children: { Row: Machine.each(Path.from(ListParentState).items, RowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 2b. Transition.set(state.items, [{ id: '1', label: 'hacked' }])
    expect(() =>
      Machine.compose({
        state: ListParentState,
        transitions: {
          OverwriteLiteral: Transition.make({
            state: ListParentState,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.items, [{ id: '1', label: 'hacked' }])],
          }),
        },
        children: { Row: Machine.each(Path.from(ListParentState).items, RowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 2c. Transition.opaque writing state.items
    expect(() =>
      Machine.compose({
        state: ListParentState,
        transitions: {
          OpaqueItems: Transition.opaque({
            name: 'OpaqueItems',
            state: ListParentState,
            input: Schema.Struct({}),
            reads: ({ state }) => [state.items],
            writes: ({ state }) => [state.items],
            run: s => s,
          }),
        },
        children: { Row: Machine.each(Path.from(ListParentState).items, RowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 2d. Conditional branch replacing list with input.items
    expect(() =>
      Machine.compose({
        state: ListParentState,
        transitions: {
          BranchedOverwrite: Transition.make({
            state: ListParentState,
            input: Schema.Struct({ items: Items }),
            apply: ({ state, input }) => [
              Transition.set(
                state.items,
                Expr.when(true, { then: input.items, else: state.items }),
              ),
            ],
          }),
        },
        children: { Row: Machine.each(Path.from(ListParentState).items, RowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)
  })

  it('H11(3): refuses unscoped re-attachment of a state-scoped child while allowing the same child in disjoint states', () => {
    const statesParent = Machine.make({
      states: Machine.states({
        Idle: { child: ChildState },
        Active: { child: ChildWithStart },
      }),
      transitions: () => ({}),
    })

    expect(() =>
      Machine.attach(
        statesParent,
        'Unscoped',
        Machine.lift(
          Path.make<typeof statesParent.stateSchema.Type, typeof ChildState.Type>(['child']),
          ChildWithStart,
        ),
      ),
    ).toThrow(/one part has one writer/)

    // Placing children in two disjoint states at the same field name remains allowed
    const SecondChild = Machine.make({
      state: ChildState,
      start: { count: 0 },
      transitions: {
        Dec: Transition.make({
          state: ChildState,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.add(state.count, -1)],
        }),
      },
    })
    expect(() =>
      Machine.make({
        states: Machine.states({
          First: { child: ChildWithStart },
          Second: { child: SecondChild },
        }),
        start: ({ state }) => state.First(),
        transitions: ({ state, from }) => ({
          Swap: from(state.First).to(state.Second),
        }),
      }),
    ).not.toThrow()
  })
})
