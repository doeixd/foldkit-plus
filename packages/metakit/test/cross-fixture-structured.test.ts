/**
 * W12 item 19, fixture two: structured construction. A record built with
 * `Rec.make`, read back field by field with `Rec.get`, a record built inside a
 * record, and one built value read twice (a shared term). The reference
 * evaluator answers all of them; the readers that write no record say so with
 * a named `LowerUnsupportedError` and the prover and the checker with an
 * `Unknown` that names why, and none of them answers differently from the
 * reference where it answers.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Num, Ord, Path, Rec } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Sql from '@doeixd/metakit/sql'
import {
  codecRoundTrip,
  contradictions,
  expectJsAgrees,
  inMemoryAgreement,
  jsReader,
  proofs,
  reference,
} from './support/crossReaders.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const Point = Schema.Struct({ x: Small, y: Schema.Int })
const Boxed = Schema.Struct({ at: Point, n: Small })
const Env = Schema.Struct({ a: Small, b: Small })
type Env = typeof Env.Type

// One built record read twice: its term is shared by both reads.
const sum = Expr.in(Env.fields, ({ a, b }) => {
  const point = Rec.make(Point, { x: a, y: Num.add(a, b) })
  return Num.add(
    Rec.get(point, p => p.x),
    Rec.get(point, p => p.y),
  )
})
// The same term, its record written out at each read.
const twice = Expr.in(Env.fields, ({ a, b }) =>
  Num.add(
    Rec.get(Rec.make(Point, { x: a, y: Num.add(a, b) }), p => p.x),
    Rec.get(Rec.make(Point, { x: a, y: Num.add(a, b) }), p => p.y),
  ),
)
const made = Expr.in(Env.fields, ({ a, b }) => Rec.make(Point, { x: a, y: Num.add(a, b) }))
const nested = Expr.in(Env.fields, ({ a, b }) =>
  Rec.make(Boxed, { at: Rec.make(Point, { x: a, y: Num.add(a, b) }), n: a }),
)
const deep = Expr.in(Env.fields, ({ a, b }) =>
  Rec.get(
    Rec.get(Rec.make(Boxed, { at: Rec.make(Point, { x: a, y: Num.add(a, b) }), n: a }), o => o.at),
    p => p.y,
  ),
)

const samples: ReadonlyArray<Env> = [
  { a: 0, b: 0 },
  { a: 2, b: 3 },
  { a: 1000, b: 1000 },
  // From the wire: a sum past the safe integers, which the reference refuses.
  // cast: a number the Schema's bounds do not admit
  { a: Number.MAX_SAFE_INTEGER, b: 1 } as never,
]

const raw = {
  sum: { expr: sum, result: Schema.Number },
  made: { expr: made, result: Point },
  nested: { expr: nested, result: Boxed },
  deep: { expr: deep, result: Schema.Unknown }, // the decoder does not type a field read off a field of a built record
}
const terms: Record<keyof typeof raw, { expr: Expr.Expr<Env, unknown>; result: Schema.Top }> = raw
const names = Object.keys(terms) as ReadonlyArray<keyof typeof terms>
/** The terms that read a field back: no reader but the evaluators writes `rec.get` of a built record. */
const reads = ['sum', 'deep'] as const
/** The terms that only build, which JavaScript writes as a record and SQL does not hold. */
const builds = ['made', 'nested'] as const

describe('a built record is answered as the reference answers it', () => {
  it.each(names)('%s: the samples tell the answers apart, and one is refused', name => {
    const answers = samples.map(sample => reference(terms[name].expr, sample))
    expect(
      new Set(answers.filter(answer => !Node.isRefusal(answer)).map(a => JSON.stringify(a))).size,
    ).toBeGreaterThan(1)
    expect(answers.at(-1)).toMatchObject({ reason: 'unsafe-integer' })
  })

  it.each(names)('%s: prepared and partial evaluation', async name => {
    await inMemoryAgreement(terms[name].expr, samples)
  })

  it.each(builds)('%s: JavaScript writes the record', name => {
    const compiled = jsReader(terms[name].expr)
    if (Result.isFailure(compiled)) throw compiled.failure
    expectJsAgrees(terms[name].expr, compiled.success, samples)
  })

  it.each(reads)('%s: JavaScript declines, naming the read and the very term it read', name => {
    const compiled = jsReader(terms[name].expr)
    expect(Result.isFailure(compiled)).toBe(true)
    if (Result.isSuccess(compiled)) return
    expect(compiled.failure.message).toContain('the operator rec.get has no lowering')
    const refused = Option.getOrThrow(compiled.failure.parts[0]!.node)
    expect(Node.$is('Call')(refused) && refused.op.id).toBe('rec.get')
  })
})

