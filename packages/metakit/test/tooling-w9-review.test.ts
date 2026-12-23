/**
 * Regression tests for all 12 findings (H1–H3, M1–M4, L1–L5) from the
 * W9 Steps 1–2 Reader & Adversarial Code Security Review
 * (`docs/design/metakit/probes/reader-security-review-w9-2026-12-15.md`).
 */
import * as fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Effect, Option, Schema } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'
import type * as Artifact from '../src/artifact.js'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord } from '../src/index.js'
import type * as Kept from '../src/kept.js'
import { keptFingerprint, type KeptDefinition } from '../src/keptHash.js'
import * as Kit from '../src/kit.js'
import { made } from '../src/made.js'
import { languageFingerprint, type LanguageDefinition } from '../src/languageHash.js'
import * as Node from '../src/node.js'
import type * as Operation from '../src/operation.js'
import * as Policy from '../src/policy.js'
import * as Relation from '../src/relation.js'
import * as Tooling from '../src/tooling.js'
import { runCli } from '../src/toolingCli.js'
import { resolveContainedPath } from '../src/toolingCliFs.js'
import { cliUsageText } from '../src/toolingCliParse.js'
import { REDACTED_MARKER } from '../src/redactedMarker.js'
import { dataFlowCertainty } from '../src/toolingRelations.js'
import { scrubFlatWitness } from '../src/valueScrub.js'
import * as Transition from '../src/transition.js'

