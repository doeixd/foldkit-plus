import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Opt, Ord, Path, Sets, Verdict } from '@doeixd/metakit'
import * as Domain from '@doeixd/metakit/domain'
import * as Policy from '@doeixd/metakit/policy'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'

const EmptyPrincipal = Schema.Struct({})

describe('H1: NaN-admitting upper-bounded numbers inside Option / OptionFromNullOr / optional / nullable structs', () => {
  const cases = [
    {
      name: 'Schema.Option',
      row: Schema.Struct({ x: Schema.Option(Schema.Number.check(Schema.isLessThanOrEqualTo(10))) }),
      sample: { x: Option.some(Number.NaN) },
      from: (row: { readonly x: Path.PathAccessor<any, any> }) => Opt.isSome(row.x),
      to: (row: { readonly x: Path.PathAccessor<any, any> }) => Ord.lte(row.x, 10),
    },
    {
      name: 'Schema.OptionFromNullOr',
      row: Schema.Struct({
        x: Schema.OptionFromNullOr(Schema.Number.check(Schema.isLessThanOrEqualTo(10))),
      }),
      sample: { x: Option.some(Number.NaN) },
      from: (row: { readonly x: Path.PathAccessor<any, any> }) => Opt.isSome(row.x),
      to: (row: { readonly x: Path.PathAccessor<any, any> }) => Ord.lte(row.x, 10),
    },
    {
      name: 'Schema.optional',
      row: Schema.Struct({
        x: Schema.optional(Schema.Number.check(Schema.isLessThanOrEqualTo(10))),
      }),
      sample: { x: Number.NaN },
      from: (row: { readonly x: Path.PathAccessor<any, any> }) => Opt.isSome(row.x),
      to: (row: { readonly x: Path.PathAccessor<any, any> }) => Ord.lte(row.x, 10),
    },
    {
      name: 'Schema.optionalKey',
      row: Schema.Struct({
        x: Schema.optionalKey(Schema.Number.check(Schema.isLessThanOrEqualTo(10))),
      }),
      sample: { x: Number.NaN },
      from: (row: { readonly x: Path.PathAccessor<any, any> }) => Opt.isSome(row.x),
      to: (row: { readonly x: Path.PathAccessor<any, any> }) => Ord.lte(row.x, 10),
    },
    {
      name: 'nullable struct',
      row: Schema.Struct({
        box: Schema.NullOr(
          Schema.Struct({ n: Schema.Number.check(Schema.isLessThanOrEqualTo(10)) }),
        ),
      }),
      sample: { box: { n: Number.NaN } },
      from: (row: { readonly box: Path.PathAccessor<any, any> }) => Opt.isSome(row.box),
      to: (row: any) => Ord.lte(row.box.n, 10),
    },
  ] as const

  for (const c of cases) {
    it(`does not falsely prove True for ${c.name}`, async () => {
      expect(Schema.is(c.row)(c.sample)).toBe(true)
      const pol = Policy.make({
        row: c.row,
        principal: EmptyPrincipal,
        rules: ({ row }) => ({
          From: c.from(row as never),
          To: c.to(row as never),
        }),
      })
      const env = { row: c.sample as never, principal: {} }
      expect(Policy.allow(pol, pol.rules.From, env)).toBe(true)
      expect(Policy.allow(pol, pol.rules.To, env)).toBe(false)

      const tier3 = Policy.checkImplication(pol, pol.rules.From, pol.rules.To)
      expect(Verdict.isUnknown(tier3)).toBe(true)

      const proved = await Effect.runPromise(Prove.policyImplies(pol, pol.rules.From, pol.rules.To))
      expect(Verdict.isTrue(proved)).toBe(false)
    }, 30_000)
  }

  it('unordered catches NaN inside Option(Number) even with no schema upper bound', () => {
    const Row = Schema.Struct({ x: Schema.Option(Schema.Number) })
    const pol = Policy.make({
      row: Row,
      principal: EmptyPrincipal,
      rules: ({ row }) => ({
        From: Bool.and(Opt.isSome(row.x), Bool.not(Ord.gt(row.x, 0))) as Expr.Expr<
          { readonly row: typeof Row.Type },
          boolean
        >,
        To: Ord.lte(row.x, 0) as Expr.Expr<{ readonly row: typeof Row.Type }, boolean>,
      }),
    })
    const verdict = Policy.checkImplication(pol, pol.rules.From, pol.rules.To)
    expect(Verdict.isUnknown(verdict)).toBe(true)
    expect(Verdict.isUnknown(verdict) && verdict.reason.includes('row.x')).toBe(true)
  })

  it('still proves True for Schema.Option(Schema.Finite.check(isLessThanOrEqualTo(10)))', () => {
    const Row = Schema.Struct({
      x: Schema.Option(Schema.Finite.check(Schema.isLessThanOrEqualTo(10))),
    })
    const pol = Policy.make({
      row: Row,
      principal: EmptyPrincipal,
      rules: ({ row }) => ({
        From: Opt.isSome(row.x),
        To: Ord.lte(row.x, 10) as Expr.Expr<{ readonly row: typeof Row.Type }, boolean>,
      }),
    })
    expect(Verdict.isTrue(Policy.checkImplication(pol, pol.rules.From, pol.rules.To))).toBe(true)
  })
})

