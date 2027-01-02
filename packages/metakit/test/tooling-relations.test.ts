import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { EMPTY_FOREIGN } from '../src/implementationTable.js'
import { Bool, Eq, Expr, Num, Opt, Ord, Path, Rec } from '../src/index.js'
import * as Fn from '../src/fn.js'
import { sha256Hex } from '../src/hashSha256.js'
import * as Kept from '../src/kept.js'
import * as Kit from '../src/kit.js'
import * as Language from '../src/language.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Operation from '../src/operation.js'
import * as Policy from '../src/policy.js'
import * as Relation from '../src/relation.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'

const run = <A, E>(eff: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(eff)
const failOf = <A, E>(eff: Effect.Effect<A, E>): Promise<E> => Effect.runPromise(Effect.flip(eff))

const Account = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int,
  reserved: Schema.Int,
  frozen: Schema.Boolean,
})

const OtherAccount = Schema.Struct({
  balance: Schema.Int,
})

const LineItem = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  amount: Schema.Int,
})

const Principal = Schema.Struct({
  id: Schema.String,
  role: Schema.String,
})

const Amount = Schema.Struct({ amount: Schema.Int })

const AccountV2 = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int,
})

const doubleFn = Fn.params({ x: Schema.Int })
  .returns(Schema.Int)
  .body(({ x }) => Num.mul(x, 2))

const doubleOp = Operation.derived({
  id: 'rel.double',
  version: 1,
  definition: doubleFn,
  args: p => [p.x],
})

const primOp = Operation.define({
  id: 'rel.prim',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
})

const sumOp = Operation.define({
  id: 'rel.sum',
  version: 1,
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
  claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
})

const accountLines = Relation.define({
  name: 'accountLines',
  from: LineItem,
  by: line => line.accountId,
  to: Account,
  key: acct => acct.id,
})

