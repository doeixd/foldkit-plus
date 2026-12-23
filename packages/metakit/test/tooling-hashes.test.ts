import { createHash } from 'node:crypto'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { EMPTY_FOREIGN } from '../src/implementationTable.js'
import { Arr, Bool, Eq, Expr, Num, Ord } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as Kept from '../src/kept.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'
import * as OperationSql from '../src/operationSql.js'
import * as Policy from '../src/policy.js'
import * as Relation from '../src/relation.js'
import { normalizeRowTerm } from '../src/keptHash.js'

const { Hash } = Artifact
const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)
const failureOf = <A, E>(effect: Effect.Effect<A, E>): Promise<E> => run(Effect.flip(effect))
const canonical = (value: Artifact.Hash.Hashable): string =>
  Result.getOrThrow(Hash.canonical(value))
const recompute = (tag: string, canonicalPayload: string): string =>
  `sha256:${createHash('sha256')
    .update(`[${JSON.stringify(tag)},${canonicalPayload}]`, 'utf8')
    .digest('hex')}`

describe('definitionDomains & domain separation', () => {
  it('exposes the 11 indexed definition domains and merges them into Hash.domains', () => {
    const defTags = Object.values(Hash.definitionDomains).map(d => d.tag)
    expect(defTags).toEqual([
      'metakit/expr@4',
      'metakit/transition@7',
      'metakit/transition-spec@1',
      'metakit/operation@2',
      'metakit/fn@2',
      'metakit/machine@4',
      'metakit/migration@1',
      'metakit/relation@1',
      'metakit/policy@1',
      'metakit/kept@1',
      'metakit/language@1',
    ])
    for (const [key, domain] of Object.entries(Hash.definitionDomains)) {
      expect(Hash.domains[key as Artifact.Hash.DefinitionDomainKey]).toBe(domain)
    }
  })

  it('separates policy, kept, language, and relation domains for identical payloads', async () => {
    const payload = { x: 1 }
    const digests = await run(
      Effect.all([
        Hash.digest(Hash.domains.policy, payload),
        Hash.digest(Hash.domains.kept, payload),
        Hash.digest(Hash.domains.language, payload),
        Hash.digest(Hash.domains.relation, payload),
      ]),
    )
    expect(new Set(digests).size).toBe(4)
  })
})