describe('H2: undeclared-reads Opaque cannot bypass onNext(always) or Policy.readable', () => {
  const Row = Schema.Struct({
    id: Domain.Text.schema,
    tenantId: Domain.Text.schema,
    status: Schema.Literals(['open', 'done']),
  })
  const Principal = Schema.Struct({
    id: Domain.Text.schema,
    tenantId: Domain.Text.schema,
    isAdmin: Schema.Boolean,
  })

  it('conjoins onNext(always) onto rules with undeclared-reads Opaque', () => {
    const customUpdate = Expr.opaque<
      Policy.PolicyUpdateEnv<typeof Row.Type, typeof Principal.Type>,
      boolean
    >({ name: 'customUpdate' }, env => env.next.status === 'done')

    const pol = Policy.make({
      row: Row,
      principal: Principal,
      always: ({ row, principal }) => ({ tenant: Eq.is(row.tenantId, principal.tenantId) }),
      rules: () => ({ Update: customUpdate }),
    })

    // Cross-tenant `next` MUST be denied by onNext(always.tenant)
    expect(
      Policy.allow(pol, pol.rules.Update, {
        row: { id: 'r1', tenantId: 't1', status: 'open' },
        next: { id: 'r1', tenantId: 't2', status: 'done' },
        principal: { id: 'u1', tenantId: 't1', isAdmin: false },
      }),
    ).toBe(false)

    // Same-tenant `next` is allowed
    expect(
      Policy.allow(pol, pol.rules.Update, {
        row: { id: 'r1', tenantId: 't1', status: 'open' },
        next: { id: 'r1', tenantId: 't1', status: 'done' },
        principal: { id: 'u1', tenantId: 't1', isAdmin: false },
      }),
    ).toBe(true)
  })

  it('rejects undeclared-reads Opaque in Policy.readable, but allows declared row/principal reads', () => {
    const Parent = Schema.Struct({ id: Domain.Text.schema })
    const rel = Relation.define({
      name: 'parent_rows',
      from: Row,
      to: Parent,
      by: r => r.id,
      key: p => p.id,
    })

    const undeclared = Expr.opaque<
      Policy.PolicyEnv<typeof Row.Type, typeof Principal.Type>,
      boolean
    >({ name: 'mysteryRead' }, env => env.row.tenantId === env.principal.tenantId)

    const polBad = Policy.make({
      row: Row,
      principal: Principal,
      rules: () => ({ Read: undeclared }),
    })
    expect(() => Policy.readable(rel, polBad, polBad.rules.Read)).toThrow('reads "next" or "input"')

    const env = Path.forEnv({ row: Row, principal: Principal })
    const declared = Expr.opaque<Policy.PolicyEnv<typeof Row.Type, typeof Principal.Type>, boolean>(
      { name: 'knownRead', reads: [env.row.tenantId, env.principal.tenantId] },
      e => e.row.tenantId === e.principal.tenantId,
    )
    const polGood = Policy.make({
      row: Row,
      principal: Principal,
      rules: () => ({ Read: declared }),
    })
    expect(() => Policy.readable(rel, polGood, polGood.rules.Read)).not.toThrow()
  })
})