describe('W9 Bout 2: Kit.Ref naming, all 11 kinds, and resolveId', () => {
  it('validates Kit.Ref at runtime and indexes all 11 definition kinds', async () => {
    expect(() => Tooling.Definition.expr('not-a-ref' as never)).toThrow(/Kit\.Ref/)

    const withdrawContract = Transition.contract({ state: Account, input: Amount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )

    const withdraw = withdrawContract.implement({
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.sub(state.balance, input.amount)),
      ],
    })

    const machine = Machine.make({ state: Account, transitions: { withdraw } })
    const migration = Migration.make({
      from: Account,
      to: AccountV2,
      when: ({ from }) => Ord.gte(from.balance, 0),
      transform: ({ from }) => Rec.make(AccountV2, { id: from.id, balance: from.balance }),
    })

    const policy = Policy.make({
      row: Account,
      principal: Principal,
      always: ({ row }) => ({ notFrozen: Bool.not(row.frozen) }),
      rules: ({ row, principal }) => ({
        read: Bool.or(Eq.is(principal.role, 'admin'), Ord.gte(row.balance, 0)),
        close: Eq.is(row.reserved, 0),
      }),
    })

    const kept = Kept.pipe(
      Schema.Array(Account),
      Kept.filter(Account, a => Ord.gt(a.balance, 0)),
    )
    const lang = Language.make({ math: { doubleOp, primOp } })
    const expr = Expr.in({ state: Account }, ({ state }) => doubleOp(state.balance))

    const Defs = Kit.refs('Bank', {
      expr,
      withdrawContract,
      withdraw,
      doubleFn,
      doubleOp,
      primOp,
      machine,
      migration,
      accountLines,
      policy,
      kept,
      lang,
    })

    const entries = [
      Tooling.Definition.expr(Defs.expr),
      Tooling.Definition.transitionContract(Defs.withdrawContract),
      Tooling.Definition.transition(Defs.withdraw, { implements: Defs.withdrawContract }),
      Tooling.Definition.fn(Defs.doubleFn),
      Tooling.Definition.operation(Defs.doubleOp),
      Tooling.Definition.operation(Defs.primOp),
      Tooling.Definition.machine(Defs.machine),
      Tooling.Definition.migration(Defs.migration),
      Tooling.Definition.relation(Defs.accountLines),
      Tooling.Definition.policy(Defs.policy),
      Tooling.Definition.kept(Defs.kept),
      Tooling.Definition.language(Defs.lang),
    ]

    const index = await run(Tooling.makeIndex(entries))
    const list = await run(index.list())
    const kinds = new Set(list.map(d => d.kind))
    expect([...kinds].sort()).toEqual([
      'expr',
      'fn',
      'kept',
      'language',
      'machine',
      'migration',
      'operation',
      'policy',
      'relation',
      'transition',
      'transition-spec',
    ])

    // Every entry has a fingerprint (including primitive op via signature digest)
    for (const info of list) {
      expect(Option.isSome(info.fingerprint), info.id).toBe(true)
    }

    // resolveId accepts canonical AddressText and "Owner.name" shorthand
    expect(await run(index.resolveId(Defs.expr.address))).toBe(Defs.expr.address)
    expect(await run(index.resolveId('Bank.expr'))).toBe(Defs.expr.address)
    expect((await failOf(index.resolveId('Bank.missing')))._tag).toBe('UnknownDeclarationError')

    // manifest covers all 11 kinds + primitive op and round-trips through decodeManifest
    const man = await run(Tooling.manifest(entries))
    const decoded = await run(Tooling.decodeManifest(man))
    expect(decoded.format).toBe('metakit/manifest@2')
    expect(decoded.unhashable).toEqual([])
    expect(decoded.names.length).toBeGreaterThanOrEqual(entries.length)
  })

  it('fails resolveId with AmbiguousDeclarationError when shorthand matches multiple owners', async () => {
    const e1 = Expr.lit(1)
    const e2 = Expr.lit(2)
    const A = Kit.refs('A.B', { c: e1 })
    const B = Kit.refs('A', { 'B.c': e2 })
    const index = await run(
      Tooling.makeIndex([Tooling.Definition.expr(A.c), Tooling.Definition.expr(B['B.c'])]),
    )
    const err = await failOf(index.resolveId('A.B.c'))
    expect(err._tag).toBe('AmbiguousDeclarationError')
    if (err._tag === 'AmbiguousDeclarationError') {
      expect(err.matches).toEqual([A.c.address, B['B.c'].address].sort())
    }
    // Canonical AddressText resolves unambiguously
    expect(await run(index.resolveId(A.c.address))).toBe(A.c.address)
    expect(await run(index.resolveId(B['B.c'].address))).toBe(B['B.c'].address)
  })

  it('exports closed RelationKind subsets with no dead MigratesMachine variant', () => {
    expect('MigratesMachine' in Tooling.RelationKind).toBe(false)
    expect('MigratesMachine' in Tooling.EdgeKind).toBe(false)
    expect(Object.keys(Tooling.FactKind).sort()).toEqual([
      'EmitsRecord',
      'ReadsPath',
      'RequiresGuard',
      'WritesPath',
    ])
    expect(Object.keys(Tooling.DependencyEdgeKind).sort()).toEqual([
      'CallsOperation',
      'ContainsArm',
      'ImplementsContract',
      'IncludesOperation',
      'UsesRelation',
    ])
    expect(Object.keys(Tooling.DataFlowEdgeKind).sort()).toEqual(['SharedRead', 'WritesReadField'])
    expect(Tooling.joinCertainty(Tooling.Certainty.Exact(), Tooling.Certainty.May())._tag).toBe(
      'May',
    )
    expect(
      Tooling.joinCertainty(Tooling.Certainty.May(), Tooling.Certainty.Unknown({ reason: 'x' }))
        ._tag,
    ).toBe('Unknown')
    expect(Tooling.joinCertainty(Tooling.Certainty.Exact(), Tooling.Certainty.Exact())._tag).toBe(
      'Exact',
    )
  })
})

