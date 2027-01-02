/**
 * W12 item 19, fixture five: a contract-bearing call. A function with
 * parameter Schemas, a `where` (cost within balance), a return Schema and an
 * `ensures` (the balance shrinks), called as an expression. The call is
 * guarded: where a contract does not hold the reference refuses, naming the
 * phase, and `Fn.runChecked` fails with that phase. Every other reader of the
 * call (prepared and partial evaluation, JavaScript, SQL on SQLite and
 * Postgres, the abstract checker, the solver, the codec) must answer as the
 * reference does, a refusal as no value and as NULL in SQL; `Prove.fn` proves
 * the contract of a function that keeps it and refutes one that does not, with
 * a witness the checked run fails on.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Node, Num, Ord, Path, Verdict } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import {
  asSqlValue,
  codecRoundTrip,
  contradictions,
  expectJsAgrees,
  inMemoryAgreement,
  jsReader,
  proofs,
  reference,
  rowOf,
  sqlWorld,
  type Dialect,
  type SqlWorld,
} from './support/crossReaders.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const Params = { balance: Small, cost: Small }
const Env = Schema.Struct({ a: Small, b: Small })
type Env = typeof Env.Type

/** The balance after a purchase: `ensures` it shrinks, which fails where the purchase is free. */
const strictSpend = Fn.make(Params, ({ balance, cost }) => Num.sub(balance, cost))
  .where(({ balance, cost }) => Ord.lte(cost, balance))
  .returns(Small)
  .ensures(({ params, result }) => Ord.lt(result, params.balance))
/** The same, with the `ensures` it keeps. */
const spend = Fn.make(Params, ({ balance, cost }) => Num.sub(balance, cost))
  .where(({ balance, cost }) => Ord.lte(cost, balance))
  .returns(Small)
  .ensures(({ params, result }) => Ord.lte(result, params.balance))

const terms = {
  strict: Expr.in(Env.fields, ({ a, b }) => strictSpend({ balance: a, cost: b })),
  kept: Expr.in(Env.fields, ({ a, b }) => spend({ balance: a, cost: b })),
  bare: Expr.in(Env.fields, ({ a, b }) => spend.bare({ balance: a, cost: b })),
}
const names = Object.keys(terms) as ReadonlyArray<keyof typeof terms>

const samples: ReadonlyArray<Env> = [
  { a: 5, b: 3 },
  { a: 5, b: 5 },
  { a: 0, b: 0 },
  { a: 5, b: 0 },
  // The `where` fails: the cost is past the balance.
  { a: 3, b: 5 },
  { a: 1000, b: 1 },
  // From the wire: a balance the parameter's Schema does not admit.
  // cast: a number the Schema's bounds do not admit
  { a: 1500, b: 3 } as never,
]

/** The phase named in a refusal of the guarded call: what its `detail` says failed. */
const phaseOf = (answer: unknown): string | undefined =>
  Node.isRefusal(answer) ? /fn: (\w+)/.exec(answer.detail)?.[1] : undefined

describe('a contract-bearing call is answered as the checked run answers it', () => {
  it('the guarded call refuses naming the phase that failed, and the bare body answers regardless', () => {
    expect(samples.map(sample => reference(terms.strict, sample)).map(phaseOf)).toEqual([
      undefined,
      undefined,
      'ensures',
      'ensures',
      'where',
      undefined,
      'param',
    ])
    expect(samples.map(sample => reference(terms.kept, sample)).map(phaseOf)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      'where',
      undefined,
      'param',
    ])
    // The body alone does not hold the contract: it answers where the guarded call refuses.
    expect(reference(terms.bare, { a: 3, b: 5 })).toBe(-2)
    expect(reference(terms.bare, samples.at(-1)!)).toBe(1497)
  })

  it.each(['strict', 'kept'] as const)(
    '%s: Fn.runChecked succeeds where the call answers, and fails in the phase the call names',
    name => {
      const fn = name === 'strict' ? strictSpend : spend
      for (const sample of samples) {
        const answer = reference(terms[name], sample)
        const checked = Fn.runChecked(fn, { balance: sample.a, cost: sample.b })
        if (Node.isRefusal(answer)) {
          expect(Result.isFailure(checked) && checked.failure.phase).toBe(
            phaseOf(answer) === 'param' ? 'params' : phaseOf(answer),
          )
        } else {
          expect(checked).toEqual(Result.succeed(answer))
        }
      }
    },
  )

  it.each(names)('%s: prepared and partial evaluation', async name => {
    await inMemoryAgreement(terms[name], samples)
  })

  it.each(names)('%s: JavaScript', name => {
    const compiled = jsReader(terms[name])
    if (Result.isFailure(compiled)) throw compiled.failure
    expectJsAgrees(terms[name], compiled.success, samples)
  })
})