describe('H3: Policy.compose refuses incompatible checks and Declaration payloads', () => {
  it('refuses contradictory numeric checks', () => {
    const RowPos = Schema.Struct({ x: Schema.Int.check(Schema.isGreaterThan(0)) })
    const RowNeg = Schema.Struct({ x: Schema.Int.check(Schema.isLessThan(0)) })
    const polA = Policy.make({
      row: RowPos,
      principal: EmptyPrincipal,
      rules: ({ row }) => ({ A: Ord.gt(row.x, 0) }),
    })
    const polB = Policy.make({
      row: RowNeg,
      principal: EmptyPrincipal,
      rules: ({ row }) => ({ B: Ord.lt(row.x, 0) }),
    })
    expect(() => Policy.compose(polA, polB)).toThrow('incompatible row schemas')
  })

  it('refuses different Expr.refine checks and accepts equivalent ones', () => {
    const Base = Schema.Struct({ x: Schema.Int })
    const RefPos = Base.pipe(Expr.refine(({ x }) => Ord.gt(x, 0)))
    const RefPos2 = Base.pipe(Expr.refine(({ x }) => Ord.gt(x, 0)))
    const RefNeg = Base.pipe(Expr.refine(({ x }) => Ord.lt(x, 0)))

    const polA = Policy.make({
      row: RefPos,
      principal: EmptyPrincipal,
      rules: ({ row }) => ({ A: Ord.gt(row.x, 0) }),
    })
    const polB = Policy.make({
      row: RefNeg,
      principal: EmptyPrincipal,
      rules: ({ row }) => ({ B: Ord.lt(row.x, 0) }),
    })
    const polC = Policy.make({
      row: RefPos2,
      principal: EmptyPrincipal,
      rules: ({ row }) => ({ C: Ord.gt(row.x, 1) }),
    })
    expect(() => Policy.compose(polA, polB)).toThrow('incompatible row schemas')
    expect(() => Policy.compose(polA, polC)).not.toThrow()
  })

  it('refuses distinct Declaration payloads (Option, Redacted, Sets.of, Arr.keyed)', () => {
    const mk = <S extends Schema.Top>(row: S, ruleName: string) =>
      Policy.make({
        row,
        principal: EmptyPrincipal,
        rules: () => ({ [ruleName]: Expr.lit(true) }),
      })

    // Option(Int) vs Option(String)
    expect(() =>
      Policy.compose(
        mk(Schema.Struct({ x: Schema.Option(Schema.Int) }), 'A'),
        mk(Schema.Struct({ x: Schema.Option(Schema.String) }), 'B') as never,
      ),
    ).toThrow('incompatible row schemas')

    // Option(Int) vs OptionFromNullOr(Int): one value, stored in two ways. A rule reads the value,
    // and `schema-same.test.ts` holds that it lowers to one text over either.
    expect(() =>
      Policy.compose(
        mk(Schema.Struct({ x: Schema.Option(Schema.Int) }), 'A'),
        mk(Schema.Struct({ x: Schema.OptionFromNullOr(Schema.Int) }), 'B'),
      ),
    ).not.toThrow()

    // Option(Int) vs Redacted(Int)
    expect(() =>
      Policy.compose(
        mk(Schema.Struct({ x: Schema.Option(Schema.Int) }), 'A'),
        mk(Schema.Struct({ x: Schema.Redacted(Schema.Int) }), 'B') as never,
      ),
    ).toThrow('incompatible row schemas')

    // Sets.of(Int) vs Sets.of(Text)
    expect(() =>
      Policy.compose(
        mk(Schema.Struct({ tags: Sets.of(Schema.Int) }), 'A'),
        mk(Schema.Struct({ tags: Sets.of(Domain.Text.schema) }), 'B') as never,
      ),
    ).toThrow('incompatible row schemas')

    // Arr.keyed by different keys
    const Item = Schema.Struct({ id: Domain.Text.schema, code: Domain.Text.schema })
    expect(() =>
      Policy.compose(
        mk(Schema.Struct({ items: Arr.keyed(Item, item => item.id) }), 'A'),
        mk(Schema.Struct({ items: Arr.keyed(Item, item => item.code) }), 'B') as never,
      ),
    ).toThrow('incompatible row schemas')

    // Equivalent fresh Declarations succeed
    expect(() =>
      Policy.compose(
        mk(
          Schema.Struct({
            opt: Schema.Option(Schema.Int),
            optNull: Schema.OptionFromNullOr(Schema.Int),
            secret: Schema.Redacted(Schema.String),
            tags: Sets.of(Schema.Int),
            items: Arr.keyed(Item, item => item.id),
          }),
          'A',
        ),
        mk(
          Schema.Struct({
            opt: Schema.Option(Schema.Int),
            optNull: Schema.OptionFromNullOr(Schema.Int),
            secret: Schema.Redacted(Schema.String),
            tags: Sets.of(Schema.Int),
            items: Arr.keyed(Item, item => item.id),
          }),
          'B',
        ),
      ),
    ).not.toThrow()
  })

  it('refuses distinct anonymous custom filters (fail-closed)', () => {
    const RowA = Schema.Struct({ x: Schema.Int.check(Schema.makeFilter(n => n > 0)) })
    const RowB = Schema.Struct({ x: Schema.Int.check(Schema.makeFilter(n => n < 0)) })
    const polA = Policy.make({
      row: RowA,
      principal: EmptyPrincipal,
      rules: () => ({ A: Expr.lit(true) }),
    })
    const polB = Policy.make({
      row: RowB,
      principal: EmptyPrincipal,
      rules: () => ({ B: Expr.lit(true) }),
    })
    expect(() => Policy.compose(polA, polB)).toThrow('incompatible row schemas')
  })
})

