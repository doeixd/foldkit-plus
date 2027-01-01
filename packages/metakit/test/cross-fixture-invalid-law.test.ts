/**
 * W12 item 19, fixture six: an invalid claimed law. `mix` declares `0` a right
 * identity (`mix(x, 0) = x`) and an implementation that breaks it. A reader
 * that answers from a claim it trusts gives wrong answers, so the claim has to
 * be caught: `attestClaims` reports it `Broken` and mints no evidence, and a
 * `verified` policy, which applies a claim only on evidence, leaves the call
 * as it was, so each reader answers as the reference runs the implementation.
 * The lawful twin (`0` really an identity) is attested, applies, and shrinks
 * the call without moving an answer. Readers that cannot run an implementation
 * decline by name: JavaScript, the abstract checker, the solver.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Eq, Expr, Node, Path, Verdict } from '@doeixd/metakit'
import { attestClaims } from '@doeixd/metakit/build'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Sql from '@doeixd/metakit/sql'
import {
  asSqlValue,
  contradictions,
  declinedBecause,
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
const Env = Schema.Struct({ n: Small, m: Small })
type Env = typeof Env.Type

const define = (id: string) =>
  Operation.define({
    id,
    version: 1,
    args: [Small, Small],
    returns: Schema.Int,
    claims: { identity: { value: 0, side: 'right' } },
  })
const lying = define('law.lying')
const lawful = define('law.lawful')

/** `mix(x, 0)` is `x + 1`, not `x`. */
const lyingImpl = Operation.implement(lying, (x, y) => (y === 0 ? x + 1 : x + y))
const lawfulImpl = Operation.implement(lawful, (x, y) => x + y)
const lyingTable = Operation.implementations('lying', lyingImpl)
const lawfulTable = Operation.implementations('lawful', lawfulImpl)

type Piece = OperationSql.SqlPiece
const lyingPiece = (x: Piece, y: Piece) =>
  OperationSql.piece`(CASE WHEN ${y} = 0 THEN ${x} + 1 ELSE ${x} + ${y} END)`
const lawfulPiece = (x: Piece, y: Piece) => OperationSql.piece`(${x} + ${y})`
const lowerings = OperationSql.lowerings(
  OperationSql.lowering(lying, { postgres: lyingPiece, sqlite: lyingPiece }),
  OperationSql.lowering(lawful, { postgres: lawfulPiece, sqlite: lawfulPiece }),
)

const terms = {
  lying: Expr.in(Env.fields, ({ n }) => lying(n, 0)),
  lawful: Expr.in(Env.fields, ({ n }) => lawful(n, 0)),
  // The second operand is read from the row: zero in some rows and not in others.
  open: Expr.in(Env.fields, ({ n, m }) => lying(n, m)),
}
const names = Object.keys(terms) as ReadonlyArray<keyof typeof terms>

const samples: ReadonlyArray<Env> = [
  { n: 0, m: 0 },
  { n: 7, m: 0 },
  { n: 7, m: 3 },
  { n: 1000, m: 1000 },
]
const tables = { lying: lyingTable, lawful: lawfulTable, open: lyingTable }
const optionsOf = (name: keyof typeof terms, extra?: Expr.ReaderOptions): Expr.ReaderOptions => ({
  foreign: tables[name],
  ...extra,
})

describe('the claim is caught', () => {
  it('attestClaims reports the lying identity Broken, with the counterexample, and mints no evidence', () => {
    const report = attestClaims(lying.descriptor, lyingTable, { identity: [[7, 0]] })
    expect(report.results).toEqual([
      { _tag: 'Broken', claim: 'identity', args: [7, 0], actual: 8, expected: 7 },
    ])
    expect(report.evidence).toEqual(Option.none())
  })

  it('attestClaims holds the lawful twin and mints tested evidence for it', () => {
    const report = attestClaims(lawful.descriptor, lawfulTable, { identity: [[7, 0]] })
    expect(report.results).toEqual([{ _tag: 'Held', claim: 'identity', runs: 1 }])
    expect(Option.getOrThrow(report.evidence).assurance).toBe('tested')
  })

  it('a verified policy applies the lawful claim and not the lying one, which no evidence backs', () => {
    const evidence = Option.getOrThrow(
      attestClaims(lawful.descriptor, lawfulTable, { identity: [[7, 0]] }).evidence,
    )
    const policy = Expr.RewritePolicy.verified([evidence])
    expect(Expr.RewritePolicy.applies(policy, lawful.descriptor, 'identity', lawfulTable)).toBe(
      true,
    )
    expect(Expr.RewritePolicy.applies(policy, lying.descriptor, 'identity', lyingTable)).toBe(false)
    expect(
      Expr.RewritePolicy.applies(
        Expr.RewritePolicy.trusted,
        lying.descriptor,
        'identity',
        lyingTable,
      ),
    ).toBe(true)
  })
})