describe('a contract-bearing call on SQL, where a refused call is NULL', () => {
  let world: SqlWorld
  beforeAll(async () => {
    world = await sqlWorld(
      { a: 'int', b: 'int' },
      samples.map(sample => rowOf(sample)),
    )
  }, 60_000)
  afterAll(() => world.close())

  const dialects: ReadonlyArray<Dialect> = ['postgres', 'sqlite']
  const columns = { rowPrefix: Path.root() }

  it.each(dialects)('values, on %s', async dialect => {
    for (const name of names) {
      const lowered = Sql.toValue(terms[name], { dialect, ...columns })
      if (Result.isFailure(lowered)) throw lowered.failure
      expect(await world.values(dialect, lowered.success), name).toEqual(
        samples.map(sample => asSqlValue(reference(terms[name], sample))),
      )
    }
  })

  it.each(dialects)(
    'a predicate over the call keeps the rows the call answers, on %s',
    async dialect => {
      const affordable = Ord.gte(terms.strict, 0)
      const lowered = Sql.toWhere(affordable, { dialect, ...columns })
      if (Result.isFailure(lowered)) throw lowered.failure
      const kept = samples.flatMap((sample, index) =>
        reference(affordable, sample) === true ? [`r${String(index).padStart(3, '0')}`] : [],
      )
      expect(kept.length).toBeGreaterThan(0)
      expect(kept.length).toBeLessThan(samples.length)
      expect(await world.keeps(dialect, lowered.success)).toEqual(kept)
    },
  )
})

describe('a contract-bearing call under Prove.fn, the abstract checker and the solver', () => {
  it('Prove.fn proves the contract the function keeps', async () => {
    expect(Verdict.isTrue(await Effect.runPromise(Prove.fn(spend)))).toBe(true)
  })

  it('Prove.fn refutes the contract the function breaks, and its witness fails the checked run in that phase', async () => {
    const verdict = await Effect.runPromise(Prove.fn(strictSpend))
    expect(Verdict.isFalse(verdict)).toBe(true)
    if (!Verdict.isFalse(verdict)) return
    const flat = Option.getOrThrow(verdict.witness) as Record<string, number>
    const checked = Fn.runChecked(strictSpend, {
      balance: flat['params.balance'],
      cost: flat['params.cost'],
    })
    expect(Result.isFailure(checked) && checked.failure.phase).toBe('ensures')
  })

  const goals = {
    // A call that answers is a balance: true of every sample the call answers, and the call refuses on the others.
    answers: Ord.gte(terms.kept, 0),
    // The strict contract fails at a free purchase, so the call refuses there and the goal is not true.
    strict: Ord.gte(terms.strict, 0),
  }
  it.each(Object.keys(goals) as ReadonlyArray<keyof typeof goals>)(
    '%s: no verdict contradicts the reference',
    async name => {
      const { abstract, z3 } = await proofs(Env, goals[name])
      expect(contradictions(Env, abstract, goals[name], samples.slice(0, 6))).toEqual([])
      expect(contradictions(Env, z3, goals[name], samples.slice(0, 6))).toEqual([])
      // The checker cannot tell a guarded call apart from a refusal it must name; the solver refutes both goals.
      expect(abstract._tag).toBe('Unknown')
      expect(z3._tag).toBe('False')
      const witness = z3._tag === 'False' ? Option.getOrThrow(z3.witness) : {}
      expect(reference(goals[name], witness as never)).not.toBe(true)
    },
  )
})

describe('a contract-bearing call through the codec', () => {
  it.each(names)('%s: the fingerprint, the printing and the answers survive', async name => {
    await codecRoundTrip(terms[name], { env: Env.fields, result: Schema.Number }, samples)
  })
})
