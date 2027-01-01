import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Conformance from '../src/conformance.js'
import { Expr, Node, Path } from '../src/index.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'
import * as OperationSql from '../src/operationSql.js'

const Flags = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2147483647 }))

const flagsOr = Operation.define({
  id: 'flags.or',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: {
    commutative: true,
    associative: true,
    idempotent: true,
    identity: { value: 0, side: 'both' },
  },
})

const flagsXor = Operation.define({
  id: 'flags.xor',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: {
    commutative: true,
    associative: true,
    identity: { value: 0, side: 'both' },
    invertible: { inverse: 'self' },
  },
})

const flagsClamp = Operation.define({
  id: 'flags.clamp',
  version: 1,
  args: [Flags, Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: { monotone: ['up', 'none', 'none'] },
})

const impls = Operation.implementations(
  'operation',
  Operation.implement(flagsOr, (a, b) => (a as number) | (b as number)),
  Operation.implement(flagsXor, (a, b) => (a as number) ^ (b as number)),
  Operation.implement(flagsClamp, (x, lo, hi) =>
    Math.min(hi as number, Math.max(lo as number, x as number)),
  ),
)

describe('Operation.define (Phase 4 bout 4.4)', () => {
  it('builds a typed callable expression carrying the ForeignOp descriptor', () => {
    const State = Schema.Struct({ granted: Flags, extra: Flags })
    const $ = Path.from(State)
    const call = flagsOr($.granted, 4)
    expect(Path.nodeOf(call)._tag).toBe('Call')
    expect(flagsOr.descriptor.id).toBe('flags.or')
    expect(flagsOr.descriptor.version).toBe(1)
    expect(flagsOr.descriptor.returns).toBe('number')
    expect(flagsOr.descriptor.claims.commutative).toBe(true)
    expect(flagsOr.descriptor.claims.identity).toEqual({ value: 0, side: 'both' })

    expect(Expr.evaluate(call, { granted: 1, extra: 2 }, { foreign: impls })).toBe(5)
    expect(
      Expr.evaluate(flagsOr($.granted, $.extra), { granted: 1, extra: 2 }, { foreign: impls }),
    ).toBe(3)
    expect(
      Expr.evaluate(flagsClamp($.granted, 0, 10), { granted: 42, extra: 0 }, { foreign: impls }),
    ).toBe(10)
  })

  it('enforces argument and result Schemas at evaluation time', () => {
    const State = Schema.Struct({ x: Schema.Number })
    const $ = Path.from(State)
    const outOfRangeArg = Expr.evalResult(flagsOr($.x, 1), { x: 2147483648 }, { foreign: impls })
    expect(Result.isFailure(outOfRangeArg)).toBe(true)
    if (Result.isFailure(outOfRangeArg)) {
      expect(outOfRangeArg.failure.reason).toBe('ill-typed')
      expect(outOfRangeArg.failure.detail).toContain(
        'flags.or@1: argument 1 is 2147483648, outside its Schema (Expected a value between 0 and 2147483647)',
      )
    }

    const badImpl = Operation.implementations(
      'operation',
      Operation.implement(flagsOr, () => -1),
    )
    const outOfRangeResult = Expr.evalResult(flagsOr(1, 2), {}, { foreign: badImpl })
    expect(Result.isFailure(outOfRangeResult)).toBe(true)
    if (Result.isFailure(outOfRangeResult)) {
      expect(outOfRangeResult.failure.reason).toBe('ill-typed')
      expect(outOfRangeResult.failure.detail).toContain(
        'flags.or@1: the implementation gave -1, outside its result Schema (Expected a value between 0 and 2147483647)',
      )
    }
  })

  it('checks an argument whose Schema accepts different scalar kinds', () => {
    const Value = Schema.Union([Schema.Boolean, Schema.Int])
    const present = Operation.validate(
      Operation.define({
        id: 'flags.present',
        version: 1,
        args: [Value],
        returns: Schema.Boolean,
        nulls: 'strict',
      }),
    )
    const foreign = Operation.implementations(
      'mixed scalars',
      Operation.implement(present, value => (typeof value === 'boolean' ? value : value > 0)),
    )
    const state = Schema.Struct({ value: Value })
    const call = present(Path.from(state).value)
    expect(Expr.evaluate(call, { value: true }, { foreign })).toBe(true)
    expect(Expr.evaluate(call, { value: -1 }, { foreign })).toBe(false)
    expect(Result.getFailure(Expr.evalResult(call, { value: 0.5 }, { foreign }))).toMatchObject({
      value: { reason: 'ill-typed' },
    })
  })

  it('refuses invalid declarations with exact error messages', () => {
    expect(() =>
      Operation.define({
        id: 'num.half' as never,
        version: 1,
        args: [Flags],
        returns: Flags,
        nulls: 'strict',
      }),
    ).toThrow(
      '[metakit] Operation.define: "num.half" is under the core prefix "num."; choose an id outside bool., eq., null., ord., num., time., str., arr., set., rec., rows.',
    )

    expect(() =>
      Operation.define({
        id: 'flags.bad',
        version: 0,
        args: [Flags],
        returns: Flags,
        nulls: 'strict',
      }),
    ).toThrow(
      '[metakit] Operation.define: the version of "flags.bad" is 0; a version is a positive integer, and a changed meaning takes a new one.',
    )
  })

  // Rule 28: the Schema walk is a reader. `define` builds these without a word, and
  // `validate` refuses each with the message `define` gave before the walk moved.
  const malformed = [
    {
      name: 'an argument Schema no operation takes',
      op: Operation.define({ id: 'geo.near', args: [Schema.Date], returns: Schema.Boolean }),
      message:
        /\[metakit\] Operation\.define: argument 1 of "geo\.near" holds .*; an operation takes and gives numbers, booleans, text, structs, or tagged unions\./,
    },
    {
      name: 'a result Schema no operation gives',
      op: Operation.define({ id: 'geo.at', args: [Schema.Number], returns: Schema.Date }),
      message:
        /\[metakit\] Operation\.define: result of "geo\.at" holds .*; an operation takes and gives/,
    },
    {
      name: 'an argument Schema that decodes from another form',
      op: Operation.define({
        id: 'x.parse',
        args: [Schema.NumberFromString],
        returns: Schema.Number,
      }),
      message:
        /\[metakit\] Operation\.define: argument 1 of "x\.parse" decodes from another form \(.*\); declare the Schema of the value as stored, such as Schema\.Number\./,
    },
    {
      name: 'an identity outside the argument Schema',
      op: Operation.define({
        id: 'flags.badId',
        args: [Flags, Flags],
        returns: Flags,
        claims: { identity: { value: -1, side: 'both' } },
      }),
      message:
        '[metakit] Operation.define: the identity of "flags.badId" is -1, which its first argument Schema does not admit (an integer, a value between 0 and 2147483647).',
    },
    {
      name: 'an identity outside the result Schema',
      op: Operation.define({
        id: 'flags.badRight',
        args: [Schema.Number, Schema.Number],
        returns: Flags,
        claims: { identity: { value: -1, side: 'both' } },
      }),
      message:
        '[metakit] Operation.define: the identity of "flags.badRight" is -1, which its result Schema does not admit (an integer, a value between 0 and 2147483647).',
    },
    {
      name: 'an absorbing value outside the argument Schema',
      op: Operation.define({
        id: 'flags.badAbs',
        args: [Flags, Flags],
        returns: Flags,
        claims: { absorbing: { value: -1, result: 0, side: 'both' } },
      }),
      message:
        '[metakit] Operation.define: the absorbing value of "flags.badAbs" is -1, which its first argument Schema does not admit (an integer, a value between 0 and 2147483647).',
    },
    {
      name: 'an absorbing result outside the result Schema',
      op: Operation.define({
        id: 'flags.badAbsResult',
        args: [Flags, Flags],
        returns: Flags,
        claims: { absorbing: { value: 0, result: -1, side: 'both' } },
      }),
      message:
        '[metakit] Operation.define: the absorbing result of "flags.badAbsResult" is -1, which its result Schema does not admit (an integer, a value between 0 and 2147483647).',
    },
  ]

  it.each(malformed)('validate refuses $name, which define builds', ({ op, message }) => {
    expect(() => Operation.validate(op)).toThrow(message)
    expect(() => Language.make({ geo: { op } })).toThrow(message)
    expect(() => Conformance.checkOperation(op, Operation.implementations('none'))).toThrow(message)
  })

  it('validate returns a well-formed operation as it was given', () => {
    expect(Operation.validate(flagsOr)).toBe(flagsOr)
    expect(Operation.validate(flagsXor)).toBe(flagsXor)
  })

  it('describes and compares operations across boundaries', () => {
    const descA = Operation.describe(flagsOr)
    const descB = Operation.describe(flagsOr)
    expect(Operation.compare(descA, descB)).toEqual(Option.none())

    const changedClaims = Operation.describe(
      Operation.define({
        id: 'flags.or',
        version: 1,
        args: [Flags, Flags],
        returns: Flags,
        nulls: 'strict',
        claims: { commutative: true },
      }),
    )
    expect(Operation.compare(descA, changedClaims)).toEqual(Option.some('claims differ'))

    const descXor = Operation.describe(flagsXor)
    expect(descXor.claims.invertible).toEqual({ inverse: 'self' })
    expect(Node.foreignName(flagsXor.descriptor)).toBe('flags.xor@1')
  })

  it('implements operations in a named table and refuses duplicates (bout 4.5)', () => {
    const page = Operation.implementations(
      'page',
      Operation.implement(flagsOr, (a, b) => a | b),
      Operation.implement(flagsXor, (a, b) => a ^ b),
    )
    expect(Operation.implementationsMeta(page).name).toBe('page')
    expect(Expr.evaluate(flagsOr(1, 4), {}, { foreign: page })).toBe(5)
    expect(Expr.evaluate(flagsXor(5, 3), {}, { foreign: page })).toBe(6)

    // Throwing in an implementation becomes a `failed` refusal.
    const failing = Operation.implementations(
      'failing',
      Operation.implement(flagsOr, () => {
        throw new Error('boom')
      }),
    )
    const res = Expr.evalResult(flagsOr(1, 2), {}, { foreign: failing })
    expect(Result.isFailure(res)).toBe(true)
    if (Result.isFailure(res)) {
      expect(res.failure.reason).toBe('failed')
      expect(res.failure.detail).toContain('boom')
    }

    expect(() =>
      Operation.implementations(
        'page',
        Operation.implement(flagsOr, (a, b) => a | b),
        Operation.implement(flagsOr, (a, b) => a | b),
      ),
    ).toThrow(
      '[metakit] Operation.implementations: "flags.or@1" is implemented twice in "page"; pass one implementation per operation and version.',
    )
  })

  it('lowers operations to SQL pieces per dialect and refuses missing or duplicate lowerings (bout 4.5)', () => {
    const orSql = OperationSql.lowering(flagsOr, {
      sqlite: (a, b) => OperationSql.piece`(${a} | ${b})`,
      postgres: (a, b) => OperationSql.piece`(${a} | ${b})`,
      aggregate: { postgres: x => OperationSql.piece`bit_or(${x})` },
    })
    const xorSql = OperationSql.lowering(flagsXor, {
      sqlite: (a, b) => OperationSql.piece`((${a} | ${b}) - (${a} & ${b}))`,
      postgres: (a, b) => OperationSql.piece`(${a} # ${b})`,
    })
    const server = OperationSql.lowerings(orSql, xorSql)

    const render = (dialect: OperationSql.SqlDialect, op: Node.ForeignOp) =>
      Result.getOrThrow(
        server.renderCall(dialect, op, ['"a"', '"b"'], Result.succeed, parts => parts.join('')),
      )
    // A lowering is written in parentheses of its own, whatever it wrote.
    expect(render('sqlite', flagsOr.descriptor)).toBe('(("a" | "b"))')
    expect(render('sqlite', flagsXor.descriptor)).toBe('((("a" | "b") - ("a" & "b")))')
    expect(render('postgres', flagsXor.descriptor)).toBe('(("a" # "b"))')

    const missingDialect = server.forDialect('postgres', flagsClamp.descriptor)
    expect(Result.isFailure(missingDialect)).toBe(true)
    if (Result.isFailure(missingDialect)) {
      expect(missingDialect.failure.message).toContain('no postgres lowering of "flags.clamp@1"')
    }

    const missingAgg = server.aggregateForDialect('sqlite', flagsOr.descriptor)
    expect(Result.isFailure(missingAgg)).toBe(true)
    if (Result.isFailure(missingAgg)) {
      expect(missingAgg.failure.message).toContain(
        'Arr.reduce over "flags.or@1" has no sqlite aggregate',
      )
    }

    expect(() => OperationSql.lowerings(orSql, orSql)).toThrow(
      '[metakit/sql] lowerings: "flags.or@1" is lowered twice; pass one lowering per operation and version.',
    )
  })
})