const run = <A, E>(eff: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(eff)

const Item = Schema.Struct({ id: Schema.String, amount: Schema.Number })
const State = Schema.Struct({
  isAdmin: Schema.Boolean,
  balance: Schema.Number,
  a: Schema.Number,
  b: Schema.Number,
  c: Schema.Number,
  x: Schema.Number,
  y: Schema.Number,
  z: Schema.Number,
  cached: Schema.NullOr(Schema.Number),
  fallback: Schema.Number,
  items: Schema.Array(Item),
})
const Row = Schema.Struct({
  tenantId: Schema.String,
  archived: Schema.Boolean,
  public: Schema.Boolean,
  ownerId: Schema.String,
})
const Principal = Schema.Struct({ id: Schema.String, tenantId: Schema.String })

const certOfRead = (facts: ReadonlyArray<Tooling.DerivedFact>, target: string) =>
  facts.find(f => f.relation === Tooling.FactKind.ReadsPath && f.target === target)?.certainty._tag

describe('W9 Security Review Regressions: High (H1–H3)', () => {
  it('H1: short-circuit ops, refusable preceding args, Rows folds, and Policy always gating never produce false Exact', async () => {
    const orExpr = Expr.in({ state: State }, ({ state }) =>
      Bool.or(state.isAdmin, Ord.gt(state.balance, 0)),
    )
    const andExpr = Expr.in({ state: State }, ({ state }) =>
      Bool.and(state.isAdmin, Ord.gt(state.balance, 0)),
    )
    const coalesceExpr = Expr.in({ state: State }, ({ state }) =>
      Opt.getOrElse(state.cached, state.fallback),
    )
    const refusableExpr = Expr.in({ state: State }, ({ state }) =>
      Num.add(Num.div(state.a, state.b, { rounding: 'toward-zero', onZero: 'refuse' }), state.c),
    )
    const foldExpr = Expr.in({ state: State }, ({ state }) => Arr.sum(state.items, r => r.amount))

    const shortCircuitTr = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Bool.or(state.isAdmin, Ord.gt(state.balance, 0)),
      apply: ({ state }) => [Transition.set(state.x, 1)],
    })

    const gatedPolicy = Policy.make({
      row: Row,
      principal: Principal,
      always: ({ row, principal }) => ({
        tenant: Eq.is(row.tenantId, principal.tenantId),
        active: Bool.not(row.archived),
      }),
      rules: ({ row, principal }) => ({
        read: Bool.or(row.public, Eq.is(row.ownerId, principal.id)),
      }),
    })

    const Defs = Kit.refs('H1', {
      orExpr,
      andExpr,
      coalesceExpr,
      refusableExpr,
      foldExpr,
      shortCircuitTr,
      gatedPolicy,
    })

    const index = await run(
      Tooling.makeIndex([
        Tooling.Definition.expr(Defs.orExpr),
        Tooling.Definition.expr(Defs.andExpr),
        Tooling.Definition.expr(Defs.coalesceExpr),
        Tooling.Definition.expr(Defs.refusableExpr),
        Tooling.Definition.expr(Defs.foldExpr),
        Tooling.Definition.transition(Defs.shortCircuitTr),
        Tooling.Definition.policy(Defs.gatedPolicy),
      ]),
    )

    const orDeps = await run(index.dependencies(Defs.orExpr))
    expect(certOfRead(orDeps.facts, 'state.isAdmin')).toBe('Exact')
    expect(certOfRead(orDeps.facts, 'state.balance')).toBe('May')

    const andDeps = await run(index.dependencies(Defs.andExpr))
    expect(certOfRead(andDeps.facts, 'state.isAdmin')).toBe('Exact')
    expect(certOfRead(andDeps.facts, 'state.balance')).toBe('May')

    const coalDeps = await run(index.dependencies(Defs.coalesceExpr))
    expect(certOfRead(coalDeps.facts, 'state.cached')).toBe('Exact')
    expect(certOfRead(coalDeps.facts, 'state.fallback')).toBe('May')

    const refDeps = await run(index.dependencies(Defs.refusableExpr))
    expect(certOfRead(refDeps.facts, 'state.a')).toBe('Exact')
    expect(certOfRead(refDeps.facts, 'state.c')).toBe('May')

    const foldDeps = await run(index.dependencies(Defs.foldExpr))
    expect(certOfRead(foldDeps.facts, 'state.items.*.amount')).toBe('May')

    const trDeps = await run(index.dependencies(Defs.shortCircuitTr))
    expect(certOfRead(trDeps.facts, 'state.isAdmin')).toBe('Exact')
    expect(certOfRead(trDeps.facts, 'state.balance')).toBe('May')

    const polDeps = await run(index.dependencies(Defs.gatedPolicy))
    expect(certOfRead(polDeps.facts, 'row.tenantId')).toBe('Exact')
    expect(certOfRead(polDeps.facts, 'row.archived')).toBe('May')
    expect(certOfRead(polDeps.facts, 'row.public')).toBe('May')
    expect(certOfRead(polDeps.facts, 'row.ownerId')).toBe('May')
  })

  it('H2: scrubFlatWitness masks nested Schema.Redacted values under non-root witness keys', () => {
    const StateWithAuth = Schema.Struct({
      auth: Schema.Struct({
        token: Schema.Redacted(Schema.String),
        label: Schema.String,
        nested: Schema.Struct({ secret: Schema.Redacted(Schema.String) }),
      }),
    })
    const scrubbed = scrubFlatWitness(
      {
        'state.auth': {
          token: 'sk-live-secret',
          label: 'public-label',
          nested: { secret: 'deep-secret' },
        },
      },
      { state: StateWithAuth },
    )
    expect(scrubbed).toEqual({
      'state.auth': {
        token: REDACTED_MARKER,
        label: 'public-label',
        nested: { secret: REDACTED_MARKER },
      },
    })
  })

  it('H3: impact() iterates data-flow to a fixpoint and propagates unknown across data-flow & structural edges', async () => {
    const writeX = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
    })
    const xToY = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Ord.gt(state.x, 0),
      apply: ({ state }) => [Transition.set(state.y, 2)],
    })
    const readY = Expr.in({ state: State }, ({ state }) => Ord.gt(state.y, 0))
    const opaqueWritesZ = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Expr.opaque({ name: 'unbounded' }, () => true),
      apply: ({ state }) => [Transition.set(state.z, 3)],
    })
    const readZ = Expr.in({ state: State }, ({ state }) => Ord.gt(state.z, 0))
    const trulyUntouched = Expr.in({ state: State }, ({ state }) => Ord.gt(state.fallback, 0))

    const Defs = Kit.refs('H3', {
      writeX,
      xToY,
      readY,
      opaqueWritesZ,
      readZ,
      trulyUntouched,
    })

    const index = await run(
      Tooling.makeIndex([
        Tooling.Definition.transition(Defs.writeX),
        Tooling.Definition.transition(Defs.xToY),
        Tooling.Definition.expr(Defs.readY),
        Tooling.Definition.transition(Defs.opaqueWritesZ),
        Tooling.Definition.expr(Defs.readZ),
        Tooling.Definition.expr(Defs.trulyUntouched),
      ]),
    )

    const report = await run(index.impact([Defs.writeX]))
    expect(report.changed).toEqual([Defs.writeX.address])
    // Multi-hop data-flow: writeX -> xToY -> readY
    expect(report.dataFlowAffected).toContain(Defs.xToY.address)
    expect(report.dataFlowAffected).toContain(Defs.readY.address)
    // Unknown propagation across data-flow: opaqueWritesZ -> readZ
    expect(report.unknown).toContain(Defs.opaqueWritesZ.address)
    expect(report.unknown).toContain(Defs.readZ.address)
    expect(report.unaffected).toEqual([Defs.trulyUntouched.address])
  })
})