describe('a reader that answers from the claim is held to the reference', () => {
  const evidenceFor = (name: 'lying' | 'lawful') => {
    const op = name === 'lying' ? lying : lawful
    return Option.match(
      attestClaims(op.descriptor, tables[name], { identity: [[7, 0]] }).evidence,
      { onNone: () => [], onSome: found => [found] },
    )
  }

  it.each(['lying', 'lawful'] as const)(
    '%s: partial evaluation under the verified policy answers as the reference',
    name => {
      const options = optionsOf(name, {
        rewritePolicy: Expr.RewritePolicy.verified(evidenceFor(name)),
      })
      for (const sample of samples) {
        const known = { n: sample.n }
        const residual = Expr.residualize(terms[name], known as never, options)
        expect(reference(residual, sample, options)).toEqual(
          reference(terms[name], sample, optionsOf(name)),
        )
      }
    },
  )

  it('the lawful call is shrunk to its operand, the lying one is kept whole', () => {
    const shrunk = (name: 'lying' | 'lawful') =>
      Expr.residualize(terms[name], {} as never, {
        ...optionsOf(name),
        rewritePolicy: Expr.RewritePolicy.verified(evidenceFor(name)),
      })
    expect(Node.$is('Call')(Path.nodeOf(shrunk('lying')))).toBe(true)
    expect(Node.$is('Call')(Path.nodeOf(shrunk('lawful')))).toBe(false)
  })

  it('a trusted policy, which asks no evidence, makes the lying claim wrong: that is what the evidence is for', () => {
    const options = optionsOf('lying', { rewritePolicy: Expr.RewritePolicy.trusted })
    const residual = Expr.residualize(terms.lying, {} as never, options)
    expect(reference(residual, samples[1]!, options)).toBe(7)
    expect(reference(terms.lying, samples[1]!, optionsOf('lying'))).toBe(8)
  })

  it('a goal the claim would settle (mix(n, 0) = n) is rewritten to n = n only on evidence', () => {
    const goal = (name: 'lying' | 'lawful') =>
      Expr.in(Env.fields, ({ n }) => Eq.equals(terms[name], n))
    const residual = (
      name: 'lying' | 'lawful',
      rewritePolicy: Expr.ReaderOptions['rewritePolicy'],
    ) => Expr.show(Expr.residualize(goal(name), {} as never, { ...optionsOf(name), rewritePolicy }))
    const verified = (name: 'lying' | 'lawful') => Expr.RewritePolicy.verified(evidenceFor(name))
    expect(residual('lawful', verified('lawful'))).toBe('eq.equals(n, n)')
    expect(residual('lying', verified('lying'))).toBe('eq.equals(law.lying(n, 0), n)')
    // Trusted, the lying claim rewrites a goal that is false of the implementation.
    expect(residual('lying', Expr.RewritePolicy.trusted)).toBe('eq.equals(n, n)')
    expect(reference(goal('lying'), { n: 7, m: 0 }, optionsOf('lying'))).toBe(false)
  })
})

describe('every other reader runs the implementation, not the claim', () => {
  it.each(names)(
    '%s: prepared evaluation refuses the unbound operation as the reference does',
    async name => {
      await inMemoryAgreement(terms[name], samples)
    },
  )

  it.each(names)('%s: JavaScript declines by name', name => {
    const declined = declinedBecause(jsReader(terms[name]))
    expect(declined).toMatch(/has no lowering/)
    expect(declined).toContain(name === 'lawful' ? 'law.lawful' : 'law.lying')
  })

  it('a reference without the implementation refuses, so a reader cannot answer from the claim alone', () => {
    expect(reference(terms.lying, samples[1]!)).toMatchObject({ reason: 'unsupported' })
  })
})

describe('a claimed identity on SQL', () => {
  let world: SqlWorld
  beforeAll(async () => {
    world = await sqlWorld(
      { n: 'int', m: 'int' },
      samples.map(sample => rowOf(sample)),
    )
  }, 60_000)
  afterAll(() => world.close())

  const dialects: ReadonlyArray<Dialect> = ['postgres', 'sqlite']
  const columns = { rowPrefix: Path.root() }

  it.each(dialects)('declines a call with no lowering by name, on %s', dialect => {
    const lowered = Sql.toValue(terms.lying, { dialect, ...columns })
    expect(Result.isFailure(lowered) && lowered.failure._tag).toBe('LowerUnsupportedError')
  })

  it.each(dialects)(
    'runs the lowering of the implementation, claim or no claim, on %s',
    async dialect => {
      for (const name of names) {
        const lowered = Sql.toValue(terms[name], { dialect, foreign: lowerings, ...columns })
        if (Result.isFailure(lowered)) throw lowered.failure
        expect(await world.values(dialect, lowered.success), name).toEqual(
          samples.map(sample => asSqlValue(reference(terms[name], sample, optionsOf(name)))),
        )
      }
    },
  )
})

describe('a claimed identity under the abstract checker and the solver', () => {
  const $ = Path.forSchema(Env)
  const goal = Eq.equals(lying($.n, 0), $.n)

  it('neither answers from the claim: a lying identity is not proved, and no verdict contradicts the implementation', async () => {
    const { abstract, z3 } = await proofs(Env, goal)
    expect(abstract._tag).toBe('Unknown')
    expect(z3._tag).toBe('Unknown')
    const bound = { foreign: lyingTable }
    // The reference, running the implementation, does not make the claim's goal true.
    expect(reference(goal, { n: 7, m: 0 }, bound)).toBe(false)
    expect(contradictions(Env, abstract, goal, samples)).toEqual([])
    expect(contradictions(Env, z3, goal, samples)).toEqual([])
  })
})

describe('a claimed identity through the codec', () => {
  it('carries the claim in the wire, so a reader of the decoded term sees the same operation', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(terms.lying))
    expect(JSON.stringify(wire.nodes)).toContain('law.lying')
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(JSON.parse(JSON.stringify(wire)), {
        env: Env.fields,
        result: Schema.Number,
        registry: await Effect.runPromise(Artifact.registry(lying, lawful)),
      }),
    )
    for (const sample of samples) {
      expect(reference(decoded as never, sample, optionsOf('lying'))).toEqual(
        reference(terms.lying, sample, optionsOf('lying')),
      )
    }
  })
})
