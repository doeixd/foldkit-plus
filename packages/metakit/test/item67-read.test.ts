/**
 * W12 item 67 phase 0, the read half and one equality: the reproductions of
 * the issues where a reader reads a stored value by a path other than the
 * plan's read, or compares with an equality other than the one kernel (phases
 * 2 to 4).
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Num, Opt, Path, Rec, Sets, Str, Transition } from '@doeixd/metakit'
import { call, coreOps } from '@doeixd/metakit/build'
import { covers } from '@doeixd/metakit/abstract'
import { Text } from '@doeixd/metakit/domain'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Keyed from '@doeixd/metakit/keyed'
import {
  abstractOutcome,
  agrees,
  compiledOutcome,
  declined,
  lawCase,
  judgeOutcome,
  referenceOutcome,
  refused,
  residualOutcome,
  stillBroken,
  value,
} from './support/holdLaw.js'

describe('W12 item 67: the read half and one equality', () => {
  it('#788: a record is compared by the fields its Schema declares', () => {
    const S = Schema.Struct({ a: Schema.Struct({ x: Schema.Int }) })
    const goal = Eq.is(Path.from(S).a, Path.from(S).a)
    const env = { a: { x: 1, y: NaN } }
    expect(Schema.is(S)(env)).toBe(true)
    const want = referenceOutcome(goal, env)
    expect(want).toEqual(value(true))
    // No reader folds reflexivity over a record: each declines or keeps the comparison.
    expect(abstractOutcome(S, goal).kind).toBe('declined')
    expect(judgeOutcome(goal, {}).kind).toBe('declined')
    expect(residualOutcome(goal, {}, env)).toEqual(want)
    // A scalar read is still folded: its Schema shows it comparable.
    const n = Path.from(Schema.Struct({ n: Schema.Int })).n
    expect(judgeOutcome(Eq.is(n, n), {})).toEqual(value(true))
  })

  it('#789: the compiled equality reads an Option field as evaluation does', () => {
    const R = Schema.Struct({ n: Schema.Option(Schema.Number) })
    const p = Path.from(Schema.Struct({ a: R }))
    const goal = Eq.is(p.a, Rec.make(R, { n: 1 }))
    const some = { a: { n: Option.some(1) } }
    expect(referenceOutcome(goal, some)).toEqual(value(true))
    expect(compiledOutcome(goal, some)).toEqual(value(true))
    const none = { a: { n: Option.none() } }
    expect(referenceOutcome(goal, none)).toEqual(value(false))
    expect(compiledOutcome(goal, none)).toEqual(value(false))
    const nan = { a: { n: Option.some(NaN) } }
    // The issue's second case, a NaN inside the Some, now refuses alike.
    expect(referenceOutcome(goal, nan)).toEqual({ kind: 'refused', reason: 'non-finite' })
    expect(compiledOutcome(goal, nan)).toEqual(referenceOutcome(goal, nan))
  })

  it('#793: an admitted Option.none at a struct place is not read as present', () => {
    const S = Schema.Struct({ x: Schema.Struct({}) })
    const env = { x: Option.none() }
    const goal = Opt.isSome(Path.from(S).x)
    expect(Schema.is(S)(env)).toBe(true)
    // The declared form decides (rule 30): an Option where the Schema declares a record is refused.
    const want = referenceOutcome(goal, env)
    expect(want).toEqual({ kind: 'refused', reason: 'unsupported' })
    expect(compiledOutcome(goal, env)).toEqual(want)
    expect(residualOutcome(goal, {}, env)).toEqual(want)
    const inside = { x: {} }
    expect(referenceOutcome(goal, inside)).toEqual(value(true))
    expect(compiledOutcome(goal, inside)).toEqual(value(true))
    // The checker proves presence over declared records. Only its claim is restricted.
    expect(covers(S)(env)).toBe(false)
    expect(covers(S)(inside)).toBe(true)
    expect(abstractOutcome(S, goal)).toEqual(value(true))
    const readAt = (input: typeof S.Type) => {
      const draw = lawCase({
        family: 'undeclaredOption',
        schema: S,
        expr: goal,
        env: input,
        known: [{}, {}, input],
      })
      return draw.at(draw.node)
    }
    const outside = readAt(env)
    expect(outside.got('abstract')).toEqual(declined('outside the domain of an answer'))
    expect(outside.got('judge over everything')).toEqual({ kind: 'notTrue' })
    expect(readAt(inside).got('abstract')).toEqual(value(true))
  })

  it('a prefixed or lifted read keeps how each position of the child reads (#852)', () => {
    const Child = Schema.Struct({ x: Schema.Struct({}), k: Schema.Int })
    const x = Path.from(Child).x
    const node = Path.nodeOf(x)
    const prefixed = Node.inSlice(node, ['outer'])
    expect(Node.$is('Path')(prefixed) ? prefixed.forms : undefined).toEqual({
      positions: ['storage', ...node.forms.positions],
      terminal: 'declared',
    })
    expect(
      referenceOutcome(Expr.fromNode(prefixed), { outer: { x: Option.none(), k: 0 } }),
    ).toEqual({ kind: 'refused', reason: 'unsupported' })
    // A lifted step reads the child's place as the child's Schema declares it.
    const Outer = Schema.Struct({ child: Child })
    const bump = Transition.make({
      state: Child,
      input: Schema.Struct({}),
      when: $ => Opt.isSome($.state.x),
      apply: $ => [Transition.set($.state.k, 1)],
    })
    const lifted = Transition.lift(Path.from(Outer).child, bump)
    // (Read as a guard here: a step first copies its state by the Schema, which this case is not about.)
    const env = { state: { child: { x: Option.none(), k: 0 } }, input: {}, supplied: {} }
    expect(referenceOutcome(lifted.when, env)).toEqual({ kind: 'refused', reason: 'unsupported' })
  })

  it('a read put under a place reads that place as the Schema outside stores it (#852, 72faaf23c)', () => {
    // The child reads text; the place outside holds it in an Option, which the read opens.
    const NonEmpty = Schema.String.pipe(Expr.refine($ => Num.gt(Str.len($), 0)))
    const User = Schema.Struct({ nickname: Schema.Option(NonEmpty) })
    const rules = Expr.rulesOf(User)
    expect(rules.map(rule => rule.at)).toEqual([['nickname']])
    const rule = rules[0]!.expr
    expect(referenceOutcome(rule, { nickname: Option.none() })).toEqual(value(true))
    expect(referenceOutcome(rule, { nickname: Option.some('ada') })).toEqual(value(true))
    expect(referenceOutcome(rule, { nickname: Option.some('') })).toEqual(value(false))
    // A lifted read with no Schema of its own reads the place as the path it is lifted along does.
    const S = Schema.Struct({ x: Schema.Struct({}) })
    const lifted = Expr.lift(Path.from(S).x, Opt.isSome(Path.of<{}>()))
    expect(referenceOutcome(lifted, { x: Option.none() })).toEqual(refused('unsupported'))
  })

  it("a built-in check's rule reads its place as the Schema outside stores it (4ddb1ec3f)", () => {
    // The check sits on the Int inside the Option; the place holds the Option, which the read opens.
    const Score = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
    for (const field of [Schema.Option(Score), Schema.OptionFromNullOr(Score)]) {
      const rules = Expr.rulesOf(Schema.Struct({ score: field }))
      expect(rules.map(rule => rule.at)).toEqual([['score'], ['score']])
      const outcomes = (score: Option.Option<number>) =>
        rules.map(({ expr }) => referenceOutcome(expr, { score }))
      expect(outcomes(Option.none())).toEqual([value(true), value(true)])
      expect(outcomes(Option.some(50))).toEqual([value(true), value(true)])
      expect(outcomes(Option.some(-1))).toEqual([value(false), value(true)])
      expect(outcomes(Option.some(101))).toEqual([value(true), value(false)])
    }
  })

  it("#794: residualizing Arr.with's list keeps its element the list a set is read as", () => {
    const S = Schema.Struct({ xs: Schema.Array(Sets.of(Schema.Int)), x: Schema.Array(Schema.Int) })
    const p = Path.from(S)
    const goal = Eq.is(Arr.count(Arr.at(Arr.with(p.xs, 0, p.x), 0)), 2)
    const env = { xs: [new Set([3])], x: [2, 1, 2] }
    const want = referenceOutcome(goal, env)
    expect(want).toEqual(value(true))
    expect(residualOutcome(goal, { x: env.x }, env)).toEqual(want)
    expect(residualOutcome(goal, { xs: env.xs }, env)).toEqual(want)
  })

  it("#797: a text check's rule refuses or is unread where its subject may be ill-formed", () => {
    const S = Schema.Struct({ s: Text.schema.check(Schema.isStartingWith('�')) })
    const env = { s: '\uD800' }
    expect(Schema.is(Text.schema)(env.s)).toBe(true)
    expect(Schema.is(S)(env)).toBe(false)
    const { rules } = Expr.rulesOfExact(S)
    stillBroken(
      797,
      'no rule read from the Schema holds where the Schema refuses',
      rules.every(rule => !agrees(value(true), referenceOutcome(rule.expr, env))),
    )
  })

  it('#803: a fold body reads the root list it folds', () => {
    const xs = Path.from(Schema.Array(Schema.Int))
    const env = [2, 4]
    // Every element sees the root [2, 4], so the body is true.
    const goal = Arr.any(xs, () => Eq.is(xs, [2, 4]))
    expect(referenceOutcome(goal, env)).toEqual(value(true))
    expect(compiledOutcome(goal, env)).toEqual(value(true))
    expect(residualOutcome(goal, env, env)).toEqual(value(true))
    const nested = Arr.sum(xs, () => Arr.count(xs))
    expect(referenceOutcome(nested, env)).toEqual(value(4))
    expect(residualOutcome(nested, env, env)).toEqual(value(4))
    // A record root read whole inside a fold is the root, not the fold's scope.
    const R = Schema.Struct({ ns: Schema.Array(Schema.Int) })
    const r = Path.from(R)
    const whole = Arr.every(r.ns, () => Eq.is(r, { ns: [1] }))
    expect(referenceOutcome(whole, { ns: [1] })).toEqual(value(true))
    expect(compiledOutcome(whole, { ns: [1] })).toEqual(value(true))
  })

  it('#804: a partial keyed list under Option.some is not counted as complete', () => {
    const L = Arr.keyed(Schema.Struct({ id: Schema.Int }), r => r.id)
    const xs = Keyed.partial(L, [{ id: 1 }])
    const p = Path.from(Schema.Struct({ a: L, b: Schema.Option(L) }))
    const env = { a: xs, b: Option.some(xs) }
    const bare = referenceOutcome(Arr.count(p.a), env)
    expect(bare).toEqual({ kind: 'refused', reason: 'unsupported' })
    expect(referenceOutcome(Arr.count(p.b), env)).toEqual(bare)
    expect(compiledOutcome(Arr.count(p.b), env).kind).not.toBe('value')
    expect(referenceOutcome(Arr.count(p.b), { ...env, b: Option.none() })).toEqual(value(null))
  })

  it('#805: the compiled Arr.find reads an Option element as the reference does', () => {
    const p = Path.from(Schema.Struct({ ns: Schema.Array(Schema.Option(Schema.Int)) }))
    const goal = Opt.isSome(Arr.find(p.ns, () => true))
    const env = { ns: [Option.none()] }
    const want = referenceOutcome(goal, env)
    expect(want).toEqual(value(false))
    expect(compiledOutcome(goal, env)).toEqual(want)
    // A Some is read as what it holds: adding to it is a number, not ill-typed.
    const plus = Num.add(
      Arr.find(p.ns, () => true),
      1,
    )
    const some = { ns: [Option.some(3)] }
    expect(referenceOutcome(plus, some)).toEqual(value(4))
    expect(compiledOutcome(plus, some)).toEqual(value(4))
    // A set element is read as its canonical list, not the stored Set.
    const s = Path.from(Schema.Struct({ ss: Schema.Array(Sets.of(Schema.Int)) }))
    const first = Arr.find(s.ss, () => true)
    const sets = { ss: [new Set([2, 1])] }
    expect(referenceOutcome(first, sets)).toEqual(value([1, 2]))
    expect(compiledOutcome(first, sets)).toEqual(referenceOutcome(first, sets))
  })

  it('Arr.find refuses an element that is an Option or a value no Schema describes, in both readers', () => {
    const Either = Schema.Union([Schema.Option(Schema.Int), Schema.Unknown])
    const p = Path.from(Schema.Struct({ ns: Schema.Array(Either) }))
    const found = Arr.find(p.ns, () => true)
    const env = { ns: [Option.some(3)] }
    // No reader could say which of the two such a row holds (row 296), so neither opens it.
    const refused = { kind: 'refused', reason: 'unsupported' }
    expect(referenceOutcome(found, env)).toEqual(refused)
    expect(compiledOutcome(found, env)).toEqual(refused)
  })

  describe('the cross-reader review of evaluation and the compiled reader', () => {
    const S = Schema.Struct({ l: Schema.Any, r: Schema.Any })
    const p = Path.from(S)

    it('#850 (fixed by the one Option recogniser): a Some with an extra own key is screened for a NUL alike', () => {
      const o = Path.from(Schema.Struct({ l: Schema.Option(Schema.String), r: Schema.String }))
      const env = { l: Object.assign(Option.some('a\u0000'), { extra: 1 }), r: 'x' }
      const want = referenceOutcome(Eq.is(o.l, o.r), env)
      expect(want).toEqual({ kind: 'refused', reason: 'unportable' })
      expect(compiledOutcome(Eq.is(o.l, o.r), env)).toEqual(want)
    })

    it('#851: equality inside an Option and on a Map is the one kernel in both readers', () => {
      const lists = Path.from(
        Schema.Struct({
          l: Schema.Array(Schema.Option(Schema.String)),
          r: Schema.Array(Schema.Option(Schema.String)),
        }),
      )
      const options = { l: [Option.some('\uD800')], r: [Option.some('�')] }
      expect(referenceOutcome(Eq.is(lists.l, lists.r), options)).toEqual(value(true))
      expect(compiledOutcome(Eq.is(lists.l, lists.r), options)).toEqual(value(true))
      const goal = Eq.is(p.l, p.r)
      // Where no Schema declares one, no equality says what an Option means; a record of that shape is data.
      const undeclared = { kind: 'refused', reason: 'unsupported' } as const
      for (const held of [options, { l: [Option.some(1)], r: [{ _tag: 'Some', value: 1 }] }]) {
        expect(referenceOutcome(goal, held)).toEqual(undeclared)
        expect(compiledOutcome(goal, held)).toEqual(undeclared)
      }
      const records = { l: [{ _tag: 'Some', value: 1 }], r: [{ _tag: 'Some', value: 1 }] }
      expect(referenceOutcome(goal, records)).toEqual(value(true))
      expect(compiledOutcome(goal, records)).toEqual(value(true))
      // A value of no kind equality compares is refused by name in both.
      class P {
        constructor(readonly x: number) {}
      }
      const outside = { kind: 'refused', reason: 'unsupported' } as const
      for (const [l, r] of [
        [new Map([['a', 1]]), new Map([['a', 1]])],
        [new Uint8Array([1]), new Uint8Array([1])],
        [new P(1), { x: 1 }],
      ] as const) {
        expect(referenceOutcome(goal, { l, r })).toEqual(outside)
        expect(compiledOutcome(goal, { l, r })).toEqual(outside)
      }
      // A symbol key is no part of a record's value; a hidden one no decoded value holds, so both readers' one read refuses it.
      const symbols = { l: { x: 1, [Symbol('s')]: 2 }, r: { x: 1 } }
      expect(referenceOutcome(goal, symbols)).toEqual(value(true))
      expect(compiledOutcome(goal, symbols)).toEqual(value(true))
      const hidden = { l: Object.defineProperty({ x: 1 }, 'y', { value: 2 }), r: { x: 1 } }
      expect(referenceOutcome(goal, hidden)).toEqual(outside)
      expect(compiledOutcome(goal, hidden)).toEqual(outside)
    })

    it('#852: an Effect Option where the Schema declares none is read alike (or refused by name)', async () => {
      const refusal = { kind: 'refused', reason: 'unsupported' } as const
      for (const env of [
        { l: Option.none(), r: null },
        { l: Option.some(1), r: 1 },
      ]) {
        expect(referenceOutcome(Eq.is(p.l, p.r), env)).toEqual(refusal)
        expect(compiledOutcome(Eq.is(p.l, p.r), env)).toEqual(refusal)
      }
      // Under an Option the Schema declares, a Some is opened by both, and its field read.
      const some = { a: Option.some({ b: 1 }) }
      const o = Path.from(Schema.Struct({ a: Schema.Option(Schema.Struct({ b: Schema.Int })) }))
      expect(referenceOutcome(o.a.b, some)).toEqual(value(1))
      expect(compiledOutcome(o.a.b, some)).toEqual(value(1))
      // How a path reads each position is part of it: an artifact keeps it, and its hash holds it.
      const goal = Eq.is(p.l, 1)
      const wire = await Effect.runPromise(Artifact.encodeExpr(goal))
      const decoded = await Effect.runPromise(
        Artifact.decodeForSchema(wire, { schema: S, result: Schema.Boolean }),
      )
      expect(referenceOutcome(decoded, { l: Option.some(1), r: null })).toEqual(refusal)
      const hashOf = async (expr: Expr.Expr<never, unknown>) =>
        Effect.runPromise(Artifact.fingerprint(expr))
      expect(await hashOf(goal)).not.toEqual(
        await hashOf(Eq.is(Path.make(['l'], Path.astOf(p.l)), 1)),
      )
      // With no Schema a read is storage: an Option is opened by its shape.
      const raw = Path.of<{ readonly l: unknown }>().l
      expect(referenceOutcome(Eq.is(raw, 1), { l: Option.some(1) })).toEqual(value(true))
    })

    it("#853 (fixed): a value is read once, so a getter's second read cannot make a value unequal to itself", () => {
      const N = Schema.Struct({ a: Schema.Number })
      const reflexive = Eq.is(Path.from(N).a, Path.from(N).a)
      /** An environment whose `a` reads 1, then 2. */
      const changing = (): typeof N.Type => {
        let reads = 0
        return {
          get a() {
            return ++reads
          },
        }
      }
      const readOnce = (answer: ReturnType<typeof referenceOutcome>) =>
        answer.kind === 'refused' || agrees(value(true), answer)
      expect(readOnce(referenceOutcome(reflexive, changing()))).toBe(true)
      expect(readOnce(compiledOutcome(reflexive, changing()))).toBe(true)
    })
  })

  it('#722 (fixed): the reproduction is refused where it is built, and null coalesces alike', () => {
    const $ = Path.from(Schema.Struct({ x: Schema.Int }))
    expect(() => call(coreOps['null.coalesce'], [undefined, $.x])).toThrow(/got undefined/)
    const coalesced = call<{ readonly x: number }, number>(coreOps['null.coalesce'], [null, $.x])
    const env = { x: 7 }
    expect(referenceOutcome(coalesced, env)).toEqual(value(7))
    expect(residualOutcome(coalesced, {}, env)).toEqual(value(7))
    expect(compiledOutcome(coalesced, env)).toEqual(value(7))
  })
})