describe('policyFingerprint (metakit/policy@1)', () => {
  const Doc = Schema.Struct({
    id: Schema.String,
    tenantId: Schema.String,
    ownerId: Schema.String,
    archived: Schema.Boolean,
  })
  const Principal = Schema.Struct({
    id: Schema.String,
    tenantId: Schema.String,
    role: Schema.String,
  })
  const Input = Schema.Struct({ reason: Schema.String })
  const Comment = Schema.Struct({
    id: Schema.String,
    docId: Schema.String,
    flagged: Schema.Boolean,
  })
  const docComments = Relation.define({
    name: 'docComments',
    from: Comment,
    by: c => c.docId,
    to: Doc,
    key: d => d.id,
  })

  const makePolicy = (
    options: {
      readonly swapOrder?: boolean
      readonly withInput?: boolean
      readonly row?: Schema.Top
      readonly principal?: Schema.Top
      readonly disclosureReason?: string
      readonly alwaysCond?: boolean
    } = {},
  ) => {
    const row = (options.row ?? Doc) as typeof Doc
    const principal = (options.principal ?? Principal) as typeof Principal
    const makeAlways = ({
      row: r,
      principal: p,
    }: {
      readonly row: any
      readonly principal: any
    }) => ({
      aTenant: Eq.is(r.tenantId, p.tenantId),
      zActive: options.alwaysCond === false ? Bool.not(r.archived) : Expr.lit(true),
    })
    const makeRules = ({
      row: r,
      principal: p,
    }: {
      readonly row: any
      readonly principal: any
    }) => {
      const read = Eq.is(r.ownerId, p.id)
      const audit =
        options.disclosureReason !== undefined
          ? Eq.is(
              Relation.count(
                r,
                Policy.allRows(docComments, { disclosure: options.disclosureReason }),
                c => c.flagged,
              ),
              0,
            )
          : Eq.is(p.role, 'admin')
      return options.swapOrder ? { read, audit } : { audit, read }
    }
    return options.withInput
      ? Policy.make({
          row,
          principal,
          input: Input,
          always: makeAlways,
          rules: makeRules,
        })
      : Policy.make({
          row,
          principal,
          always: makeAlways,
          rules: makeRules,
        })
  }

  it('is deterministic and invariant to rules and always map key insertion order', async () => {
    const a = makePolicy()
    const b = makePolicy({ swapOrder: true })
    const reorderedAlways = {
      ...a,
      always: { zActive: a.always.zActive, aTenant: a.always.aTenant },
    }
    const [ha, hb, hc] = await run(
      Effect.all([
        Artifact.policyFingerprint(a),
        Artifact.policyFingerprint(b),
        Artifact.policyFingerprint(reorderedAlways),
      ]),
    )
    expect(ha).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(ha).toBe(hb)
    expect(ha).toBe(hc)
  })

  it('matches independent recomputation from docs/semantics.md bytes', async () => {
    const pol = makePolicy({ disclosureReason: 'moderation count' })
    const actual = await run(Artifact.policyFingerprint(pol))
    const row = await run(Artifact.schemaInterface(pol.rowSchema))
    const principal = await run(Artifact.schemaInterface(pol.principalSchema))
    const alwaysEntries = await Promise.all(
      Object.entries(pol.always)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(async ([k, expr]) => [k, await run(Artifact.fingerprint(expr))] as const),
    )
    const ruleEntries = await Promise.all(
      Object.entries(pol.rules)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(async ([k, expr]) => [k, await run(Artifact.fingerprint(expr))] as const),
    )
    const expected = recompute(
      'metakit/policy@1',
      canonical({
        row,
        principal,
        input: null,
        always: alwaysEntries,
        rules: ruleEntries,
        disclosures: [{ rule: 'audit', relation: 'docComments', disclosure: 'moderation count' }],
      }),
    )
    expect(actual).toBe(expected)
  })

  it('changes when rowSchema, principalSchema, inputSchema, always, rules, or disclosures change', async () => {
    const base = await run(Artifact.policyFingerprint(makePolicy()))
    const withInput = await run(Artifact.policyFingerprint(makePolicy({ withInput: true })))
    const diffAlways = await run(Artifact.policyFingerprint(makePolicy({ alwaysCond: false })))
    const diffRow = await run(
      Artifact.policyFingerprint(
        makePolicy({
          row: Schema.Struct({
            id: Schema.String,
            tenantId: Schema.String,
            ownerId: Schema.String,
            archived: Schema.Boolean,
            extra: Schema.Int,
          }),
        }),
      ),
    )
    const diffPrincipal = await run(
      Artifact.policyFingerprint(
        makePolicy({
          principal: Schema.Struct({
            id: Schema.String,
            tenantId: Schema.String,
            role: Schema.String,
            level: Schema.Int,
          }),
        }),
      ),
    )
    const discA = await run(
      Artifact.policyFingerprint(makePolicy({ disclosureReason: 'audit count' })),
    )
    const discB = await run(
      Artifact.policyFingerprint(makePolicy({ disclosureReason: 'billing count' })),
    )

    expect(withInput).not.toBe(base)
    expect(diffAlways).not.toBe(base)
    expect(diffRow).not.toBe(base)
    expect(diffPrincipal).not.toBe(base)
    expect(discA).not.toBe(base)
    expect(discB).not.toBe(discA)
  })

  it('sorts disclosures canonically by (rule, relation, disclosure)', async () => {
    const pol = makePolicy()
    const d1 = { rule: 'b', relation: 'r1', disclosure: 'd1' }
    const d2 = { rule: 'a', relation: 'r2', disclosure: 'd1' }
    const d3 = { rule: 'a', relation: 'r1', disclosure: 'd2' }
    const d4 = { rule: 'a', relation: 'r1', disclosure: 'd1' }
    const h1 = await run(Artifact.policyFingerprint({ ...pol, disclosures: [d1, d2, d3, d4] }))
    const h2 = await run(Artifact.policyFingerprint({ ...pol, disclosures: [d4, d3, d2, d1] }))
    expect(h1).toBe(h2)
  })

  it('fails Unhashable(opaque) on an opaque rule and handles Schema.Redacted safely', async () => {
    const opaquePolicy = Policy.make({
      row: Doc,
      principal: Principal,
      rules: () => ({
        custom: Expr.opaque({ name: 'customCheck' }, () => true),
      }),
    })
    expect(await failureOf(Artifact.policyFingerprint(opaquePolicy))).toMatchObject({
      _tag: 'Unhashable',
      reason: 'opaque',
    })

    const SecretRow = Schema.Struct({
      id: Schema.String,
      token: Schema.Redacted(Schema.String),
    })
    const redactedPolicy = Policy.make({
      row: SecretRow,
      principal: Principal,
      rules: ({ row, principal }) => ({ read: Eq.is(row.id, principal.id) }),
    })
    const fp = await run(Artifact.policyFingerprint(redactedPolicy))
    expect(fp).toMatch(/^sha256:[0-9a-f]{64}$/)
  })
})

