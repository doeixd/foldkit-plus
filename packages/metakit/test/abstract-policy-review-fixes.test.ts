import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Eq,
  Expr,
  Node,
  Opt,
  Ord,
  Path,
  Rec,
  Sets,
  Transition,
  Verdict,
} from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Domain from '@doeixd/metakit/domain'
import * as Policy from '@doeixd/metakit/policy'
import { isDistinctSetExpr } from '../src/abstract/readers.js'
import { checkTransitionGaps, resultFit, ResultFit } from '../src/abstract/stepCheck.js'
import { makeOp } from '../src/ops/rec.js'
import { ownTransition } from '../src/transitionMade.js'

const Principal = Schema.Struct({ role: Schema.Literals(['user', 'admin']) })

describe('Policy H1: string Schema checks require NUL-free Text.schema before lowering', () => {
  const checks = [
    ['isStartingWith', Schema.isStartingWith('a'), 'a\u0000'],
    ['isEndingWith', Schema.isEndingWith('z'), '\u0000z'],
    ['isIncluding', Schema.isIncluding('x'), 'x\u0000'],
    ['isMinCodePoints', Schema.isMinCodePoints(1), 'a\u0000'],
    ['isMaxCodePoints', Schema.isMaxCodePoints(5), 'a\u0000'],
    ['isBetweenCodePoints', Schema.isBetweenCodePoints(1, 5), 'a\u0000'],
  ] as const

  for (const [name, check, sample] of checks) {
    it(`does not prove Eq.is(row.s, row.s) on Schema.String.check(${name})`, () => {
      const Row = Schema.Struct({ s: Schema.String.check(check) })
      expect(Schema.is(Row)({ s: sample })).toBe(true)

      const policy = Policy.make({
        row: Row,
        principal: Principal,
        rules: ({ row }) => ({
          always: Expr.lit(true),
          eqSelf: Eq.is(row.s, row.s),
        }),
      })

      expect(
        Policy.allow(policy, policy.rules.always, {
          row: { s: sample },
          principal: { role: 'user' },
        }),
      ).toBe(true)
      expect(
        Policy.allow(policy, policy.rules.eqSelf, {
          row: { s: sample },
          principal: { role: 'user' },
        }),
      ).toBe(false)
      expect(
        Verdict.isTrue(Policy.checkImplication(policy, policy.rules.always, policy.rules.eqSelf)),
      ).toBe(false)
    })
  }

  it('still proves Eq.is(row.s, row.s) on Domain.Text.schema.check(isStartingWith)', () => {
    const Row = Schema.Struct({ s: Domain.Text.schema.check(Schema.isStartingWith('a')) })
    const policy = Policy.make({
      row: Row,
      principal: Principal,
      rules: ({ row }) => ({
        always: Expr.lit(true),
        eqSelf: Eq.is(row.s, row.s),
      }),
    })
    expect(
      Verdict.isTrue(Policy.checkImplication(policy, policy.rules.always, policy.rules.eqSelf)),
    ).toBe(true)
  })
})

