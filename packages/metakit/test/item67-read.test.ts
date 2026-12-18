/**
 * W12 item 67 phase 0, the read half and one equality: the reproductions of
 * the issues where a reader reads a stored value by a path other than the
 * plan's read, or compares with an equality other than the one kernel (phases
 * 2 to 4). Each still disagrees with the reference and is held by
 * `stillDisagrees`, so the phase that fixes it fails here until the marker
 * becomes an agreement test. `#722`, fixed, is an agreement test.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Opt, Path, Rec, Sets } from '@doeixd/metakit'
import { call, coreOps } from '@doeixd/metakit/build'
import { Text } from '@doeixd/metakit/domain'
import * as Keyed from '@doeixd/metakit/keyed'
import {
  abstractOutcome,
  agrees,
  compiledOutcome,
  judgeOutcome,
  referenceOutcome,
  residualOutcome,
  stillBroken,
  stillDisagrees,
  value,
} from './support/holdLaw.js'

describe('W12 item 67: the read half and one equality', () => {
  it('#788: a record holding an undeclared NaN key is not proved equal to itself', () => {
    const S = Schema.Struct({ a: Schema.Struct({ x: Schema.Int }) })
    const goal = Eq.is(Path.from(S).a, Path.from(S).a)
    const env = { a: { x: 1, y: NaN } }
    expect(Schema.is(S)(env)).toBe(true)
    const want = referenceOutcome(goal, env)
    expect(want).toEqual({ kind: 'refused', reason: 'non-finite' })
    stillDisagrees(788, want, abstractOutcome(S, goal))
    stillDisagrees(788, want, judgeOutcome(goal, {}))
    stillDisagrees(788, want, residualOutcome(goal, {}, env))
  })

  it('#789: the compiled equality reads an Option field as evaluation does', () => {
    const R = Schema.Struct({ n: Schema.Option(Schema.Number) })
    const p = Path.from(Schema.Struct({ a: R }))
    const goal = Eq.is(p.a, Rec.make(R, { n: 1 }))
    const some = { a: { n: Option.some(1) } }
    expect(referenceOutcome(goal, some)).toEqual(value(true))
    stillDisagrees(789, referenceOutcome(goal, some), compiledOutcome(goal, some))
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
    const want = referenceOutcome(goal, env)
    expect(want).toEqual(value(false))
    stillDisagrees(793, want, abstractOutcome(S, goal))
    stillDisagrees(793, want, compiledOutcome(goal, env))
  })

  it("#794: residualizing Arr.with's list keeps the element's set storage", () => {
    const S = Schema.Struct({ xs: Schema.Array(Sets.of(Schema.Int)), x: Schema.Array(Schema.Int) })
    const p = Path.from(S)
    const goal = Eq.is(Arr.count(Arr.at(Arr.with(p.xs, 0, p.x), 0)), 2)
    const env = { xs: [new Set([3])], x: [2, 1, 2] }
    const want = referenceOutcome(goal, env)
    expect(want).toEqual(value(true))
    expect(residualOutcome(goal, { x: env.x }, env)).toEqual(want)
    stillDisagrees(794, want, residualOutcome(goal, { xs: env.xs }, env))
  })

  it('#795: Arr.with over a conditional of two equal, separately allocated Schemas stores a set', () => {
    const list = () => Schema.Array(Sets.of(Schema.Int))
    const S = Schema.Struct({ a: list(), b: list(), flag: Schema.Boolean })
    const p = Path.from(S)
    const updated = Arr.with(Expr.when(p.flag, { then: p.a, else: p.b }), 0, [3, 3])
    const env = { a: [new Set([1])], b: [new Set([2])], flag: true }
    const once = list()
    const shared = Path.from(Schema.Struct({ a: once, b: once, flag: Schema.Boolean }))
    const sharedAnswer = referenceOutcome(
      Arr.with(Expr.when(shared.flag, { then: shared.a, else: shared.b }), 0, [3, 3]),
      env,
    )
    expect(sharedAnswer).toEqual(value([new Set([3])]))
    stillDisagrees(795, sharedAnswer, referenceOutcome(updated, env))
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
    const goal = Arr.any(xs, () => Eq.is(xs, [2, 4]))
    const env = [2, 4]
    // Every element sees the root [2, 4], so the body is true: the compiled reader is right here.
    expect(compiledOutcome(goal, env)).toEqual(value(true))
    stillDisagrees(803, compiledOutcome(goal, env), referenceOutcome(goal, env))
  })

  it('#804: a partial keyed list under Option.some is not counted as complete', () => {
    const L = Arr.keyed(Schema.Struct({ id: Schema.Int }), r => r.id)
    const xs = Keyed.partial(L, [{ id: 1 }])
    const p = Path.from(Schema.Struct({ a: L, b: Schema.Option(L) }))
    const env = { a: xs, b: Option.some(xs) }
    const bare = referenceOutcome(Arr.count(p.a), env)
    expect(bare.kind).toBe('refused')
    stillDisagrees(804, bare, referenceOutcome(Arr.count(p.b), env))
  })

  it('#805: the compiled Arr.find reads an Option element as the reference does', () => {
    const p = Path.from(Schema.Struct({ ns: Schema.Array(Schema.Option(Schema.Int)) }))
    const goal = Opt.isSome(Arr.find(p.ns, () => true))
    const env = { ns: [Option.none()] }
    const want = referenceOutcome(goal, env)
    expect(want).toEqual(value(false))
    stillDisagrees(805, want, compiledOutcome(goal, env))
  })

  describe('the cross-reader review of evaluation and the compiled reader', () => {
    const S = Schema.Struct({ l: Schema.Any, r: Schema.Any })
    const p = Path.from(S)

    it('#850 (fixed by the one Option recogniser): a Some with an extra own key is screened for a NUL alike', () => {
      const env = { l: Object.assign(Option.some('a\u0000'), { extra: 1 }), r: Option.some('x') }
      const want = referenceOutcome(Eq.is(p.l, p.r), env)
      expect(want).toEqual({ kind: 'refused', reason: 'unportable' })
      expect(compiledOutcome(Eq.is(p.l, p.r), env)).toEqual(want)
    })

    it('#851: equality inside an Option and on a Map is the one kernel in both readers', () => {
      const options = { l: Option.some('\uD800'), r: Option.some('�') }
      expect(referenceOutcome(Eq.is(p.l, p.r), options)).toEqual(value(true))
      stillDisagrees(
        851,
        referenceOutcome(Eq.is(p.l, p.r), options),
        compiledOutcome(Eq.is(p.l, p.r), options),
      )
      const maps = { l: new Map([['a', 1]]), r: new Map([['a', 1]]) }
      stillDisagrees(
        851,
        referenceOutcome(Eq.is(p.l, p.r), maps),
        compiledOutcome(Eq.is(p.l, p.r), maps),
      )
    })

    it('#852: an Effect Option where the Schema declares none is read alike (or refused by name)', () => {
      const env = { l: Option.none(), r: null }
      stillDisagrees(
        852,
        referenceOutcome(Eq.is(p.l, p.r), env),
        compiledOutcome(Eq.is(p.l, p.r), env),
      )
    })

    it("#853: a value is read once, so a getter's second read cannot make a value unequal to itself", () => {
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
      stillBroken(
        853,
        'Eq.is(a, a) is true or refused in evaluation and compiled',
        readOnce(referenceOutcome(reflexive, changing())) &&
          readOnce(compiledOutcome(reflexive, changing())),
      )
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