describe('keptFingerprint (metakit/kept@1)', () => {
  const IntRow = Schema.Struct({
    id: Schema.String,
    category: Schema.String,
    amount: Schema.Int,
    active: Schema.Boolean,
  })
  const NumRow = Schema.Struct({
    id: Schema.String,
    category: Schema.String,
    amount: Schema.Number,
    active: Schema.Boolean,
  })
  const IntList = Schema.Array(IntRow)
  const NumList = Schema.Array(NumRow)

  const addPrim = (
    options: {
      readonly id?: string
      readonly nulls?: 'strict' | 'own'
      readonly argSchema?: Schema.Top
      readonly idempotent?: boolean
    } = {},
  ) =>
    Operation.define({
      id: options.id ?? 'kept.add',
      version: 1,
      args: [options.argSchema ?? Schema.Int, options.argSchema ?? Schema.Int],
      returns: options.argSchema ?? Schema.Int,
      nulls: options.nulls ?? 'strict',
      claims: {
        commutative: true,
        associative: true,
        identity: { value: 0, side: 'both' },
        ...(options.idempotent ? { idempotent: true } : {}),
      },
    })

  const implA = (op: ReturnType<typeof addPrim>) =>
    Operation.implementations(
      'implA',
      Operation.implement(op, (a, b) => (a as number) + (b as number)),
    )
  const implB = (op: ReturnType<typeof addPrim>) =>
    Operation.implementations(
      'implB',
      Operation.implement(op, (a, b) => (b as number) + (a as number)),
    )

  it('hashes CollectionPipeline deterministically and is sensitive to source, operators, order, and SortOp.complete/limit/direction/nulls', async () => {
    const p1 = Kept.pipe(
      IntList,
      Kept.filter(IntRow, r => r.active),
      Kept.sort(IntRow, [{ by: r => r.amount, direction: 'asc', nulls: 'last' }], {
        limit: 10,
        complete: true,
      }),
    )
    const p1Copy = Kept.pipe(
      IntList,
      Kept.filter(IntRow, r => r.active),
      Kept.sort(IntRow, [{ by: r => r.amount, direction: 'asc', nulls: 'last' }], {
        limit: 10,
        complete: true,
      }),
    )
    const pIncomplete = Kept.pipe(
      IntList,
      Kept.filter(IntRow, r => r.active),
      Kept.sort(IntRow, [{ by: r => r.amount, direction: 'asc', nulls: 'last' }], {
        limit: 10,
        complete: false,
      }),
    )
    const pNoLimit = Kept.pipe(
      IntList,
      Kept.filter(IntRow, r => r.active),
      Kept.sort(IntRow, [{ by: r => r.amount, direction: 'asc', nulls: 'last' }], {
        complete: true,
      }),
    )
    const pDesc = Kept.pipe(
      IntList,
      Kept.filter(IntRow, r => r.active),
      Kept.sort(IntRow, [{ by: r => r.amount, direction: 'desc', nulls: 'last' }], {
        limit: 10,
        complete: true,
      }),
    )
    const pNullsFirst = Kept.pipe(
      IntList,
      Kept.filter(IntRow, r => r.active),
      Kept.sort(IntRow, [{ by: r => r.amount, direction: 'asc', nulls: 'first' }], {
        limit: 10,
        complete: true,
      }),
    )
    const pDiffSource = Kept.pipe(
      NumList,
      Kept.filter(NumRow, r => r.active),
      Kept.sort(NumRow, [{ by: r => r.amount, direction: 'asc', nulls: 'last' }], {
        limit: 10,
        complete: true,
      }),
    )
    const pSwapped = Kept.pipe(
      IntList,
      Kept.sort(IntRow, [{ by: r => r.amount, direction: 'asc', nulls: 'last' }], {
        limit: 10,
        complete: true,
      }),
      Kept.filter(IntRow, r => r.active),
    )

    const [h1, h1Copy, hInc, hNoLim, hDesc, hNulls, hSrc, hSwap] = await run(
      Effect.all([
        Artifact.keptFingerprint(p1),
        Artifact.keptFingerprint(p1Copy),
        Artifact.keptFingerprint(pIncomplete),
        Artifact.keptFingerprint(pNoLimit),
        Artifact.keptFingerprint(pDesc),
        Artifact.keptFingerprint(pNullsFirst),
        Artifact.keptFingerprint(pDiffSource),
        Artifact.keptFingerprint(pSwapped),
      ]),
    )

    expect(h1).toBe(h1Copy)
    expect(new Set([h1, hInc, hNoLim, hDesc, hNulls, hSrc, hSwap]).size).toBe(7)
  })

  it('covers Map, Group (with and without fold), Distinct, and fails Unhashable(opaque) on FallbackOp', async () => {
    const pMap = Kept.pipe(
      IntList,
      Kept.map(IntRow, r => Num.add(r.amount, 1)),
    )
    const pDistinct = Kept.pipe(
      IntList,
      Kept.distinct(IntRow, r => r.category),
    )
    const pGroupRaw = Kept.pipe(
      IntList,
      Kept.group(IntRow, r => r.category),
    )
    const pGroupFold = Kept.pipe(
      IntList,
      Kept.group(
        IntRow,
        r => r.category,
        Kept.sum(IntRow, r => r.amount),
      ),
    )
    const pFallback = Kept.pipe(
      IntList,
      Kept.fallback<Schema.Schema.Type<typeof IntRow>, Schema.Schema.Type<typeof IntRow>>({
        name: 'customRank',
        reason: 'non-incremental',
        keyOf: r => r.id,
        compute: rows => rows,
      }),
    )

    const [hMap, hDist, hGrpRaw, hGrpFold] = await run(
      Effect.all([
        Artifact.keptFingerprint(pMap),
        Artifact.keptFingerprint(pDistinct),
        Artifact.keptFingerprint(pGroupRaw),
        Artifact.keptFingerprint(pGroupFold),
      ]),
    )
    expect(new Set([hMap, hDist, hGrpRaw, hGrpFold]).size).toBe(4)

    const fbError = await failureOf(Artifact.keptFingerprint(pFallback))
    expect(fbError).toMatchObject({
      _tag: 'Unhashable',
      reason: 'opaque',
    })
    expect(fbError._tag === 'Unhashable' && fbError.detail).toContain('customRank')
  })

  it('covers all FoldSpec variants including integerOnly, nullable, and Reduce (excluding runtime closures)', async () => {
    const base = Kept.pipe(
      IntList,
      Kept.filter(IntRow, r => r.active),
    )
    const sumInt = Kept.pipeFold(
      base,
      Kept.sum(IntRow, r => r.amount),
    )
    const sumNotIntOnly = Kept.pipeFold(base, {
      ...Kept.sum(IntRow, r => r.amount),
      integerOnly: false,
    })
    const countAll = Kept.pipeFold(base, Kept.count())
    const countWhere = Kept.pipeFold(
      base,
      Kept.count(IntRow, r => Ord.gt(r.amount, 0)),
    )
    const countDist = Kept.pipeFold(
      base,
      Kept.countDistinct(IntRow, r => r.category),
    )
    const minOpt = Kept.pipeFold(
      base,
      Kept.min(IntRow, r => r.amount),
    )
    const minNullable = Kept.pipeFold(base, {
      ...Kept.min(IntRow, r => r.amount),
      nullable: true,
    })
    const maxOpt = Kept.pipeFold(
      base,
      Kept.max(IntRow, r => r.amount),
    )
    const maxNullable = Kept.pipeFold(base, {
      ...Kept.max(IntRow, r => r.amount),
      nullable: true,
    })
    const everyF = Kept.pipeFold(
      base,
      Kept.every(IntRow, r => r.active),
    )
    const anyF = Kept.pipeFold(
      base,
      Kept.any(IntRow, r => r.active),
    )
    const theF = Kept.pipeFold(
      base,
      Kept.the(IntRow, r => r.amount),
    )

    const allDigests = await run(
      Effect.all([
        Artifact.keptFingerprint(sumInt),
        Artifact.keptFingerprint(sumNotIntOnly),
        Artifact.keptFingerprint(countAll),
        Artifact.keptFingerprint(countWhere),
        Artifact.keptFingerprint(countDist),
        Artifact.keptFingerprint(minOpt),
        Artifact.keptFingerprint(minNullable),
        Artifact.keptFingerprint(maxOpt),
        Artifact.keptFingerprint(maxNullable),
        Artifact.keptFingerprint(everyF),
        Artifact.keptFingerprint(anyF),
        Artifact.keptFingerprint(theF),
      ]),
    )
    expect(new Set(allDigests).size).toBe(allDigests.length)

    // Reduce: primitive op sensitive to nulls/claims/signature, invariant to implementations & rewritePolicy
    const opStrict = addPrim({ nulls: 'strict' })
    const opOwn = addPrim({ nulls: 'own' })
    const opIdem = addPrim({ nulls: 'strict', idempotent: true })
    const rA = Kept.pipeFold(
      base,
      Kept.reduce(IntRow, opStrict, r => r.amount, implA(opStrict), {
        rewritePolicy: Expr.RewritePolicy.trusted,
      }),
    )
    const rB = Kept.pipeFold(
      base,
      Kept.reduce(IntRow, opStrict, r => r.amount, implB(opStrict)),
    )
    const rOwn = Kept.pipeFold(
      base,
      Kept.reduce(IntRow, opOwn, r => r.amount, implA(opOwn)),
    )
    const rIdem = Kept.pipeFold(
      base,
      Kept.reduce(IntRow, opIdem, r => r.amount, implA(opIdem)),
    )
    const [hrA, hrB, hrOwn, hrIdem] = await run(
      Effect.all([
        Artifact.keptFingerprint(rA),
        Artifact.keptFingerprint(rB),
        Artifact.keptFingerprint(rOwn),
        Artifact.keptFingerprint(rIdem),
      ]),
    )
    expect(hrA).toBe(hrB)
    expect(hrOwn).not.toBe(hrA)
    expect(hrIdem).not.toBe(hrA)

    // Reduce with derived op: sensitive to contract (e.g. ensures)
    const makeDerivedAdd = (withEnsures: boolean) => {
      const baseFn = Fn.params({ a: Schema.Int, b: Schema.Int }).returns(Schema.Int)
      const fn = withEnsures
        ? baseFn
            .ensures(({ params, result }) => Eq.is(result, Num.add(params.a, params.b)))
            .body(({ a, b }) => Num.add(a, b))
        : baseFn.body(({ a, b }) => Num.add(a, b))
      return Operation.derived({
        id: 'kept.derivedAdd',
        version: 1,
        definition: fn,
        args: p => [p.a, p.b],
        claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
      })
    }
    const dOp1 = makeDerivedAdd(false)
    const dOp2 = makeDerivedAdd(true)
    const dr1 = Kept.pipeFold(
      base,
      Kept.reduce(IntRow, dOp1, r => r.amount, EMPTY_FOREIGN),
    )
    const dr2 = Kept.pipeFold(
      base,
      Kept.reduce(IntRow, dOp2, r => r.amount, EMPTY_FOREIGN),
    )
    expect(await run(Artifact.keptFingerprint(dr1))).not.toBe(
      await run(Artifact.keptFingerprint(dr2)),
    )
  })

  it('normalizes RowTerm.binder from Kept.fromExpr for alpha-equivalence and distinguishes bound vs free paths', async () => {
    const Env = { lines: IntList, amount: Schema.Int }
    const expr1 = Expr.in(Env, ({ lines }) =>
      Arr.sum(
        lines,
        r => r.amount,
        r => r.active,
      ),
    )
    const expr2 = Expr.in(Env, ({ lines }) =>
      Arr.sum(
        lines,
        x => x.amount,
        x => x.active,
      ),
    )
    const exprFree = Expr.in(Env, ({ lines, amount }) =>
      Arr.sum(
        lines,
        () => amount,
        r => r.active,
      ),
    )
    const k1 = Kept.fromExpr(expr1).pipeline
    const k2 = Kept.fromExpr(expr2).pipeline
    const kFree = Kept.fromExpr(exprFree).pipeline

    const [h1, h2, hFree] = await run(
      Effect.all([
        Artifact.keptFingerprint(k1),
        Artifact.keptFingerprint(k2),
        Artifact.keptFingerprint(kFree),
      ]),
    )
    expect(h1).toBe(h2)
    expect(h1).not.toBe(hFree)
    // Verify unbound RowTerm passes through normalizeRowTerm unchanged
    const filterOp = Kept.filter(IntRow, r => r.active)
    expect(normalizeRowTerm(filterOp.predicate)).toBe(filterOp.predicate.node)
  })

  it('hashes JoinOp over typed and legacy Relations, with and without fold', async () => {
    const Order = Schema.Struct({ id: Schema.String, total: Schema.Int })
    const Line = Schema.Struct({ id: Schema.String, orderId: Schema.String, qty: Schema.Int })
    const relA = Relation.define({
      name: 'orderLines',
      from: Line,
      by: l => l.orderId,
      to: Order,
      key: o => o.id,
    })
    const relB = Relation.define({
      name: 'orderLinesRenamed',
      from: Line,
      by: l => l.orderId,
      to: Order,
      key: o => o.id,
    })
    const legacyRel = Relation.make('orderLines', Line, { foreignKey: l => l.orderId })

    const j1 = Kept.join(relA)
    const j1Copy = Kept.join(relA)
    const j2 = Kept.join(relB)
    const jFold = Kept.join(
      relA,
      Kept.sum(Line, l => l.qty),
    )
    const jLegacy = Kept.join(legacyRel)

    const [hj1, hj1Copy, hj2, hjFold, hjLegacy] = await run(
      Effect.all([
        Artifact.keptFingerprint(j1),
        Artifact.keptFingerprint(j1Copy),
        Artifact.keptFingerprint(j2),
        Artifact.keptFingerprint(jFold),
        Artifact.keptFingerprint(jLegacy),
      ]),
    )
    expect(hj1).toBe(hj1Copy)
    expect(new Set([hj1, hj2, hjFold, hjLegacy]).size).toBe(4)
  })

  it('handles Schema.Redacted in source schema safely', async () => {
    const SecretItem = Schema.Struct({
      id: Schema.String,
      secret: Schema.Redacted(Schema.String),
      count: Schema.Int,
    })
    const p = Kept.pipe(
      Schema.Array(SecretItem),
      Kept.filter(SecretItem, r => Ord.gt(r.count, 0)),
    )
    expect(await run(Artifact.keptFingerprint(p))).toMatch(/^sha256:[0-9a-f]{64}$/)
  })
})