describe('Abstract.checkTransition H1: fitsAt struct copy enforces optionalKey/optional root absence', () => {
  const Box = Schema.Struct({ x: Schema.NullOr(Schema.Int) })

  // A null written onto an optional key stores its absence, held or not (row 288): the copy fits.
  it('proves True for optionalKey(Box) <- optionalKey(Box) without absence guard', () => {
    const State = Schema.Struct({ box: Schema.optionalKey(Box) })
    const Input = Schema.Struct({ box: Schema.optionalKey(Box) })
    const t = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.box, input.box)],
    })
    expect(Transition.run(t, { box: { x: 1 } }, {})).toEqual(Result.succeed({}))
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(true)
  })

  it('proves True for optional(Box) <- optional(Box) without absence guard', () => {
    const State = Schema.Struct({ box: Schema.optional(Box) })
    const Input = Schema.Struct({ box: Schema.optional(Box) })
    const t = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.box, input.box)],
    })
    expect(Transition.run(t, { box: { x: 1 } }, {})).toEqual(Result.succeed({}))
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(true)
  })

  it('does not prove True for a required Box <- NullOr(Box): the root holds no absence', () => {
    const State = Schema.Struct({ box: Box })
    const Input = Schema.Struct({ box: Schema.NullOr(Box) })
    const t = Transition.make({
      state: State,
      input: Input,
      // @ts-expect-error a nullable source onto a field that takes no null
      apply: ({ state, input }) => [Transition.set(state.box, input.box)],
    })
    expect(Result.isFailure(Transition.step(t, { box: { x: 1 } }, { box: null }))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(false)
  })

  it('proves True for optional(Box) <- NullOr(Box), keeping an undefined held', () => {
    const State = Schema.Struct({ box: Schema.optional(Box) })
    const Input = Schema.Struct({ box: Schema.NullOr(Box) })
    const t = Transition.make({
      state: State,
      input: Input,
      when: ({ state }) => Opt.isNone(state.box),
      apply: ({ state, input }) => [Transition.set(state.box, input.box)],
    })
    expect(Transition.run(t, { box: undefined }, { box: null })).toEqual(
      Result.succeed({ box: undefined }),
    )
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(true)
  })

  it('proves True for optionalKey(Box) <- optionalKey(Box) when Opt.isNone(state.box)', () => {
    const State = Schema.Struct({ box: Schema.optionalKey(Box) })
    const Input = Schema.Struct({ box: Schema.optionalKey(Box) })
    const t = Transition.make({
      state: State,
      input: Input,
      when: ({ state }) => Opt.isNone(state.box),
      apply: ({ state, input }) => [Transition.set(state.box, input.box)],
    })
    expect(Result.isSuccess(Transition.step(t, {}, {}))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(true)
  })
})

describe('Abstract.checkTransition H2: fitsAt struct copy does not skip nested empty structs', () => {
  it('does not prove True when nested empty struct is overwritten by a number', () => {
    const State = Schema.Struct({
      box: Schema.Struct({ a: Schema.Finite, empty: Schema.Struct({}) }),
    })
    const Input = Schema.Struct({
      box: Schema.Struct({ a: Schema.Finite, empty: Schema.Finite }),
    })
    const t = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.box, input.box)],
    })
    expect(
      Result.isFailure(
        Transition.step(t, { box: { a: 1, empty: {} } }, { box: { a: 2, empty: 42 } }),
      ),
    ).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(false)
  })
})