describe('W9 Bout 2: H4 Certainty.Exact vs May vs Unknown soundness rules', () => {
  it('CallsOperation: unconditional -> Exact; short-circuit (bool.and/bool.or/null.coalesce) & branch & refusable-arg -> May', async () => {
    const directCall = Expr.in({ state: Account }, ({ state }) => doubleOp(state.balance))
    const shortAnd = Expr.in({ state: Account }, ({ state }) =>
      Bool.and(state.frozen, Ord.gt(doubleOp(state.balance), 0)),
    )
    const shortOr = Expr.in({ state: Account }, ({ state }) =>
      Bool.or(state.frozen, Ord.gt(doubleOp(state.balance), 0)),
    )
    const shortCoalesce = Expr.in({ state: Account }, ({ state }) =>
      Opt.getOrElse(state.balance, doubleOp(state.reserved)),
    )
    const inBranch = Expr.in({ state: Account }, ({ state }) =>
      Expr.when(state.frozen, { then: doubleOp(state.balance), else: Expr.lit(0) }),
    )
    const afterRefusable = Expr.in({ state: Account }, ({ state }) =>
      Num.add(
        Num.div(state.balance, state.reserved, { rounding: 'toward-zero' }),
        doubleOp(state.balance),
      ),
    )

    const Defs = Kit.refs('Calls', {
      doubleOp,
      directCall,
      shortAnd,
      shortOr,
      shortCoalesce,
      inBranch,
      afterRefusable,
    })

    const index = await run(
      Tooling.makeIndex([
        Tooling.Definition.operation(Defs.doubleOp),
        Tooling.Definition.expr(Defs.directCall),
        Tooling.Definition.expr(Defs.shortAnd),
        Tooling.Definition.expr(Defs.shortOr),
        Tooling.Definition.expr(Defs.shortCoalesce),
        Tooling.Definition.expr(Defs.inBranch),
        Tooling.Definition.expr(Defs.afterRefusable),
      ]),
    )

    const edgeCertainty = async (ref: Kit.AnyRef) => {
      const deps = await run(index.dependencies(ref))
      const edge = deps.edges.find(
        e => e.to === Defs.doubleOp.address && e.kind === Tooling.EdgeKind.CallsOperation,
      )
      return edge?.certainty._tag
    }

    expect(await edgeCertainty(Defs.directCall)).toBe('Exact')
    expect(await edgeCertainty(Defs.shortAnd)).toBe('May')
    expect(await edgeCertainty(Defs.shortOr)).toBe('May')
    expect(await edgeCertainty(Defs.shortCoalesce)).toBe('May')
    expect(await edgeCertainty(Defs.inBranch)).toBe('May')
    expect(await edgeCertainty(Defs.afterRefusable)).toBe('May')
  })

  it('UsesRelation & Kept: JoinOp.relation -> Exact; Kept row reads & Reduce.op -> May; FallbackOp -> Unknown', async () => {
    const keptFold = Kept.pipeFold(
      Kept.pipe(
        Schema.Array(LineItem),
        Kept.filter(LineItem, r => Ord.gt(r.amount, 0)),
      ),
      Kept.reduce(LineItem, sumOp, r => r.amount, EMPTY_FOREIGN),
    )
    const keptJoin = Kept.join(
      accountLines,
      Kept.sum(LineItem, r => r.amount),
    )
    const keptFallback = Kept.pipe(
      Schema.Array(LineItem),
      Kept.fallback({
        name: 'custom-sort',
        reason: 'opaque JS comparator',
        keyOf: (r: { readonly id: string }) => r.id,
        compute: rows => [...rows],
      }),
    )

    const Defs = Kit.refs('KeptSuite', {
      accountLines,
      sumOp,
      keptFold,
      keptJoin,
      keptFallback,
    })

    const index = await run(
      Tooling.makeIndex([
        Tooling.Definition.relation(Defs.accountLines),
        Tooling.Definition.operation(Defs.sumOp),
        Tooling.Definition.kept(Defs.keptFold),
        Tooling.Definition.kept(Defs.keptJoin),
        Tooling.Definition.kept(Defs.keptFallback),
      ]),
    )

    const foldDeps = await run(index.dependencies(Defs.keptFold))
    const sourceFact = foldDeps.facts.find(
      f => f.relation === Tooling.FactKind.ReadsPath && f.target === 'source',
    )
    expect(sourceFact?.certainty._tag).toBe('Exact')
    const rowRead = foldDeps.facts.find(
      f => f.relation === Tooling.FactKind.ReadsPath && f.target.includes('amount'),
    )
    expect(rowRead?.certainty._tag).toBe('May')
    const reduceEdge = foldDeps.edges.find(
      e => e.to === Defs.sumOp.address && e.kind === Tooling.EdgeKind.CallsOperation,
    )
    expect(reduceEdge?.certainty._tag).toBe('May')

    const joinDeps = await run(index.dependencies(Defs.keptJoin))
    const relEdge = joinDeps.edges.find(
      e => e.to === Defs.accountLines.address && e.kind === Tooling.EdgeKind.UsesRelation,
    )
    expect(relEdge?.certainty._tag).toBe('Exact')

    const fbDeps = await run(index.dependencies(Defs.keptFallback))
    expect(
      fbDeps.facts.some(
        f =>
          f.relation === Tooling.FactKind.ReadsPath &&
          Tooling.Certainty.$is('Unknown')(f.certainty) &&
          f.certainty.reason === 'fallback-op',
      ),
    ).toBe(true)
    const fbInfo = await run(index.definition(Defs.keptFallback))
    expect(fbInfo.portable).toBe(false)
    expect(Option.isNone(fbInfo.fingerprint)).toBe(true)
  })

  it('Policy: always & all-rules must reads -> Exact; short-circuited & single-rule reads -> May', async () => {
    const policy = Policy.make({
      row: Account,
      principal: Principal,
      always: ({ row }) => ({ notFrozen: Bool.not(row.frozen) }),
      rules: ({ row, principal }) => ({
        read: Bool.and(Ord.gte(row.balance, 0), Eq.is(principal.role, 'reader')),
        write: Bool.and(Ord.gte(row.balance, 0), Eq.is(row.reserved, 0)),
      }),
    })
    const noAlwaysPolicy = Policy.make({
      row: Account,
      principal: Principal,
      rules: ({ row, principal }) => ({
        read: Bool.and(Ord.gte(row.balance, 0), Eq.is(principal.role, 'reader')),
        write: Bool.and(Ord.gte(row.balance, 0), Eq.is(row.reserved, 0)),
      }),
    })
    const separateReads = Policy.make({
      row: Account,
      principal: Principal,
      rules: ({ row, principal }) => ({
        read: Eq.is(principal.role, 'reader'),
        write: Bool.not(row.frozen),
      }),
    })
    const Defs = Kit.refs('Pol', { policy, noAlwaysPolicy, separateReads })
    const index = await run(
      Tooling.makeIndex([
        Tooling.Definition.policy(Defs.policy),
        Tooling.Definition.policy(Defs.noAlwaysPolicy),
        Tooling.Definition.policy(Defs.separateReads),
      ]),
    )
    const deps = await run(index.dependencies(Defs.policy))
    const certOf = (target: string) =>
      deps.facts.find(f => f.relation === Tooling.FactKind.ReadsPath && f.target === target)

    // `row.frozen` is in `always[0]` -> Exact
    expect(certOf('row.frozen')?.certainty._tag).toBe('Exact')
    // `row.balance` follows a non-trivial `always` clause that can short-circuit -> May
    expect(certOf('row.balance')?.certainty._tag).toBe('May')
    // `row.reserved` is only in `write` -> May with detail 'rule:write'
    const reservedFact = certOf('row.reserved')
    expect(reservedFact?.certainty._tag).toBe('May')
    expect(reservedFact?.detail).toEqual(Option.some('rule:write'))

    // Without a gating `always` clause, a first-operand read shared by every rule is Exact
    const noAlwaysDeps = await run(index.dependencies(Defs.noAlwaysPolicy))
    const noAlwaysCert = (target: string) =>
      noAlwaysDeps.facts.find(f => f.relation === Tooling.FactKind.ReadsPath && f.target === target)
    expect(noAlwaysCert('row.balance')?.certainty._tag).toBe('Exact')
    expect(noAlwaysCert('row.reserved')?.certainty._tag).toBe('May')

    // Each rule must read its operand, but the other rule can run without it.
    const separate = await run(index.dependencies(Defs.separateReads))
    for (const [target, rule] of [
      ['principal.role', 'read'],
      ['row.frozen', 'write'],
    ] as const) {
      const fact = separate.facts.find(
        f => f.relation === Tooling.FactKind.ReadsPath && f.target === target,
      )
      expect(fact?.certainty._tag).toBe('May')
      expect(fact?.detail).toEqual(Option.some(`rule:${rule}`))
    }
  })

  it('Transition.ensures reads are May with detail "ensures", never Exact', async () => {
    const tr = Transition.make({
      state: Account,
      input: Amount,
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.sub(state.balance, input.amount)),
      ],
      ensures: ({ next }) => Ord.gte(next.balance, 0),
    })
    const Defs = Kit.refs('Tr', { tr })
    const index = await run(Tooling.makeIndex([Tooling.Definition.transition(Defs.tr)]))
    const deps = await run(index.dependencies(Defs.tr))

    const ensuresRead = deps.facts.find(
      f => f.relation === Tooling.FactKind.ReadsPath && f.target === 'next.balance',
    )
    expect(ensuresRead?.certainty._tag).toBe('May')
    expect(ensuresRead?.detail).toEqual(Option.some('ensures'))

    const preStateRead = deps.facts.find(
      f => f.relation === Tooling.FactKind.ReadsPath && f.target === 'state.balance',
    )
    expect(preStateRead?.certainty._tag).toBe('Exact')
  })

  it('T15 path-format probe: WritesReadField is Exact only on identical SchemaAST, May on different Schema', async () => {
    const acct = Path.from(Account)
    const otherAcct = Path.from(OtherAccount)
    const bareExpr = Ord.gt(acct.balance, 0)
    const stateExpr = Expr.in({ state: Account }, ({ state }) => Ord.gt(state.balance, 0))
    const otherSchemaExpr = Ord.gt(otherAcct.balance, 0)
    const tr = Transition.make({
      state: Account,
      input: Amount,
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.sub(state.balance, input.amount)),
      ],
    })

    const Defs = Kit.refs('Probe', { bareExpr, stateExpr, otherSchemaExpr, tr })
    const index = await run(
      Tooling.makeIndex([
        Tooling.Definition.expr(Defs.bareExpr),
        Tooling.Definition.expr(Defs.stateExpr),
        Tooling.Definition.expr(Defs.otherSchemaExpr),
        Tooling.Definition.transition(Defs.tr),
      ]),
    )

    const bareRefs = await run(
      index.references(Defs.bareExpr, { kinds: [Tooling.EdgeKind.WritesReadField] }),
    )
    expect(bareRefs).toHaveLength(1)
    expect(bareRefs[0]?.from).toBe(Defs.tr.address)
    expect(bareRefs[0]?.certainty._tag).toBe('Exact')

    const stateRefs = await run(
      index.references(Defs.stateExpr, { kinds: [Tooling.EdgeKind.WritesReadField] }),
    )
    expect(stateRefs).toHaveLength(1)
    expect(stateRefs[0]?.from).toBe(Defs.tr.address)
    expect(stateRefs[0]?.certainty._tag).toBe('Exact')

    // Different SchemaAST -> May, never Exact
    const otherRefs = await run(
      index.references(Defs.otherSchemaExpr, { kinds: [Tooling.EdgeKind.WritesReadField] }),
    )
    expect(otherRefs).toHaveLength(1)
    expect(otherRefs[0]?.certainty._tag).toBe('May')
  })

  it('impact() propagates unknown transitively and strictly partitions all definitions', async () => {
    const writer = Transition.make({
      state: Account,
      input: Amount,
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.sub(state.balance, input.amount)),
      ],
    })
    const reader = Expr.in({ state: Account }, ({ state }) => Ord.gt(state.balance, 0))
    const opaqueTransition = Transition.make({
      state: Account,
      input: Schema.Struct({}),
      when: () => Expr.opaque({ name: 'unbounded' }, () => true),
      apply: ({ state }) => [Transition.set(state.frozen, true)],
    })
    const primCaller = Expr.in({ state: Account }, ({ state }) => primOp(state.reserved))
    const machineWithOpaque = Machine.make({
      state: Account,
      transitions: { opaqueTransition },
    })
    const untouched = Expr.in({ state: Account }, ({ state }) => Ord.gte(state.reserved, 0))

    const Defs = Kit.refs('Impact', {
      writer,
      reader,
      primOp,
      primCaller,
      opaqueTransition,
      machineWithOpaque,
      untouched,
    })

    const index = await run(
      Tooling.makeIndex([
        Tooling.Definition.transition(Defs.writer),
        Tooling.Definition.expr(Defs.reader),
        Tooling.Definition.operation(Defs.primOp),
        Tooling.Definition.expr(Defs.primCaller),
        Tooling.Definition.transition(Defs.opaqueTransition),
        Tooling.Definition.machine(Defs.machineWithOpaque),
        Tooling.Definition.expr(Defs.untouched),
      ]),
    )

    const report = await run(index.impact([Defs.writer]))
    expect(report.changed).toEqual([Defs.writer.address])
    expect(report.dataFlowAffected).toEqual([Defs.reader.address])
    // primOp is unknown directly; primCaller has NO unknown reads of its own and propagates transitively via CallsOperation!
    expect(report.unknown).toContain(Defs.primOp.address)
    expect(report.unknown).toContain(Defs.primCaller.address)
    expect(report.unknown).toContain(Defs.opaqueTransition.address)
    expect(report.unknown).toContain(Defs.machineWithOpaque.address)
    expect(report.unaffected).toEqual([Defs.untouched.address])

    // Without data-flow propagation, reader moves to unaffected while unknown still propagates
    const noDf = await run(index.impact([Defs.writer], { includeDataFlow: false }))
    expect(noDf.dataFlowAffected).toEqual([])
    expect(noDf.unaffected).toContain(Defs.reader.address)
    expect(noDf.unknown).toContain(Defs.opaqueTransition.address)
  })
})