describe('W9 Security Review Regressions: Medium (M1–M4)', () => {
  it('M1: WritesReadField is May (never Exact) when reader path has a wildcard', async () => {
    const replaceItems = Transition.make({
      state: State,
      input: Schema.Struct({ next: Schema.Array(Item) }),
      apply: ({ state, input }) => [Transition.set(state.items, input.next)],
    })
    const sumAmounts = Expr.in({ state: State }, ({ state }) => Arr.sum(state.items, r => r.amount))

    const Defs = Kit.refs('M1', { replaceItems, sumAmounts })
    const index = await run(
      Tooling.makeIndex([
        Tooling.Definition.transition(Defs.replaceItems),
        Tooling.Definition.expr(Defs.sumAmounts),
      ]),
    )

    const refs = await run(
      index.references(Defs.sumAmounts, { kinds: [Tooling.DataFlowEdgeKind.WritesReadField] }),
    )
    const wildcardRef = refs.find(
      r =>
        r.from === Defs.replaceItems.address &&
        Option.getOrUndefined(r.field) === 'state.items.*.amount',
    )
    expect(wildcardRef).toBeDefined()
    expect(wildcardRef!.certainty._tag).toBe('May')

    // Defense-in-depth: even if both endpoints were Exact with identical SchemaAST, a wildcard reader is still May
    const directCert = dataFlowCertainty(
      {
        path: {
          display: 'state.items',
          root: 'state',
          segments: ['items'],
          hasWildcard: false,
          schemaAst: Option.some(State.ast),
        },
        certainty: Tooling.Certainty.Exact(),
      },
      {
        path: {
          display: 'state.items.*.amount',
          root: 'state',
          segments: ['items', '*', 'amount'],
          hasWildcard: true,
          schemaAst: Option.some(State.ast),
        },
        certainty: Tooling.Certainty.Exact(),
      },
    )
    expect(directCert._tag).toBe('May')
  })

  it('M2: kept@1 distinguishes unbound Arr.the([], r => r.x) from bound RowTerm r => r.x', async () => {
    const Source = Schema.Struct({ x: Schema.Number })
    const unboundNode = Arr.the(
      Expr.lit([] as ReadonlyArray<{ readonly x: number }>),
      r => r.x,
    ).node
    const binder = Node.binder()
    const boundNode = Node.Path({ segments: ['x'], ast: Option.none(), bound: binder })

    const pipeUnbound = {
      _tag: 'CollectionPipeline' as const,
      source: Source,
      operators: [
        {
          _tag: 'Map' as const,
          transform: { node: unboundNode, binder: undefined },
        },
      ],
    } as unknown as Kept.KeptPipeline<typeof Source, unknown>

    const pipeBound = {
      _tag: 'CollectionPipeline' as const,
      source: Source,
      operators: [
        {
          _tag: 'Map' as const,
          transform: { node: boundNode, binder },
        },
      ],
    } as unknown as Kept.KeptPipeline<typeof Source, unknown>

    const h1 = await run(keptFingerprint(pipeUnbound))
    const h2 = await run(keptFingerprint(pipeBound))
    expect(h1).not.toBe(h2)
  })

  it('M3: semanticDiff runs in linear time on thousands of aliased names sharing one contract', () => {
    const hashA = `sha256:${'a'.repeat(64)}` as Tooling.Manifest['definitions'][number]['contract']
    const count = 4_000
    const names = Array.from({ length: count }, (_, i) => [`["M","n${i}"]`, hashA] as const)
    const def: Tooling.Manifest['definitions'][number] = {
      kind: 'expr',
      hash: hashA,
      contract: hashA,
      references: [],
      canonical: { executable: '{}', contract: '{}', nodes: [] },
    }
    const manifest: Tooling.Manifest = {
      format: 'metakit/manifest@2',
      definitions: [def],
      names,
      unhashable: [],
    }
    const start = Date.now()
    const diff = Tooling.semanticDiff(manifest, manifest)
    const elapsedMs = Date.now() - start
    expect(diff.unchanged.length).toBe(count)
    expect(diff.changed).toEqual([])
    expect(elapsedMs).toBeLessThan(1_000)
  })

  it('M4: wildcard WritesPath (arr.append) is May, and Machine fallback arm collects writes/emits reads & marks writes May', async () => {
    const KeyedState = Schema.Struct({
      items: Arr.keyed(Item, i => i.id),
    })
    const appendItem = Transition.make({
      state: KeyedState,
      input: Schema.Struct({ item: Item }),
      apply: ({ state, input }) => [Transition.append(state.items, input.item)],
    })
    const Defs = Kit.refs('M4', { appendItem })
    const idx1 = await run(Tooling.makeIndex([Tooling.Definition.transition(Defs.appendItem)]))
    const deps1 = await run(idx1.dependencies(Defs.appendItem))
    const wildcardWrite = deps1.facts.find(
      f => f.relation === Tooling.FactKind.WritesPath && f.target === 'state.items.*',
    )
    expect(wildcardWrite).toBeDefined()
    expect(wildcardWrite!.certainty._tag).toBe('May')

    // Machine with a fallback arm lacking `accepts`
    const realArm = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Ord.gt(state.a, 0),
      apply: ({ state }) => [Transition.set(state.x, state.b)],
    })
    const { accepts: _dropped, ...armWithoutAccepts } = realArm as unknown as Record<
      string,
      unknown
    >
    const syntheticMachine = {
      stateSchema: State,
      start: Option.none(),
      transitions: { Step: armWithoutAccepts },
    } as unknown as Artifact.MachineDefinition

    const MDefs = Kit.refs('M4M', { syntheticMachine })
    const idx2 = await run(Tooling.makeIndex([Tooling.Definition.machine(MDefs.syntheticMachine)]))
    const deps2 = await run(idx2.dependencies(MDefs.syntheticMachine))

    // Read from `writes` (`state.b`) MUST be collected even without `accepts`
    expect(certOfRead(deps2.facts, 'state.b')).toBe('Exact')
    // Write (`state.x`) MUST be May in the fallback path
    const writeXFact = deps2.facts.find(
      f => f.relation === Tooling.FactKind.WritesPath && f.target === 'state.x',
    )
    expect(writeXFact).toBeDefined()
    expect(writeXFact!.certainty._tag).toBe('May')
  })
})