describe('H4: Policy.substituteNext handles bare whole-record `next` reads', () => {
  const Row = Schema.Struct({ ownerId: Schema.String, status: Schema.String })

  it('applies proposed writes when substituting bare `next` in Eq.is(next, row)', () => {
    const pol = Policy.make({
      row: Row,
      principal: EmptyPrincipal,
      rules: ({ row, next }) => ({ Unchanged: Eq.is(next, row) }),
    })

    const subChanged = Policy.substituteNext(pol.rules.Unchanged, { ownerId: Expr.lit('u2') })
    expect(
      Policy.allow(pol, pol.rules.Unchanged, {
        row: { ownerId: 'u1', status: 'open' },
        next: { ownerId: 'u2', status: 'open' },
        principal: {},
      }),
    ).toBe(false)
    expect(
      Expr.evaluate(subChanged, { row: { ownerId: 'u1', status: 'open' }, principal: {} }),
    ).toBe(false)

    const subSame = Policy.substituteNext(pol.rules.Unchanged, { ownerId: Expr.lit('u1') })
    expect(Expr.evaluate(subSame, { row: { ownerId: 'u1', status: 'open' }, principal: {} })).toBe(
      true,
    )

    // Empty writes still rewrites bare `next` to `row`
    const subEmpty = Policy.substituteNext(pol.rules.Unchanged, {})
    expect(Expr.evaluate(subEmpty, { row: { ownerId: 'u1', status: 'open' }, principal: {} })).toBe(
      true,
    )
  })

  it('throws fail-closed when substituting writes into bare `next` without a plain struct AST', () => {
    const UnionRow = Schema.Union([
      Schema.Struct({ _tag: Schema.Literal('A'), x: Schema.Int }),
      Schema.Struct({ _tag: Schema.Literal('B'), x: Schema.Int }),
    ])
    const pol = Policy.make({
      row: UnionRow,
      principal: EmptyPrincipal,
      rules: ({ row, next }) => ({ Unchanged: Eq.is(next, row) }),
    })
    expect(() => Policy.substituteNext(pol.rules.Unchanged, { x: Expr.lit(2) } as never)).toThrow(
      'cannot substitute writes into whole-record "next" read',
    )
  })
})

describe('M1: slicesOf / policySlices only include inputSchema when checked rules read input', () => {
  const Row = Schema.Struct({ x: Schema.Int })
  const Principal = Schema.Struct({ id: Domain.Text.schema })
  const UnsatInput = Schema.Struct({
    n: Schema.Int.check(Schema.isGreaterThan(10), Schema.isLessThan(0)),
  })

  it('does not let unsatisfiable inputSchema corrupt non-input rules in Tier 3 or Z3', async () => {
    const pol = Policy.make({
      row: Row,
      principal: Principal,
      input: UnsatInput,
      rules: ({ row, input }) => ({
        Read: Ord.gt(row.x, 0),
        Write: Ord.gt(row.x, 100),
        UsesInput: Ord.gt(input.n, 0),
      }),
    })

    expect(Policy.allow(pol, pol.rules.Read, { row: { x: 5 }, principal: { id: 'a' } })).toBe(true)
    expect(Policy.allow(pol, pol.rules.Write, { row: { x: 5 }, principal: { id: 'a' } })).toBe(
      false,
    )

    // Non-input rules are NOT falsely dead and Read does NOT falsely imply Write
    expect(Verdict.isFalse(Policy.checkConsistent(pol, pol.rules.Read))).toBe(false)
    expect(Verdict.isTrue(Policy.checkImplication(pol, pol.rules.Read, pol.rules.Write))).toBe(
      false,
    )

    const readConsistent = await Effect.runPromise(Prove.policyConsistent(pol, pol.rules.Read))
    expect(Verdict.isTrue(readConsistent)).toBe(true)

    const implies = await Effect.runPromise(
      Prove.policyImplies(pol, pol.rules.Read, pol.rules.Write),
    )
    expect(Verdict.isFalse(implies)).toBe(true)

    // Input-reading rule IS provably dead
    expect(Verdict.isFalse(Policy.checkConsistent(pol, pol.rules.UsesInput))).toBe(true)
    const inputConsistent = await Effect.runPromise(
      Prove.policyConsistent(pol, pol.rules.UsesInput),
    )
    expect(Verdict.isFalse(inputConsistent)).toBe(true)
  }, 30_000)

  it('policyAllConsistent reports ok: true when all non-input rules are reachable despite unsatisfiable input', async () => {
    const pol = Policy.make({
      row: Row,
      principal: Principal,
      input: UnsatInput,
      rules: ({ row }) => ({
        Read: Ord.gt(row.x, 0),
        Write: Ord.gt(row.x, 100),
      }),
    })
    const report = await Effect.runPromise(Prove.policyAllConsistent(pol))
    expect(report.ok).toBe(true)
    expect(report.unreachable).toEqual([])
  }, 30_000)
})