describe('Abstract.checkTransition H3 & H4: recordFits required fields and rec.make field specs', () => {
  it('H3: does not match a union member missing a required non-literal field', () => {
    const A = Schema.Struct({
      x: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      y: Schema.String,
    })
    const B = Schema.Struct({ x: Schema.Int.check(Schema.isLessThanOrEqualTo(-1)) })
    const State = Schema.Struct({ u: Schema.Union([A, B]) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.u, Rec.make(B, { x: Expr.lit(5) }))],
    })
    expect(Result.isFailure(Transition.step(t, { u: { x: -1 } }, {}))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(false)
  })

  it('H4: a null in a rec.make of an optional key is stored as null at a NullOr target', () => {
    const Source = Schema.Struct({ x: Schema.optionalKey(Schema.Finite) })
    const Target = Schema.Struct({ x: Schema.NullOr(Schema.Finite) })
    const State = Schema.Struct({ box: Target })
    const Input = Schema.Struct({ n: Schema.NullOr(Schema.Finite) })
    const t = Transition.make({
      state: State,
      input: Input,
      // @ts-expect-error deliberate optionalKey -> NullOr record write
      apply: ({ state, input }) => [Transition.set(state.box, Rec.make(Source, { x: input.n }))],
    })
    expect(Result.getOrThrow(Transition.step(t, { box: { x: 1 } }, { n: null })).state).toEqual({
      box: { x: null },
    })
  })

  it('H4: the value in a rec.make of an Option field is stored as it is at an Int target', () => {
    const Source = Schema.Struct({ x: Schema.Option(Schema.Int) })
    const Target = Schema.Struct({ x: Schema.Int })
    const State = Schema.Struct({ box: Target })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      // @ts-expect-error deliberate Option -> Int record write
      apply: ({ state }) => [Transition.set(state.box, Rec.make(Source, { x: Expr.lit(1) }))],
    })
    expect(Result.getOrThrow(Transition.step(t, { box: { x: 0 } }, {})).state).toEqual({
      box: { x: 1 },
    })
  })

  it('H4: a null in a rec.make of an Option field is refused at a Finite target, and never proved', () => {
    const Source = Schema.Struct({ x: Schema.Option(Schema.NullOr(Schema.Finite)) })
    const State = Schema.Struct({ box: Schema.Struct({ x: Schema.Finite }) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      // @ts-expect-error deliberate Option -> Finite record write
      apply: ({ state }) => [Transition.set(state.box, Rec.make(Source, { x: null }))],
    })
    expect(Result.isFailure(Transition.step(t, { box: { x: 0 } }, {}))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(false)
  })

  it('H4: a value that may be null fits a field that holds nothing in some way, and no other', () => {
    const Input = Schema.Struct({ n: Schema.NullOr(Schema.Int) })
    const Source = Schema.Struct({ x: Schema.NullOr(Schema.Int) })
    const proved = <X extends Schema.Codec<unknown, unknown>>(x: X) => {
      const State = Schema.Struct({ box: Schema.Struct({ x }) })
      const t = Transition.make({
        state: State,
        input: Input,
        // @ts-expect-error a record made by another Schema
        apply: ({ state, input }) => [Transition.set(state.box, Rec.make(Source, { x: input.n }))],
      })
      return Verdict.isTrue(Abstract.checkTransition(State, t))
    }
    expect(proved(Schema.NullOr(Schema.Int))).toBe(true)
    expect(proved(Schema.Option(Schema.Int))).toBe(true)
    expect(proved(Schema.optionalKey(Schema.Int))).toBe(true)
    expect(proved(Schema.Int)).toBe(false)
  })

  it('H4: a decoded rec.make is stored by the Schema of its target', async () => {
    const State = Schema.Struct({ box: Schema.Struct({ x: Schema.NullOr(Schema.Finite) }) })
    const Input = Schema.Struct({ n: Schema.NullOr(Schema.Finite) })
    const { input } = Path.forEnv({ input: Input })
    const flagged = Expr.fromNode<{ readonly input: typeof Input.Type }, unknown>(
      Node.Call({
        op: makeOp,
        args: [Node.Lit({ value: ['x'] }), Path.nodeOf(input.n)],
      }),
    )
    const wire = await Effect.runPromise(Artifact.encodeExpr(flagged))
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(JSON.parse(JSON.stringify(wire)), {
        env: { input: Input },
        result: Schema.Unknown,
      }),
    )
    const t = Transition.make({
      state: State,
      input: Input,
      // @ts-expect-error deliberate unknown -> struct write
      apply: ({ state }) => [Transition.set(state.box, decoded)],
    })
    expect(Result.getOrThrow(Transition.step(t, { box: { x: 1 } }, { n: null })).state).toEqual({
      box: { x: null },
    })
  })

  it('H4: the list in a rec.make of a set field is stored as a list at an Array target', () => {
    const Source = Schema.Struct({ tags: Sets.of(Schema.String) })
    const Target = Schema.Struct({ tags: Schema.Array(Schema.String) })
    const State = Schema.Struct({ box: Target })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.box, Rec.make(Source, { tags: Expr.lit(['a']) })),
      ],
    })
    expect(Result.getOrThrow(Transition.step(t, { box: { tags: [] } }, {})).state).toEqual({
      box: { tags: ['a'] },
    })
  })
})

