/**
 * A `Verdict`'s `False` has one meaning: the reader knows an environment where
 * the predicate does not hold, because it is false, null or refused there.
 * The judge says which refusal in the `witness`; Tier 3's connectives, which
 * read `False` as the value false, live beside the checker.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Path, Transition, Verdict, type Node } from '@doeixd/metakit'
import * as Policy from '@doeixd/metakit/policy'
import { residualVerdict } from '@doeixd/metakit/conformance'
import { kleeneAnd, kleeneNot, kleeneOr } from '../src/abstract/support.js'

const max = Number.MAX_SAFE_INTEGER
const State = Schema.Struct({ n: Schema.NullOr(Schema.Int) })
const $ = Path.from(State)
const past = Ord.gt(Num.add($.n, 1), 0)

const refusalOf = (env: typeof State.Type): Node.Refusal =>
  Result.match(Expr.evalResult(past, env), {
    onSuccess: value => {
      throw new Error(`expected a refusal, got ${String(value)}`)
    },
    onFailure: refusal => refusal,
  })

describe('the judge answers False for false, null and a refusal', () => {
  it('a refusal is False carrying the refusal', () => {
    expect(Expr.judge(past, { n: max })).toEqual(Verdict.False(Option.some(refusalOf({ n: max }))))
    expect(residualVerdict(Path.nodeOf(past), { n: max })).toEqual(
      Verdict.False(Option.some(refusalOf({ n: max }))),
    )
  })

  it('false and null are False with no witness', () => {
    expect(Expr.judge(past, { n: -5 })).toEqual(Verdict.False(Option.none()))
    expect(Expr.judge(past, { n: null })).toEqual(Verdict.False(Option.none()))
  })

  it('Transition.can over a guard that refuses is False carrying the refusal', () => {
    const Step = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Ord.gt(Num.add(state.n, 1), 0),
      apply: () => [],
    })
    const verdict = Transition.can(Step, { state: { n: max } })
    expect(verdict).toEqual(Verdict.False(Option.some(refusalOf({ n: max }))))
  })

  it('Policy.can over a rule that refuses is False carrying the refusal', () => {
    const policy = Policy.make({
      row: Schema.Struct({ n: Schema.Int }),
      principal: Schema.Struct({}),
      rules: ({ row }) => ({ read: Ord.gt(Num.add(row.n, 1), 0) }),
    })
    const verdict = Policy.can(policy, policy.rules.read, { row: { n: max } })
    expect(verdict).toEqual(Verdict.False(Option.some(refusalOf({ n: max }))))
  })
})

describe("Tier 3's Kleene connectives", () => {
  const yes = Verdict.True<never>()
  const no = Verdict.False<never>()
  const open = Verdict.Unknown<never>('open')

  it('not swaps True and False and keeps Unknown', () => {
    expect(kleeneNot(yes)._tag).toBe('False')
    expect(kleeneNot(no)._tag).toBe('True')
    expect(kleeneNot(open)).toBe(open)
  })

  it('and is False where either side is, even beside Unknown', () => {
    expect(kleeneAnd(yes, yes)._tag).toBe('True')
    expect(kleeneAnd(yes, open)._tag).toBe('Unknown')
    expect(kleeneAnd(open, no)._tag).toBe('False')
    expect(kleeneAnd(no, open)._tag).toBe('False')
    expect(kleeneAnd(open, yes)).toBe(open)
  })

  it('or is True where either side is, even beside Unknown', () => {
    expect(kleeneOr(no, no)._tag).toBe('False')
    expect(kleeneOr(no, open)._tag).toBe('Unknown')
    expect(kleeneOr(open, yes)._tag).toBe('True')
    expect(kleeneOr(yes, open)._tag).toBe('True')
    expect(kleeneOr(open, no)).toBe(open)
  })
})
