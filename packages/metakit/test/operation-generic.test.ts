/**
 * An operation generic in a Schema (`Operation.define({ id, over })`): one
 * definition, one implementation and one lowering, and each instantiation an
 * ordinary operation at its Schemas to every reader.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Ord, Path, Verdict } from '../src/index.js'
import { Abstract } from '../src/abstract.js'
import * as Artifact from '../src/artifact.js'
import * as Conformance from '../src/conformance.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'
import { lowering, lowerings, piece } from '../src/operationSql.js'
import * as Prove from '../src/prove.js'
import * as Sql from '../src/sql.js'

const Qty = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))

const larger = Operation.define({
  id: 'qty.larger',
  over: <S extends Schema.Codec<number> | Schema.Codec<string>>(of: S) => ({
    args: [of, of],
    returns: of,
    claims: { commutative: true, idempotent: true, associative: true },
  }),
})

const js = Operation.implementations(
  'js',
  Operation.implement(larger, (x, y) => (x > y ? x : y)),
)

const State = Schema.Struct({ q: Qty, r: Qty, name: Schema.String, other: Schema.String })
const $ = Path.from(State)
const state = { q: 3, r: 7, name: 'a', other: 'b' }

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

describe('an instantiation', () => {
  it('is one operation value per Schema value, and another at another Schema', () => {
    expect(larger(Qty)).toBe(larger(Qty))
    expect(larger(Schema.String)).not.toBe(larger(Qty))
    expect(larger(Qty).descriptor.args).toEqual([Qty, Qty])
    expect(larger(Schema.String).descriptor.result).toBe(Schema.String)
  })

  it('shares the id and version, and carries the claims over gives at its Schemas', () => {
    for (const op of [larger(Qty), larger(Schema.String)]) {
      expect(op.descriptor.id).toBe('qty.larger')
      expect(op.descriptor.version).toBe(1)
      expect(op.descriptor.claims).toEqual({
        commutative: true,
        idempotent: true,
        associative: true,
      })
    }
  })

  it('is evaluated by the one implementation, and checks its own Schemas around it', () => {
    expect(Expr.evaluate(larger(Qty)($.q, $.r), state, { foreign: js })).toBe(7)
    expect(Expr.evaluate(larger(Schema.String)($.name, $.other), state, { foreign: js })).toBe('b')
    const outside = Expr.evalResult(larger(Qty)($.q, 700), state, { foreign: js })
    expect(Result.isFailure(outside) && outside.failure.detail).toContain('argument 2 is 700')
  })

  it('has a signature hash of its own, so two instantiations over one call hash apart', async () => {
    const atQty = await run(Artifact.fingerprint(larger(Qty)(null, null)))
    const atText = await run(Artifact.fingerprint(larger(Schema.String)(null, null)))
    expect(atQty).not.toBe(atText)
  })

  it('hashes alike built at two builds of one Schema', async () => {
    const QtyAgain = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
    expect(larger(QtyAgain)).not.toBe(larger(Qty))
    const first = await run(Artifact.fingerprint(larger(Qty)(null, null)))
    const second = await run(Artifact.fingerprint(larger(QtyAgain)(null, null)))
    expect(second).toBe(first)
  })

  it('is lowered to SQL by the one lowering', () => {
    const foreign = lowerings(lowering(larger, { sqlite: (a, b) => piece`max(${a}, ${b})` }))
    const { row } = Path.forEnv({ row: Schema.Struct({ q: Qty, name: Schema.String }) })
    const atQty = Result.getOrThrow(
      Sql.toWhere(Ord.gt(larger(Qty)(row.q, 5), 6), { dialect: 'sqlite', foreign }),
    )
    const atText = Result.getOrThrow(
      Sql.toValue(larger(Schema.String)(row.name, 'm'), { dialect: 'sqlite', foreign }),
    )
    expect(atQty.text).toContain('max("q", ')
    expect(atText.text).toContain('max("name", ')
  })

  it('is judged and residualized as the operation declared at its Schemas is', () => {
    const declaredAt = <S extends Schema.Codec<number> | Schema.Codec<string>>(of: S) =>
      Operation.define({
        id: 'qty.declared',
        args: [of, of],
        returns: of,
        claims: { commutative: true, idempotent: true, associative: true },
      })
    const declaredQty = declaredAt(Qty)
    const declaredText = declaredAt(Schema.String)
    const table = Operation.implementations(
      'declared',
      Operation.implement(declaredQty, (x, y) => (x > y ? x : y)),
    )
    const textTable = Operation.implementations(
      'declaredText',
      Operation.implement(declaredText, (x, y) => (x > y ? x : y)),
    )
    const trusted = Expr.RewritePolicy.trusted
    const reading = { foreign: js, rewritePolicy: trusted }
    const verdicts = [
      [
        Expr.judge(Eq.is(larger(Qty)($.q, $.q), $.q), {}, reading),
        Expr.judge(
          Eq.is(declaredQty($.q, $.q), $.q),
          {},
          { foreign: table, rewritePolicy: trusted },
        ),
      ],
      [
        Expr.judge(Eq.is(larger(Schema.String)($.name, $.name), $.name), {}, reading),
        Expr.judge(
          Eq.is(declaredText($.name, $.name), $.name),
          {},
          { foreign: textTable, rewritePolicy: trusted },
        ),
      ],
    ] as const
    for (const [generic, declared] of verdicts) expect(generic._tag).toBe(declared._tag)
    expect(Verdict.isTrue(verdicts[0][0])).toBe(true)
    const kept = Expr.residualize(larger(Qty)($.q, $.q), {}, reading)
    expect(kept.node._tag).toBe('Path')
  })

  it('is no value to the checker and the solver, as a declared operation is not', async () => {
    const Strict = Schema.Struct({ q: Qty, r: Qty })
    const s = Path.forSchema(Strict)
    const big = Ord.gt(larger(Qty)(s.q, s.r), 10)
    expect(Abstract.checkInvariant(Strict, big)._tag).toBe('Unknown')
    const proof = await run(Prove.invariant(Strict, big))
    expect(proof).toMatchObject({ _tag: 'Unknown', obligation: { value: { kind: 'unsupported' } } })
  }, 30_000)

  it('has evidence of its own: the claims hold at one Schema and fail at another', () => {
    const atQty = Conformance.checkOperation(larger(Qty), js)
    expect(atQty.ok).toBe(true)
    expect(atQty.evidence.every(each => each.descriptor === larger(Qty).descriptor)).toBe(true)
    const Signed = Schema.Number
    const atNumber = Conformance.checkOperation(larger(Signed), js)
    expect(atNumber.ok).toBe(false)
  })
})

describe('a language', () => {
  it('holds two instantiations of one generic, under its one id@version', () => {
    const language = Language.make({ qty: { atQty: larger(Qty), atText: larger(Schema.String) } })
    expect(language.operations).toHaveLength(2)
    expect(Language.complete(language, js)).toBe(js)
    expect(Language.describe(language).map(each => each.result)).toEqual([
      'an integer, a value between 0 and 100',
      'text',
    ])
  })

  it('still refuses one id defined twice', () => {
    const other = Operation.define({ id: 'qty.larger', args: [Qty, Qty], returns: Qty })
    expect(() => Language.make({ qty: { a: larger(Qty), b: other } })).toThrow(
      'appears more than once',
    )
    expect(() => Language.make({ qty: { a: larger(Qty), b: larger(Qty) } })).toThrow(
      'appears more than once',
    )
  })

  it('composes two languages holding one instantiation at two builds of one Schema', () => {
    const QtyAgain = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
    const a = Language.make({ qty: { larger: larger(Qty) } })
    const b = Language.make({ qty: { larger: larger(QtyAgain) } })
    expect(Language.compose(a, b).operations).toHaveLength(1)
    const c = Language.make({ qty: { larger: larger(Schema.String) } })
    expect(() => Language.compose(a, c)).toThrow(
      expect.objectContaining({
        detail: 'slot "qty.larger" is defined differently by both languages',
      }),
    )
  })
})

describe('defining', () => {
  it('refuses a core prefix or a bad version before any instantiation', () => {
    const over = <S extends Schema.Top>(of: S) => ({ args: [of], returns: of })
    // @ts-expect-error a core prefix
    expect(() => Operation.define({ id: 'num.wrap', over })).toThrow('core prefix')
    expect(() => Operation.define({ id: 'qty.wrap', version: 0, over })).toThrow('positive integer')
  })

  it('refuses a definition giving both over and a fixed signature', () => {
    const over = <S extends Schema.Top>(of: S) => ({ args: [of], returns: of })
    // The types reach the last overload, which holds both forms' fields; the refusal is at run time.
    expect(() => Operation.define({ id: 'qty.both', args: [Qty], returns: Qty, over })).toThrow(
      'gives both over and a fixed signature',
    )
  })

  it('binds one implementation and one lowering only to an operation or a generic made by define', () => {
    const made = (of: typeof Qty) => larger(of)
    expect(() => Operation.implement(made, (x, y) => (x > y ? x : y))).toThrow(
      'neither an operation nor a generic operation',
    )
    expect(() => lowering(made, { sqlite: a => a })).toThrow('neither an operation')
  })

  it("stores an invertible claim's inverse as its descriptor", () => {
    const add = Operation.define({ id: 'qty.add', args: [Qty, Qty], returns: Qty })
    const sub = Operation.define({
      id: 'qty.sub',
      args: [Qty, Qty],
      returns: Qty,
      claims: { invertible: { inverse: add } },
    })
    expect(sub.descriptor.claims.invertible.inverse).toBe(add.descriptor)
  })
})