describe('W9 Security Review Regressions: Low (L1–L5)', () => {
  const tempDirs: Array<string> = []
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('L1: cliUsageText ignores Object.prototype properties like toString and constructor', () => {
    const toStringHelp = cliUsageText(Option.some('toString'))
    const ctorHelp = cliUsageText(Option.some('constructor'))
    expect(toStringHelp).toContain('Usage: metakit <command> [options]')
    expect(toStringHelp).not.toContain('native code')
    expect(ctorHelp).toContain('Usage: metakit <command> [options]')
    expect(ctorHelp).not.toContain('native code')
  })

  it('L2: Kept.Join over a legacy Relation without `from` indexes cleanly without TypeError', async () => {
    const legacyRel = {
      ...Relation.make('legacyItems', Item),
      from: undefined,
    } as unknown as Relation.Relation<unknown, typeof Item.Type>
    const legacyJoin = {
      _tag: 'Join' as const,
      relation: legacyRel,
      parentKeyFields: ['id'] as const,
      foreignKeyFields: ['id'] as const,
      fold: undefined,
    } as unknown as Kept.JoinOp<unknown, unknown, unknown>

    const Defs = Kit.refs('L2', { legacyRel, legacyJoin })
    const index = await run(
      Tooling.makeIndex([
        Tooling.Definition.relation(Defs.legacyRel),
        Tooling.Definition.kept(Defs.legacyJoin),
      ]),
    )
    const deps = await run(index.dependencies(Defs.legacyJoin))
    expect(
      deps.edges.some(
        e => e.kind === Tooling.DependencyEdgeKind.UsesRelation && e.to === Defs.legacyRel.address,
      ),
    ).toBe(true)
  })

  it('L3: metakit obligations --evidence-dir wires and initializes the evidence store layer', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mk-w9-l3-'))
    tempDirs.push(tmp)
    const entryPath = path.join(tmp, 'defs.mjs')
    const toolingUrl = new URL('../src/tooling.ts', import.meta.url).href
    const indexUrl = new URL('../src/index.ts', import.meta.url).href
    const kitUrl = new URL('../src/kit.ts', import.meta.url).href
    // By its file: a folder above the temporary one may hold another version of effect.
    const effectUrl = pathToFileURL(createRequire(import.meta.url).resolve('effect')).href
    await fs.writeFile(
      entryPath,
      [
        `import { Schema } from ${JSON.stringify(effectUrl)}`,
        `import { Expr, Ord } from ${JSON.stringify(indexUrl)}`,
        `import * as Kit from ${JSON.stringify(kitUrl)}`,
        `import * as Tooling from ${JSON.stringify(toolingUrl)}`,
        `const e = Expr.in({ state: Schema.Struct({ n: Schema.Number }) }, ({ state }) => Ord.gt(state.n, 0))`,
        `const Defs = Kit.refs('L3', { e })`,
        `export const definitions = [Tooling.Definition.expr(Defs.e)]`,
      ].join('\n'),
      'utf8',
    )
    const out: Array<string> = []
    const err: Array<string> = []
    const code = await runCli(
      ['obligations', '--entry', './defs.mjs', '--evidence-dir', './.obl-evidence', '--json'],
      { cwd: tmp, stdout: s => out.push(s), stderr: s => err.push(s) },
    )
    expect(err).toEqual([])
    expect(code).toBe(0)
    const st = await fs.stat(path.join(tmp, '.obl-evidence'))
    expect(st.isDirectory()).toBe(true)
  })

  it('L4: resolveContainedPath immediately rejects dangling symlinks for kind: "dir"', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mk-w9-l4-'))
    tempDirs.push(tmp)
    const linkPath = path.join(tmp, 'dangling-dir')
    const missingTarget = path.join(tmp, 'does-not-exist-target')
    try {
      await fs.symlink(missingTarget, linkPath, 'dir')
    } catch {
      // On Windows without symlink privileges, skip symlink creation gracefully
      return
    }
    const res = await run(
      Effect.result(
        resolveContainedPath('./dangling-dir', tmp, { kind: 'dir', allowOutsideRoot: false }),
      ),
    )
    expect(res._tag).toBe('Failure')
    if (res._tag === 'Failure') {
      expect(res.failure.detail).toContain('dangling symbolic link')
    }
  })

  it('L5: kept@1 and language@1 hash op.returns and op.result when primitive op.args is undefined', async () => {
    const Source = Schema.Struct({ x: Schema.Number })
    const makeBareOp = (returns: Node.ValueKind, result?: Schema.Top): Node.ForeignOp =>
      made<Node.ForeignOp>('op', {
        _tag: 'Foreign',
        id: 'bare.op',
        version: 1,
        returns,
        nulls: 'strict',
        ...(result !== undefined ? { result } : {}),
        claims: {},
      })

    const opNum = makeBareOp('number')
    const opStr = makeBareOp('text')
    const opResNum = makeBareOp('number', Schema.Number)
    const opResInt = makeBareOp('number', Schema.Int)

    const langOf = (descriptor: Node.ForeignOp): LanguageDefinition => ({
      families: {
        bare: {
          op: { descriptor } as unknown as Operation.Top,
        },
      },
    })

    const lhNum = await run(languageFingerprint(langOf(opNum)))
    const lhStr = await run(languageFingerprint(langOf(opStr)))
    const lhResNum = await run(languageFingerprint(langOf(opResNum)))
    const lhResInt = await run(languageFingerprint(langOf(opResInt)))
    expect(lhNum).not.toBe(lhStr)
    expect(lhResNum).not.toBe(lhResInt)

    const foldOf = (op: Node.ForeignOp) =>
      ({
        _tag: 'FoldPipeline' as const,
        source: Source,
        operators: [],
        fold: {
          _tag: 'Reduce' as const,
          op,
          value: { node: Node.Lit({ value: 1 }), binder: undefined },
          where: undefined,
        },
      }) as unknown as KeptDefinition

    const khNum = await run(keptFingerprint(foldOf(opNum)))
    const khStr = await run(keptFingerprint(foldOf(opStr)))
    const khResNum = await run(keptFingerprint(foldOf(opResNum)))
    const khResInt = await run(keptFingerprint(foldOf(opResInt)))
    expect(khNum).not.toBe(khStr)
    expect(khResNum).not.toBe(khResInt)
  })
})
