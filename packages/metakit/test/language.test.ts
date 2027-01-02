import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Conformance from '../src/conformance.js'
import * as Expr from '../src/expr.js'
import * as Language from '../src/language.js'
import * as LanguageSql from '../src/language/sql.js'
import * as Num from '../src/ops/num.js'
import * as Operation from '../src/operation.js'
import * as OperationSql from '../src/operationSql.js'
import * as Path from '../src/path.js'
import * as Transition from '../src/transition.js'

const Mask = Schema.Int

const flagsOr = Operation.define({
  id: 'flags.or',
  version: 1,
  args: [Mask, Mask] as const,
  returns: Mask,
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
  args: [Mask, Mask] as const,
  returns: Mask,
  nulls: 'strict',
  claims: {
    commutative: true,
    associative: true,
    identity: { value: 0, side: 'both' },
    invertible: { inverse: 'self' },
  },
})

const Permissions = Language.make({
  flags: {
    or: flagsOr,
    xor: flagsXor,
  },
})

const orBinding = Operation.implement(flagsOr, (a, b) => a | b)
const xorBinding = Operation.implement(flagsXor, (a, b) => a ^ b)
const serverImpl = Operation.implementations('server', orBinding, xorBinding)

describe('metakit/language (Phase 9 Bout 9.1)', () => {
  it('implements families exhaustively and evaluates expressions mixing Num and language operations', () => {
    const State = Schema.Struct({ mask: Mask, extra: Mask })
    const addRole = Transition.make({
      state: State,
      input: Schema.Struct({ grant: Mask }),
      when: () => true,
      apply: ({ state, input }) => [
        Transition.set(
          state.mask,
          Permissions.families.flags.or(state.mask, Num.add(input.grant, 0)),
        ),
      ],
    })

    const foreign = Language.complete(Permissions, serverImpl)
    expect(foreign).toBe(serverImpl)

    const stepped = Transition.step(
      addRole,
      { mask: 0b001, extra: 0 },
      { grant: 0b100 },
      undefined,
      { foreign },
    )
    expect(Result.isSuccess(stepped)).toBe(true)
    if (Result.isSuccess(stepped)) {
      expect(stepped.success.state.mask).toBe(0b101)
    }
  })

  it('names every missing operation when checking an incomplete table', () => {
    const empty = Operation.implementations('empty')
    expect(() =>
      // @ts-expect-error: flags.or@1 and flags.xor@1 are missing
      Language.complete(Permissions, empty),
    ).toThrow(
      'Language.complete("empty"): missing implementations for "flags.or@1", "flags.xor@1".',
    )
  })

  it('a partial table evaluates its subset and refuses evaluation of an omitted operation', () => {
    const Env = Schema.Struct({ a: Mask, b: Mask })
    const P = Path.from(Env)
    const pageImpl = Operation.implementations('page', orBinding)

    expect(
      Expr.evaluate(Permissions.families.flags.or(P.a, P.b), { a: 1, b: 2 }, { foreign: pageImpl }),
    ).toBe(3)
    expect(() =>
      Expr.evaluate(
        Permissions.families.flags.xor(P.a, P.b),
        { a: 1, b: 2 },
        { foreign: pageImpl },
      ),
    ).toThrow(/flags\.xor@1: no implementation was given/)
  })

  it('sql validates dialect lowerings and refuses a missing lowering by name', () => {
    const partial = OperationSql.lowerings(
      OperationSql.lowering(flagsOr, {
        sqlite: (a, b) => OperationSql.piece`(${a} | ${b})`,
        postgres: (a, b) => OperationSql.piece`(${a} | ${b})`,
      }),
    )

    expect(() => LanguageSql.sql(Permissions, 'sqlite', partial)).toThrow(
      /no sqlite lowering of "flags\.xor@1"/,
    )

    const full = OperationSql.lowerings(
      OperationSql.lowering(flagsOr, {
        sqlite: (a, b) => OperationSql.piece`(${a} | ${b})`,
        postgres: (a, b) => OperationSql.piece`(${a} | ${b})`,
      }),
      OperationSql.lowering(flagsXor, {
        sqlite: (a, b) => OperationSql.piece`((${a} | ${b}) - (${a} & ${b}))`,
        postgres: (a, b) => OperationSql.piece`(${a} # ${b})`,
      }),
    )

    expect(LanguageSql.sql(Permissions, 'sqlite', full)).toBe(full)
    expect(LanguageSql.sql(Permissions, 'postgres', full)).toBe(full)
  })

  it('describes every operation and collects its law obligations', () => {
    const described = Language.describe(Permissions)
    expect(described.map(d => `${d.id}@${d.version}`)).toEqual(['flags.or@1', 'flags.xor@1'])

    const obligations = Conformance.lawObligations(Permissions, [serverImpl], {
      dialects: ['sqlite'],
    })
    const names = obligations.map(o => o.name)
    expect(names).toContain('law:flags.or@1/commutative/server')
    expect(names).toContain('law:flags.xor@1/invertible/server')
    expect(names).toContain('law:flags.or@1/parity/sqlite')
  })
})

describe("Language.restrict takes the language's own members", () => {
  const other = Language.make({ flags: { or: flagsOr } })

  it('keeps the named members under the names given', () => {
    const only = Language.restrict(Permissions, {
      flags: { or: Permissions.families.flags.or },
    })
    expect(only.operations).toEqual([flagsOr])
    expect(only.families.flags.or).toBe(flagsOr)
  })

  it("refuses a member of another language that is not this one's", () => {
    const stranger = Operation.define({
      id: 'flags.and',
      version: 1,
      args: [Mask, Mask] as const,
      returns: Mask,
      nulls: 'strict',
    })
    expect(() =>
      // @ts-expect-error a foreign operation is not a member of the family
      Language.restrict(Permissions, { flags: { and: stranger } }),
    ).toThrow(/"flags.and" is not an operation of the language's family "flags"/)
  })

  it('refuses a member filed under a key other than its own', () => {
    const two = Language.make({ a: { or: flagsOr, xor: flagsXor } })
    expect(() =>
      // @ts-expect-error the member is `or`, not `fee`
      Language.restrict(two, { a: { fee: two.families.a.or } }),
    ).toThrow(/"a.fee" is not an operation/)
    expect(() =>
      // @ts-expect-error one member under two keys is not a selection
      Language.restrict(two, { a: { or: two.families.a.or, xor: two.families.a.or } }),
    ).toThrow(/"a.xor" is not an operation/)
  })

  it('refuses a member of a different family of the same language', () => {
    const two = Language.make({ a: { or: flagsOr }, b: { xor: flagsXor } })
    expect(() =>
      // @ts-expect-error a member of family b is not a member of family a
      Language.restrict(two, { a: { xor: two.families.b.xor } }),
    ).toThrow(/"a.xor" is not an operation/)
  })

  it('refuses a family the language lacks', () => {
    expect(() =>
      // @ts-expect-error no family "nope"
      Language.restrict(other, { nope: {} }),
    ).toThrow(/unknown family "nope"/)
  })
})