describe('Abstract.checkTransition H5: directOption preserves wrapper checks', () => {
  it('does not prove True when writing null to Schema.Option(Finite).check(isSome)', () => {
    const SomeOnly = Schema.Option(Schema.Finite).check(
      Schema.makeFilter(opt => Option.isSome(opt), { title: 'mustBeSome' }),
    )
    const State = Schema.Struct({ opt: SomeOnly })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.opt, Expr.lit(null))],
    })
    expect(Result.isFailure(Transition.step(t, { opt: Option.some(1) }, {}))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(false)
  })

  it('does not prove True when writing nullable path to Schema.OptionFromNullOr(Finite).check(isSome)', () => {
    const SomeOnly = Schema.OptionFromNullOr(Schema.Finite).check(
      Schema.makeFilter(opt => Option.isSome(opt), { title: 'mustBeSome' }),
    )
    const State = Schema.Struct({ opt: SomeOnly })
    const Input = Schema.Struct({ n: Schema.NullOr(Schema.Finite) })
    const t = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.opt, input.n)],
    })
    expect(Result.isFailure(Transition.step(t, { opt: Option.some(1) }, { n: null }))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(false)
  })

  it('does not prove True when writing non-null path to Schema.Option(Finite).check(custom)', () => {
    const NeverAccept = Schema.Option(Schema.Finite).check(
      Schema.makeFilter(opt => Option.isSome(opt) && opt.value > 100, { title: 'over100' }),
    )
    const State = Schema.Struct({ opt: NeverAccept })
    const Input = Schema.Struct({ n: Schema.Finite })
    const t = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.opt, input.n)],
    })
    expect(Result.isFailure(Transition.step(t, { opt: Option.some(200) }, { n: 1 }))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(false)
  })
})

describe('Abstract.checkTransition H6: set distinctness after text normalization', () => {
  it('distinguishes a second code point from a second spelling of the replacement character', () => {
    const distinct = (last: string) =>
      isDistinctSetExpr(Node.Lit({ value: ['\ud800', last] }), () => false)
    expect(distinct('\ud801')).toBe(false)
    expect(distinct('\ufffe')).toBe(true)
  })

  it('does not prove True when lone surrogates collapse below set count invariant', () => {
    const State = Schema.Struct({ tags: Sets.of(Schema.String) }).pipe(
      Expr.refine($ => Ord.gte(Arr.count($.tags), 2), { message: 'at least 2 tags' }),
    )
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.tags, Expr.lit(['\ud800', '\ud801']))],
    })
    expect(Result.isFailure(Transition.step(t, { tags: new Set(['a', 'b']) }, {}))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(false)
  })
})

describe('Abstract.checkTransition H7 & H8: fits(Lit) on optional(Option) and optional null write', () => {
  it.each([
    ['Some(1)', Option.some(1), true],
    ['None', Option.none(), true],
    ["Some('a')", Option.some('a'), false],
  ])('H7: answers as the step does for a literal that is %s itself', (_, value, stored) => {
    const State = Schema.Struct({ x: Schema.Option(Schema.Number) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.x, Expr.fromNode<unknown, number>(Node.Lit({ value }))),
      ],
    })
    const stepped = Transition.step(t, { x: Option.some(5) }, {})
    const verdict = Abstract.checkTransition(State, t)
    if (stored) {
      expect(Result.getOrThrow(stepped).state).toEqual({ x: value })
      expect(Verdict.isTrue(verdict)).toBe(true)
    } else {
      expect(Result.isFailure(stepped)).toBe(true)
      expect(Verdict.isFalse(verdict)).toBe(true)
    }
  })

  it('H7: proves True for valid literal write to optionalKey(Option(Finite))', () => {
    const State = Schema.Struct({ opt: Schema.optionalKey(Schema.Option(Schema.Finite)) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.opt, Expr.lit(5))],
    })
    expect(Result.isSuccess(Transition.step(t, { opt: Option.none() }, {}))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(true)
  })

  it('H7: proves True for valid literal write to optional(Option(Finite))', () => {
    const State = Schema.Struct({ opt: Schema.optional(Schema.Option(Schema.Finite)) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.opt, Expr.lit(5))],
    })
    expect(Result.isSuccess(Transition.step(t, {}, {}))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(true)
  })

  it('H8: does not return False when writing null to optional(Finite) while Opt.isNone(state.x)', () => {
    const State = Schema.Struct({ x: Schema.optional(Schema.Finite) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Opt.isNone(state.x),
      apply: ({ state }) => [Transition.set(state.x, Expr.lit(null))],
    })
    expect(Result.isSuccess(Transition.step(t, {}, {}))).toBe(true)
    expect(Verdict.isFalse(Abstract.checkTransition(State, t))).toBe(false)
  })
})

