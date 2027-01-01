/**
 * An operation generic in a Schema (`Operation.define({ id, over })`): one
 * definition, one implementation and one lowering, and each instantiation an
 * ordinary operation at its Schemas to every reader.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Ord, Path, Verdict } from '../src/index.js'
import { Abstract } from '../src/abstract.js'
import * as Artifact from '../src/artifact.js'
import * as Conformance from '../src/conformance.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'
import { lowering, lowerings, piece } from '../src/operationSql.js'
import * as Prove from '../src/prove.js'
import * as Sql from '../src/sql.js'
import type { StoredOptions } from '../src/sqlStored.js'
import * as Temporal from '../src/temporal.js'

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
    expect(atQty.text).toContain('max(("q" + 0), ')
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
    expect(Path.nodeOf(kept)._tag).toBe('Path')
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

describe('two instantiations where they meet (row 237)', () => {
  const scope = { owner: 'generic', where: 'operation-generic.test.ts' }
  const names = (owed: ReadonlyArray<{ readonly name: string }>) => owed.map(each => each.name)

  it("leaves an instantiation's law open under another instantiation's evidence", () => {
    const atQty = Conformance.checkOperation(larger(Qty), js)
    expect(atQty.ok).toBe(true)
    expect(Conformance.checkOperation(larger(Schema.Number), js).ok).toBe(false)
    const atNumber = Conformance.lawObligations([larger(Schema.Number)], [js])
    expect(() =>
      Temporal.evidence(scope, { owed: atNumber, discharges: atQty.discharges }),
    ).toThrow('owes no obligation')
    const owed = Conformance.lawObligations([larger(Qty), larger(Schema.Number)], [js])
    const report = Temporal.report(Temporal.evidence(scope, { owed, discharges: atQty.discharges }))
    expect(report.ok).toBe(false)
    expect(report.open.map(each => each.obligation.name)).toEqual(names(atNumber))
  })

  it("owes each instantiation's own claims, which its own check closes", () => {
    const owed = Conformance.lawObligations([larger(Qty), larger(Schema.Number)], [js])
    expect(new Set(names(owed)).size).toBe(6)
    const own = Conformance.lawObligations([larger(Qty)], [js])
    const discharges = Conformance.checkOperation(larger(Qty), js).discharges
    expect(discharges.map(each => each.obligation).sort()).toEqual(names(own).sort())
    expect(Temporal.report(Temporal.evidence(scope, { owed: own, discharges })).ok).toBe(true)
  })

  it('names two builds of one Schema alike, and an operation at fixed Schemas as before', () => {
    const QtyAgain = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
    expect(names(Conformance.lawObligations([larger(QtyAgain)], [js]))).toEqual(
      names(Conformance.lawObligations([larger(Qty)], [js])),
    )
    const fixed = Operation.define({
      id: 'qty.fixed',
      args: [Qty, Qty],
      returns: Qty,
      claims: { commutative: true },
    })
    expect(names(Conformance.lawObligations([fixed], [js]))).toEqual([
      'law:qty.fixed@1/commutative/js',
    ])
  })

  it('names a Schema with no interface for its descriptor alone', () => {
    const Odd = Schema.Number.check(Schema.makeFilter((n: number) => n % 2 === 1))
    const once = names(Conformance.lawObligations([larger(Odd)], [js]))
    const OddAgain = Schema.Number.check(Schema.makeFilter((n: number) => n % 2 === 1))
    const again = names(Conformance.lawObligations([larger(OddAgain)], [js]))
    expect(once).toHaveLength(3)
    expect(once.filter(name => again.includes(name))).toEqual([])
    expect(names(Conformance.lawObligations([larger(Odd)], [js]))).toEqual(once)
  })

  it('collects both instantiations from an expression', () => {
    const both = Bool.and(
      Ord.gt(larger(Qty)($.q, $.r), 5),
      Eq.is(larger(Schema.String)($.name, $.other), 'b'),
    )
    expect(new Set(names(Conformance.lawObligations(both, [js]))).size).toBe(6)
  })

  const foreignCallees = (node: Node.Node): ReadonlyArray<Node.ForeignOp> =>
    Node.$is('Call')(node)
      ? [...(Node.isForeign(node.op) ? [node.op] : []), ...node.args.flatMap(foreignCallees)]
      : []

  it('round-trips a Language of two instantiations through a registry and a decoded artifact', async () => {
    const language = Language.make({ qty: { atQty: larger(Qty), atText: larger(Schema.String) } })
    const registry = await run(Artifact.registry(language))
    expect(registry.operations.get('qty.larger@1')).toEqual(language.operations)
    const both = Bool.and(
      Ord.gt(larger(Qty)($.q, $.r), 5),
      Eq.is(larger(Schema.String)($.name, $.other), 'b'),
    )
    const wire = await run(Artifact.encodeExpr(both))
    const decoded = await run(
      Artifact.decodeForSchema(wire, {
        schema: State,
        result: Schema.NullOr(Schema.Boolean),
        registry,
      }),
    )
    expect(foreignCallees(Path.nodeOf(decoded))).toEqual([
      larger(Qty).descriptor,
      larger(Schema.String).descriptor,
    ])
    expect(Expr.evaluate(decoded, state, { foreign: js })).toBe(true)
  })

  it('holds two instantiations of one signature as one entry', async () => {
    const QtyAgain = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
    const registry = await run(Artifact.registry(larger(Qty), larger(QtyAgain)))
    expect(registry.operations.get('qty.larger@1')).toEqual([larger(Qty)])
    // A signature holds no claims: two instantiations claiming apart at one signature are one entry.
    const claimedAt = Operation.define({
      id: 'qty.claimedAt',
      over: <S extends Schema.Codec<number>>(of: S) => ({
        args: [of, of],
        returns: of,
        claims: of === Qty ? { commutative: true } : {},
      }),
    })
    const both = await run(Artifact.registry(claimedAt(Qty), claimedAt(QtyAgain)))
    expect(both.operations.get('qty.claimedAt@1')).toEqual([claimedAt(Qty)])
  })

  it('refuses a call whose signature no registered instantiation has', async () => {
    const language = Language.make({ qty: { atQty: larger(Qty), atText: larger(Schema.String) } })
    const registry = await run(Artifact.registry(language))
    const wire = await run(Artifact.encodeExpr(Ord.gt(larger(Schema.Number)($.q, $.r), 5)))
    const refused = await run(
      Effect.flip(
        Artifact.decodeForSchema(wire, {
          schema: State,
          result: Schema.NullOr(Schema.Boolean),
          registry,
        }),
      ),
    )
    expect(refused).toMatchObject({ _tag: 'UnknownOperationError', op: 'qty.larger@1' })
  })

  it("still refuses K38's conflicts: a fixed operation, or another generic, under the same id", async () => {
    const fixed = Operation.define({ id: 'qty.larger', args: [Qty, Qty], returns: Qty })
    const other = Operation.define({
      id: 'qty.larger',
      over: <S extends Schema.Codec<number>>(of: S) => ({ args: [of, of], returns: of }),
    })
    for (const second of [fixed, other(Schema.Number)]) {
      const refused = await run(Effect.flip(Artifact.registry(larger(Qty), second)))
      expect(refused).toMatchObject({ _tag: 'DuplicateOperationError', op: 'qty.larger@1' })
    }
  })

  it("keys an implementation's identity by the generic, and refuses one instantiation in its place", async () => {
    const fingerprint = await run(Artifact.fingerprint(larger(Qty)($.q, $.r)))
    const reader = { id: 'test', version: '1' }
    const key = await run(
      Artifact.evidenceKey({
        fingerprint,
        reader,
        requiredForeignOps: ['qty.larger@1'],
        foreignIdentities: [[larger, Option.some('js-1')]],
      }),
    )
    expect(Option.isSome(key)).toBe(true)
    const stored: StoredOptions = { loweringIdentities: [[larger, 'sql-1']] }
    expect(stored.loweringIdentities).toHaveLength(1)
    expect(() =>
      Artifact.evidenceKey({
        fingerprint,
        reader,
        foreignIdentities: [[larger(Qty), Option.some('js-1')]],
      }),
    ).toThrow('give the generic operation')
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