describe('a built record on SQL, which holds a record in no column', () => {
  const columns = { rowPrefix: Path.root() }
  it.each(['postgres', 'sqlite'] as const)('declines each term by name on %s', dialect => {
    for (const name of names) {
      const lowered = Sql.toValue(terms[name].expr, { dialect, ...columns })
      expect(Result.isFailure(lowered), name).toBe(true)
      if (Result.isSuccess(lowered)) continue
      expect(lowered.failure._tag).toBe('LowerUnsupportedError')
      expect(lowered.failure.message, name).toMatch(/rec\.(get|make)/)
    }
  })
})

describe('a built record under the abstract checker and the solver', () => {
  const $ = Path.forSchema(Env)
  const point = Rec.make(Point, { x: $.a, y: Num.add($.a, $.b) })
  const goals = {
    // y = a + b >= a = x, since b >= 0: true of every value of the Schema.
    ordered: Ord.lte(
      Rec.get(point, p => p.x),
      Rec.get(point, p => p.y),
    ),
    // False at a = 1, b = 0: x = y.
    strict: Ord.lt(
      Rec.get(point, p => p.x),
      Rec.get(point, p => p.y),
    ),
  }

  it.each(Object.keys(goals) as ReadonlyArray<keyof typeof goals>)(
    '%s: both readers decline, naming the read, and contradict nothing',
    async name => {
      const { abstract, z3 } = await proofs(Env, goals[name])
      for (const verdict of [abstract, z3]) {
        expect(verdict._tag).toBe('Unknown')
        expect(verdict._tag === 'Unknown' && Option.isSome(verdict.obligation)).toBe(true)
        expect(contradictions(Env, verdict, goals[name], samples.slice(0, 3))).toEqual([])
      }
    },
  )
})

describe('a built record through the codec', () => {
  const sent = { ...terms, twice: { expr: twice, result: Schema.Number } }
  /**
   * The terms a decoder refuses, each still refused for this reason. An encoded
   * `rec.make` carries each field's hold descriptor, and a sender's descriptor
   * must not grant behaviour only a Schema grants, so a record built on the way
   * and read back, which neither the result's Schema nor the environment's
   * accounts for, is refused (row 296, order step 4). That step takes the
   * descriptors out of the wire form: the three then round trip, the test of
   * each goes red, and this table goes with it.
   */
  const refused: ReadonlySet<string> = new Set<keyof typeof sent>(['sum', 'deep', 'twice'])

  it.each(Object.keys(sent) as ReadonlyArray<keyof typeof sent>)(
    '%s: the fingerprint, the printing and the answers survive, or the decoder refuses it as known',
    async name => {
      const { expr, result } = sent[name]
      const trip = codecRoundTrip(expr, { env: Env.fields, result }, samples)
      if (!refused.has(name)) return void (await trip)
      await expect(trip, `${name} decodes: take it out of \`refused\``).rejects.toMatchObject({
        _tag: 'ArtifactDecodeError',
        phase: 'schema',
        detail: 'rec.make field "x" carries a hold descriptor with no matching receiver Schema',
      })
    },
  )

  it('writes the record built once and read twice as one node', async () => {
    const [once, again] = await Promise.all(
      [sum, twice].map(expr => Effect.runPromise(Artifact.encodeExpr(expr))),
    )
    // The table holds each distinct node once, so built twice or once it is the same table.
    expect(again).toEqual(once)
    expect(once!.nodes.filter(node => JSON.stringify(node).includes('rec.make'))).toHaveLength(1)
  })
})

it('refuses a record missing a field, and a field the Schema does not have, where it is built', () => {
  expect(() => Rec.make(Point, { x: Expr.lit(1) } as never)).toThrow(/missing required field "y"/)
  expect(() =>
    Rec.make(Point, { x: Expr.lit(1), y: Expr.lit(1), z: Expr.lit(1) } as never),
  ).toThrow()
})