describe('Abstract.checkTransition H9: fits(Match) with known-null or nullable scrutinee', () => {
  it('proves True when scrutinee is known null and acceptsNull is true', () => {
    const State = Schema.Struct({ n: Schema.NullOr(Schema.Int) })
    const Input = Schema.Struct({ tag: Schema.NullOr(Schema.Literals(['a', 'b'])) })
    const t = Transition.make({
      state: State,
      input: Input,
      when: ({ input }) => Opt.isNone(input.tag),
      apply: ({ state, input }) => [
        Transition.set(
          state.n,
          // @ts-expect-error deliberate invalid arm literals under unreachable arms
          Expr.match(input.tag, { a: Expr.lit('bad1'), b: Expr.lit('bad2') }),
        ),
      ],
    })
    expect(Result.isSuccess(Transition.step(t, { n: 0 }, { tag: null }))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(State, t))).toBe(true)
  })

  it('does not return False when scrutinee may be null and acceptsNull is true', () => {
    const State = Schema.Struct({ n: Schema.NullOr(Schema.Int) })
    const Input = Schema.Struct({ tag: Schema.NullOr(Schema.Literals(['a', 'b'])) })
    const t = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [
        Transition.set(
          state.n,
          // @ts-expect-error deliberate invalid arm literals
          Expr.match(input.tag, { a: Expr.lit('bad1'), b: Expr.lit('bad2') }),
        ),
      ],
    })
    expect(Result.isSuccess(Transition.step(t, { n: 0 }, { tag: null }))).toBe(true)
    expect(Verdict.isFalse(Abstract.checkTransition(State, t))).toBe(false)
  })
})

describe('Shared fits.ts non-number type-mismatch gap when !acceptsNull && !hasValue', () => {
  it('records a Gap in resultFit for NullOr(Int) returned into Boolean, String, and Struct', () => {
    const Params = Schema.Struct({ x: Schema.NullOr(Schema.Int) })
    const { params } = Path.from(Schema.Struct({ params: Params }))

    expect(ResultFit.$is('Gap')(resultFit(Params, [], Path.nodeOf(params.x), Schema.Boolean))).toBe(
      true,
    )
    expect(ResultFit.$is('Gap')(resultFit(Params, [], Path.nodeOf(params.x), Schema.String))).toBe(
      true,
    )
    expect(
      ResultFit.$is('Gap')(
        resultFit(Params, [], Path.nodeOf(params.x), Schema.Struct({ a: Schema.Int })),
      ),
    ).toBe(true)
  })

  it('records a Gap in resultFit for Sets.include returned into Boolean or String', () => {
    const Params = Schema.Struct({ tags: Schema.NullOr(Sets.of(Schema.String)) })
    const { params } = Path.from(Schema.Struct({ params: Params }))
    const expr = Sets.include(params.tags, 'a')

    expect(ResultFit.$is('Gap')(resultFit(Params, [], Path.nodeOf(expr), Schema.Boolean))).toBe(
      true,
    )
    expect(ResultFit.$is('Gap')(resultFit(Params, [], Path.nodeOf(expr), Schema.String))).toBe(true)
  })

  it('records a gap in checkTransitionGaps for NullOr(Int) written to Boolean', () => {
    const State = Schema.Struct({ ok: Schema.Boolean })
    const Input = Schema.Struct({ x: Schema.NullOr(Schema.Int) })
    const t = Transition.make({
      state: State,
      input: Input,
      // @ts-expect-error deliberate NullOr(Int) -> Boolean write
      apply: ({ state, input }) => [Transition.set(state.ok, input.x)],
    })
    const { gaps } = checkTransitionGaps(State, ownTransition(t))
    expect(gaps.length).toBeGreaterThan(0)
  })

  it('still returns Solve for matching nullable type NullOr(Boolean) -> Boolean', () => {
    const Params = Schema.Struct({ b: Schema.NullOr(Schema.Boolean) })
    const { params } = Path.from(Schema.Struct({ params: Params }))
    expect(
      ResultFit.$is('Solve')(resultFit(Params, [], Path.nodeOf(params.b), Schema.Boolean)),
    ).toBe(true)
  })
})