describe('languageFingerprint (metakit/language@1)', () => {
  const primOp = (
    options: {
      readonly id?: string
      readonly version?: number
      readonly nulls?: 'strict' | 'own'
      readonly arg?: Schema.Top
      readonly monotone?: boolean
    } = {},
  ) =>
    Operation.define({
      id: options.id ?? 'lang.prim',
      version: options.version ?? 1,
      args: [options.arg ?? Schema.Int],
      returns: Schema.Int,
      nulls: options.nulls ?? 'strict',
      ...(options.monotone ? { claims: { monotone: ['up'] } as const } : {}),
    })

  const derivedOp = (
    options: {
      readonly mult?: number
      readonly withEnsures?: boolean
      readonly withClaim?: boolean
    } = {},
  ) => {
    const baseFn = Fn.params({ x: Schema.Int }).returns(Schema.Int)
    const fn = options.withEnsures
      ? baseFn
          .ensures(({ params, result }) => Ord.gte(result, params.x))
          .body(({ x }) => Num.mul(x, options.mult ?? 2))
      : baseFn.body(({ x }) => Num.mul(x, options.mult ?? 2))
    return Operation.derived({
      id: 'lang.double',
      version: 1,
      definition: fn,
      args: p => [p.x],
      ...(options.withClaim ? { claims: { monotone: ['up'] } as const } : {}),
    })
  }

  it('is deterministic and invariant to family/op insertion order and host SQL lowerings', async () => {
    const p = primOp()
    const d = derivedOp()
    const langA = Language.make({
      beta: { second: p, first: d },
      alpha: { only: primOp({ id: 'lang.other' }) },
    })
    const langB = Language.make({
      alpha: { only: primOp({ id: 'lang.other' }) },
      beta: { first: d, second: p },
    })
    const langWithLowering = Language.make(
      {
        alpha: { only: primOp({ id: 'lang.other' }) },
        beta: { first: d, second: p },
      },
      {
        lowerings: OperationSql.lowerings(
          OperationSql.lowering(p, {
            sqlite: x => OperationSql.piece`(${x} + 1)`,
          }),
        ),
      },
    )

    const [ha, hb, hc] = await run(
      Effect.all([
        Artifact.languageFingerprint(langA),
        Artifact.languageFingerprint(langB),
        Artifact.languageFingerprint(langWithLowering),
      ]),
    )
    expect(ha).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(ha).toBe(hb)
    expect(ha).toBe(hc)
  })

  it('is sensitive to primitive nulls, claims, signature, and derived contract (body, ensures, claims)', async () => {
    const base = await run(
      Artifact.languageFingerprint(Language.make({ math: { prim: primOp(), der: derivedOp() } })),
    )
    const diffNulls = await run(
      Artifact.languageFingerprint(
        Language.make({ math: { prim: primOp({ nulls: 'own' }), der: derivedOp() } }),
      ),
    )
    const diffClaims = await run(
      Artifact.languageFingerprint(
        Language.make({ math: { prim: primOp({ monotone: true }), der: derivedOp() } }),
      ),
    )
    const diffSig = await run(
      Artifact.languageFingerprint(
        Language.make({ math: { prim: primOp({ arg: Schema.Number }), der: derivedOp() } }),
      ),
    )
    const diffId = await run(
      Artifact.languageFingerprint(
        Language.make({ math: { prim: primOp({ version: 2 }), der: derivedOp() } }),
      ),
    )
    const diffDerivedBody = await run(
      Artifact.languageFingerprint(
        Language.make({ math: { prim: primOp(), der: derivedOp({ mult: 3 }) } }),
      ),
    )
    const diffDerivedEnsures = await run(
      Artifact.languageFingerprint(
        Language.make({ math: { prim: primOp(), der: derivedOp({ withEnsures: true }) } }),
      ),
    )
    const diffDerivedClaims = await run(
      Artifact.languageFingerprint(
        Language.make({ math: { prim: primOp(), der: derivedOp({ withClaim: true }) } }),
      ),
    )
    const diffFamilyName = await run(
      Artifact.languageFingerprint(Language.make({ arith: { prim: primOp(), der: derivedOp() } })),
    )
    const diffOpKey = await run(
      Artifact.languageFingerprint(
        Language.make({ math: { primRenamed: primOp(), der: derivedOp() } }),
      ),
    )

    expect(
      new Set([
        base,
        diffNulls,
        diffClaims,
        diffSig,
        diffId,
        diffDerivedBody,
        diffDerivedEnsures,
        diffDerivedClaims,
        diffFamilyName,
        diffOpKey,
      ]).size,
    ).toBe(10)
  })

  it('handles Schema.Redacted in operation signatures safely', async () => {
    const mask = Operation.define({
      id: 'sec.mask',
      version: 1,
      args: [Schema.Redacted(Schema.String)],
      returns: Schema.String,
    })
    expect(await run(Artifact.languageFingerprint({ families: { sec: { mask } } }))).toMatch(
      /^sha256:[0-9a-f]{64}$/,
    )
  })
})