describe('W9 Bout 2: toolingDiff (decodeManifest referential integrity & hardened semanticDiff)', () => {
  const validHashA = `sha256:${sha256Hex('e')}`
  const validHashB = `sha256:${'b'.repeat(64)}`

  const baseManifest = {
    format: 'metakit/manifest@2' as const,
    definitions: [
      {
        kind: 'expr' as const,
        hash: validHashA,
        contract: validHashA,
        references: [],
        canonical: { executable: 'e', contract: 'e', nodes: [] },
      },
    ],
    names: [['["A","x"]', validHashA] as const],
    unhashable: [],
  }

  it('rejects excess properties, invalid digests, duplicate contracts/names, and broken references', async () => {
    expect((await failOf(Tooling.decodeManifest({ ...baseManifest, extra: 1 })))._tag).toBe(
      'ManifestDecodeError',
    )
    expect(
      (
        await failOf(
          Tooling.decodeManifest({
            ...baseManifest,
            names: [['["A","x"]', 'not-a-digest']],
          }),
        )
      )._tag,
    ).toBe('ManifestDecodeError')

    // Duplicate contract in definitions
    const dupContract = await failOf(
      Tooling.decodeManifest({
        ...baseManifest,
        definitions: [baseManifest.definitions[0], baseManifest.definitions[0]],
      }),
    )
    expect(dupContract._tag).toBe('ManifestDecodeError')
    expect(dupContract.detail).toContain('duplicate definition contract')

    // Duplicate name in names
    const dupName = await failOf(
      Tooling.decodeManifest({
        ...baseManifest,
        names: [
          ['["A","x"]', validHashA],
          ['["A","x"]', validHashA],
        ],
      }),
    )
    expect(dupName._tag).toBe('ManifestDecodeError')
    expect(dupName.detail).toContain('duplicate name')

    // Dangling name contract
    const missingNameTarget = await failOf(
      Tooling.decodeManifest({
        ...baseManifest,
        names: [['["A","x"]', validHashB]],
      }),
    )
    expect(missingNameTarget._tag).toBe('ManifestDecodeError')
    expect(missingNameTarget.detail).toContain('unknown contract')

    // Dangling definition reference
    const missingRefTarget = await failOf(
      Tooling.decodeManifest({
        ...baseManifest,
        definitions: [
          {
            ...baseManifest.definitions[0]!,
            references: [validHashB],
          },
        ],
      }),
    )
    expect(missingRefTarget._tag).toBe('ManifestDecodeError')
    expect(missingRefTarget.detail).toContain('unknown contract')
  })

  it('semanticDiff safely classifies missing definition entries as changed without throwing', () => {
    const before = {
      format: 'metakit/manifest@2' as const,
      definitions: [],
      names: [['["A","x"]', validHashA]] as unknown as Tooling.Manifest['names'],
      unhashable: [],
    }
    const after = {
      format: 'metakit/manifest@2' as const,
      definitions: [],
      names: [['["A","x"]', validHashB]] as unknown as Tooling.Manifest['names'],
      unhashable: [],
    }
    const diff = Tooling.semanticDiff(before, after)
    expect(diff.changed).toEqual(['["A","x"]'])
    expect(diff.affected).toEqual([])
  })
})
