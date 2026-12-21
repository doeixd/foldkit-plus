/**
 * Regression and security tests for the 2026-12-21 outside reader + security
 * review of `Artifact.decodeExpr`, `Artifact.decodeForSchema`, and
 * `Artifact.decodeBundle` (H1-H11, M1-M6, L1, L4).
 */
import { Cause, Effect, Exit, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Ord, Path, Rec, Sets, Transition } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import { tableHashes } from '../src/artifactEntry.js'
import * as Build from '../src/build.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyedList.js'
import * as Language from '../src/language.js'
import * as Node from '../src/node.js'
import * as Relation from '../src/relation.js'
import {
  collectKeyedConstructors,
  hydrateHoldPlan,
  type KeyedConstructor,
} from '../src/writeHoldsCodec.js'
import { writePlanOf } from '../src/writeHoldsOf.js'

const failOf = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.flip(effect))
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const safeIntProfile = Language.safeIntK3

// ---------------------------------------------------------------------------
// H1 + H2 + H3 + H4 + M5: Hold plans, recordFits, OptionBeside, Key.by, hydrateHoldPlan
// ---------------------------------------------------------------------------
describe('H1 + H2: rec.make hold validation and recordFits soundness', () => {
  const IntStruct = Schema.Struct({ x: Schema.Int })
  const NullIntStruct = Schema.Struct({ x: Schema.NullOr(Schema.Int) })
  const OptStruct = Schema.Struct({ opt: Schema.Option(Schema.Int) })
  const Env = Schema.Struct({
    n: Schema.Int,
    maybe: Schema.NullOr(Schema.Struct({ x: Schema.Int })),
  })

  it('H1: refuses forged Option HoldPlanDescriptor on Schema.Int field', async () => {
    const forged: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        {
          _tag: 'Lit',
          value: [
            [
              'x',
              false,
              false,
              {
                _tag: 'Option',
                inner: { _tag: 'Absence', write: 'null', forms: ['null'], inner: null },
              },
            ],
          ],
        },
        { _tag: 'Lit', value: 42 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'rec.make' }, args: [0, 1] },
      ],
    }
    const err = await failOf(Artifact.decodeForSchema(forged, { schema: Env, result: IntStruct }))
    expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  })

  it('H1: refuses forged Absence(omit) without omitNull at root and in sub-expressions (no Absent symbol leak)', async () => {
    const forgedRoot: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        {
          _tag: 'Lit',
          value: [
            [
              'x',
              false,
              false,
              { _tag: 'Absence', write: 'omit', forms: ['omitted'], inner: null },
            ],
          ],
        },
        { _tag: 'Lit', value: null },
        { _tag: 'Call', op: { _tag: 'Core', id: 'rec.make' }, args: [0, 1] },
      ],
    }
    const errRoot = await failOf(
      Artifact.decodeForSchema(forgedRoot, { schema: Env, result: NullIntStruct }),
    )
    expect(errRoot).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })

    const forgedSub: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        {
          _tag: 'Lit',
          value: [
            [
              'x',
              false,
              false,
              { _tag: 'Absence', write: 'omit', forms: ['omitted'], inner: null },
            ],
          ],
        },
        { _tag: 'Lit', value: null },
        { _tag: 'Call', op: { _tag: 'Core', id: 'rec.make' }, args: [0, 1] },
        { _tag: 'Lit', value: { x: 1 } },
        { _tag: 'Call', op: { _tag: 'Core', id: 'eq.is' }, args: [2, 3] },
      ],
    }
    const errSub = await failOf(
      Artifact.decodeForSchema(forgedSub, { schema: Env, result: Schema.Boolean }),
    )
    expect(errSub).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })
  })

  it('H1: refuses forged Set and closed-empty Fields HoldPlanDescriptor on rec.make', async () => {
    const Target = Schema.Struct({
      xs: Schema.Array(Schema.Int),
      sub: Schema.Struct({ a: Schema.Int }),
    })
    const forged: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        {
          _tag: 'Lit',
          value: [
            ['xs', false, false, { _tag: 'Set', element: null }],
            [
              'sub',
              false,
              false,
              { _tag: 'Fields', fields: [], rest: null, known: [], closed: true },
            ],
          ],
        },
        { _tag: 'Lit', value: [1, 2] },
        { _tag: 'Lit', value: { a: 1 } },
        { _tag: 'Call', op: { _tag: 'Core', id: 'rec.make' }, args: [0, 1, 2] },
      ],
    }
    const err = await failOf(Artifact.decodeForSchema(forged, { schema: Env, result: Target }))
    expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  })

  it('H2: refuses rec.make with option: false on Schema.Option field', async () => {
    const forged: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: [['opt', false]] },
        { _tag: 'Lit', value: 42 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'rec.make' }, args: [0, 1] },
      ],
    }
    const err = await failOf(Artifact.decodeForSchema(forged, { schema: Env, result: OptStruct }))
    expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Plain Option(Unknown) has isPlainOptionPlan === true (no FieldHoldMeta required),
    // so only the option === targetAbsence.isOption check rejects option: false.
    const PlainOptStruct = Schema.Struct({ opt: Schema.Option(Schema.Unknown) })
    const errPlain = await failOf(
      Artifact.decodeForSchema(forged, { schema: Env, result: PlainOptStruct }),
    )
    expect(errPlain).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  })

  it('H2: refuses rec.make when result struct carries struct-level checks', async () => {
    const CheckedStruct = Schema.Struct({ a: Schema.Int }).check(
      Schema.makeFilter(r => r.a > 0, { title: 'positiveA' }),
    )
    const honest = Rec.make(Schema.Struct({ a: Schema.Int }), { a: Expr.lit(-999) })
    const wire = await run(Artifact.encodeExpr(honest))
    const err = await failOf(Artifact.decodeForSchema(wire, { schema: Env, result: CheckedStruct }))
    expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  })

  it('H2: refuses rec.make without Absence(refused) hold for nullable non-Lit expressions on required field', async () => {
    const forgedIf: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: [['x', false]] },
        { _tag: 'Lit', value: true },
        { _tag: 'Lit', value: null },
        { _tag: 'Lit', value: 1 },
        { _tag: 'If', cond: 1, then: 2, otherwise: 3 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'rec.make' }, args: [0, 4] },
      ],
    }
    const errIf = await failOf(
      Artifact.decodeForSchema(forgedIf, { schema: Env, result: IntStruct }),
    )
    expect(errIf).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    const honestPath = Expr.in({ row: Env }, ({ row }) =>
      Rec.make(IntStruct, {
        x: Expr.when(Eq.is(row.n, 0), {
          then: Expr.lit(null as unknown as number),
          else: row.n,
        }),
      }),
    )
    const wire = await run(Artifact.encodeExpr(honestPath))
    const decoded = await run(Artifact.decodeExpr(wire, { env: { row: Env }, result: IntStruct }))
    // Honest Rec.make carries Absence(refused), so null evaluates to a Refusal, never { x: null }.
    expect(Result.isFailure(Expr.evalResult(decoded, { row: { n: 0, maybe: null } }))).toBe(true)
    expect(Expr.evaluate(decoded, { row: { n: 5, maybe: null } })).toEqual({ x: 5 })
  })
})

describe('H3 + H4 + M5: OptionBeside, Key.by collision resistance, and hydrateHoldPlan hardening', () => {
  it('H3: round-trips Rec.make over Union([Option(Int), String]) preserving OptionBeside', async () => {
    const Target = Schema.Struct({
      u: Schema.Union([Schema.Option(Schema.Int), Schema.String]),
    })
    const Row = Schema.Struct({ n: Schema.Int, s: Schema.String })
    const exprN = Expr.in({ row: Row }, ({ row }) => Rec.make(Target, { u: row.n }))
    const wireN = await run(Artifact.encodeExpr(exprN))
    const decN = await run(Artifact.decodeExpr(wireN, { env: { row: Row }, result: Target }))
    const origOut = Expr.evalResult(exprN, { row: { n: 1, s: 'hi' } })
    const decOut = Expr.evalResult(decN, { row: { n: 1, s: 'hi' } })
    expect(decOut).toEqual(origOut)
    expect(
      Result.isSuccess(decOut) && decOut.success !== null && Option.isOption(decOut.success.u),
    ).toBe(true)
    expect(Result.isSuccess(decOut) && Schema.is(Target)(decOut.success)).toBe(true)

    const exprS = Expr.in({ row: Row }, ({ row }) => Rec.make(Target, { u: row.s }))
    const wireS = await run(Artifact.encodeExpr(exprS))
    const decS = await run(Artifact.decodeExpr(wireS, { env: { row: Row }, result: Target }))
    expect(Expr.evalResult(decS, { row: { n: 1, s: 'hi' } })).toEqual(
      Expr.evalResult(exprS, { row: { n: 1, s: 'hi' } }),
    )
  })

  it('H4: round-trips Rec.make with two distinct Key.by lists sharing projection field names', async () => {
    const RowA = Schema.Struct({ a: Schema.Int, b: Schema.Boolean })
    const RowB = Schema.Struct({ a: Schema.Boolean, b: Schema.Int })
    const ListA = Arr.keyed(
      RowA,
      Key.by(r => [r.a, r.b]),
    )
    const ListB = Arr.keyed(
      RowB,
      Key.by(r => [r.a, r.b]),
    )
    const Target = Schema.Struct({ xs: ListA, ys: ListB })
    const Input = Schema.Struct({ rawA: Schema.Array(RowA), rawB: Schema.Array(RowB) })
    const EnvSchema = Schema.Struct({ row: Input })
    const E = Path.from(EnvSchema)
    const expr = Rec.make(Target, {
      xs: Build.wrap<typeof EnvSchema.Type, Path.Read<typeof ListA.Type>>(E.row.rawA.node),
      ys: Build.wrap<typeof EnvSchema.Type, Path.Read<typeof ListB.Type>>(E.row.rawB.node),
    })
    const wire = await run(Artifact.encodeExpr(expr))
    const decoded = await run(Artifact.decodeForSchema(wire, { schema: EnvSchema, result: Target }))
    const sample = {
      row: {
        rawA: [{ a: 1, b: true }],
        rawB: [{ a: false, b: 2 }],
      },
    }
    const origRes = Expr.evalResult(expr, sample)
    const decRes = Expr.evalResult(decoded, sample)
    expect(Result.isSuccess(origRes)).toBe(true)
    expect(Result.isSuccess(decRes)).toBe(true)
    if (Result.isSuccess(decRes) && decRes.success !== null) {
      expect(Keyed.isKeyed(decRes.success.xs)).toBe(true)
      expect(Keyed.isKeyed(decRes.success.ys)).toBe(true)
      expect(Schema.is(Target)(decRes.success)).toBe(true)
    }

    // Fallback collectKeyedConstructors marks the collision ambiguous instead of silently overwriting.
    const map = new Map<string, KeyedConstructor>()
    const plan = writePlanOf(Target.ast, [])
    expect(Option.isSome(plan)).toBe(true)
    if (Option.isSome(plan)) {
      collectKeyedConstructors(plan.value.plan, map)
      expect([...map.values()].some(v => v.ambiguous === true)).toBe(true)
    }
  })

  it('M5: hydrateHoldPlan rejects excess keys, non-boolean flags, and non-canonical/duplicate descriptors', () => {
    const empty = new Map<string, KeyedConstructor>()
    const invalidDescriptors: ReadonlyArray<unknown> = [
      // excess key
      { _tag: 'Set', element: null, extra: 1 },
      // non-boolean / false optional flags
      { _tag: 'Option', inner: null, onlyIfOption: 'not-a-bool' },
      { _tag: 'Option', inner: null, onlyIfOption: false },
      { _tag: 'Keyed', field: 'id', structured: false, row: null, fallbackOnIllTyped: 'yes' },
      { _tag: 'Fields', fields: [], rest: null, known: ['a'], closed: 'yes' },
      { _tag: 'Fields', fields: [], rest: null, known: ['a'], closed: false },
      // inconsistent or duplicate Absence forms
      { _tag: 'Absence', write: 'omit', forms: ['null'], inner: null },
      { _tag: 'Absence', write: 'null', forms: ['null', 'null'], inner: null },
      { _tag: 'Absence', write: 'null', forms: ['undefined', 'null'], inner: null },
      { _tag: 'Absence', write: 'none', forms: [], inner: null },
      // duplicate / undeclared / unsorted Fields
      {
        _tag: 'Fields',
        fields: [
          ['a', { _tag: 'Set', element: null }],
          ['a', { _tag: 'Set', element: null }],
        ],
        rest: null,
        known: ['a'],
        closed: true,
      },
      {
        _tag: 'Fields',
        fields: [['b', { _tag: 'Set', element: null }]],
        rest: null,
        known: ['a'],
        closed: true,
      },
      { _tag: 'Fields', fields: [], rest: null, known: ['b', 'a'], closed: true },
      { _tag: 'Fields', fields: [], rest: null, known: ['a', 'a'], closed: true },
      { _tag: 'Fields', fields: [], rest: null, known: ['a'] },
      // duplicate or empty Variants / ByVariant / Union / Array
      { _tag: 'Variants', tag: '_tag', members: [] },
      {
        _tag: 'Variants',
        tag: '_tag',
        members: [
          ['A', { _tag: 'Set', element: null }],
          ['A', { _tag: 'Set', element: null }],
        ],
      },
      { _tag: 'ByVariant', at: ['x'], tag: '_tag', members: [] },
      { _tag: 'Union', members: [{ _tag: 'Set', element: null }] },
      { _tag: 'Array', elements: [null], rest: null },
    ]
    for (const desc of invalidDescriptors) {
      expect(Option.isNone(hydrateHoldPlan(desc, empty))).toBe(true)
    }
  })
})

// ---------------------------------------------------------------------------
// H5 + H6 + M4: Match narrowing coupled (read, forms) + raw Sets.of / Keyed + PathNode.set
// ---------------------------------------------------------------------------
describe('H5 + H6 + M4: Match narrowing coupled claims, raw forms, and PathNode.set', () => {
  it('H5: refuses splicing narrowed Unknown read with wide Option form inside Match', async () => {
    const U = Schema.Union([
      Schema.TaggedStruct('A', { x: Schema.Unknown }),
      Schema.TaggedStruct('B', { x: Schema.Option(Schema.Int) }),
    ])
    const Env = { row: Schema.Struct({ u: U }) }
    const expr = Expr.in(Env, ({ row }) =>
      Expr.matchTagsExhaustive(row.u, {
        A: a => a.x,
        B: b => b.x,
      }),
    )
    const wire = await run(Artifact.encodeExpr(expr))
    const tampered: Artifact.PortableArtifact = {
      ...wire,
      nodes: wire.nodes.map(entry =>
        entry._tag === 'Path' &&
        entry.segments.join('.') === 'row.u.x' &&
        JSON.stringify(entry.read) === JSON.stringify({ _tag: 'Unknown', checks: [] })
          ? { ...entry, forms: ['storage', 'exact', 'exact', 'option'] }
          : entry,
      ),
    }
    const err = await failOf(Artifact.decodeExpr(tampered, { env: Env, result: Schema.Unknown }))
    expect(err).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.u.x' })
  })

  it('H6: refuses tampering Sets.of / Arr.keyed forms inside Match cases in decodeExpr and decodeBundle', async () => {
    const SetUnion = Schema.Union([
      Schema.TaggedStruct('A', { tags: Sets.of(Schema.String) }),
      Schema.TaggedStruct('B', { n: Schema.Int }),
    ])
    const Env = { row: Schema.Struct({ u: SetUnion }) }
    const expr = Expr.in(Env, ({ row }) =>
      Expr.matchTagsExhaustive(row.u, {
        A: a => Sets.count(a.tags),
        B: b => b.n,
      }),
    )
    const wire = await run(Artifact.encodeExpr(expr))
    for (const badForm of ['option', 'storage'] as const) {
      const tampered: Artifact.PortableArtifact = {
        ...wire,
        nodes: wire.nodes.map(entry =>
          entry._tag === 'Path' && entry.segments.join('.') === 'row.u.tags'
            ? { ...entry, forms: ['storage', 'exact', 'exact', badForm] }
            : entry,
        ),
      }
      const err = await failOf(Artifact.decodeExpr(tampered, { env: Env, result: Schema.Int }))
      expect(err).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.u.tags' })
    }
    // Honest decode still succeeds and agrees with reference.
    const honest = await run(Artifact.decodeExpr(wire, { env: Env, result: Schema.Int }))
    expect(Expr.evalResult(honest, { row: { u: { _tag: 'A', tags: new Set(['x']) } } })).toEqual(
      Expr.evalResult(expr, { row: { u: { _tag: 'A', tags: new Set(['x']) } } }),
    )

    // Arr.keyed inside Match case also refuses tampered forms.
    const Row = Schema.Struct({ id: Schema.String })
    const KeyedUnion = Schema.Union([
      Schema.TaggedStruct('A', { items: Arr.keyed(Row, r => r.id) }),
      Schema.TaggedStruct('B', { n: Schema.Int }),
    ])
    const KEnv = { row: Schema.Struct({ u: KeyedUnion }) }
    const kExpr = Expr.in(KEnv, ({ row }) =>
      Expr.matchTagsExhaustive(row.u, {
        A: a => Arr.count(a.items),
        B: b => b.n,
      }),
    )
    const kWire = await run(Artifact.encodeExpr(kExpr))
    const kTampered: Artifact.PortableArtifact = {
      ...kWire,
      nodes: kWire.nodes.map(entry =>
        entry._tag === 'Path' && entry.segments.join('.') === 'row.u.items'
          ? { ...entry, forms: ['storage', 'exact', 'exact', 'option'] }
          : entry,
      ),
    }
    const kErr = await failOf(Artifact.decodeExpr(kTampered, { env: KEnv, result: Schema.Int }))
    expect(kErr).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.u.items' })
  })

  it('M4: preserves PathNode.set on Sets.of inside Match case when sibling variant has plain Array', async () => {
    const U = Schema.Union([
      Schema.TaggedStruct('A', { tags: Sets.of(Schema.String) }),
      Schema.TaggedStruct('B', { tags: Schema.Array(Schema.String) }),
    ])
    const Env = { row: Schema.Struct({ u: U }) }
    const expr = Expr.in(Env, ({ row }) =>
      Expr.matchTagsExhaustive(row.u, {
        A: a => Sets.has(a.tags, 'x'),
        B: b => Arr.has(b.tags, 'x'),
      }),
    )
    const wire = await run(Artifact.encodeExpr(expr))
    const decoded = await run(Artifact.decodeExpr(wire, { env: Env, result: Schema.Boolean }))
    expect(Node.$is('Match')(decoded.node)).toBe(true)
    if (Node.$is('Match')(decoded.node)) {
      const armA = decoded.node.cases.find(([label]) => label === 'A')![1]
      expect(Node.$is('Call')(armA)).toBe(true)
      if (Node.$is('Call')(armA)) {
        const pathA = armA.args[0]!
        expect(Node.$is('Path')(pathA) && pathA.set !== undefined).toBe(true)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// H7: Rows over If / Related / unknown elementAst
// ---------------------------------------------------------------------------
describe('H7: Rows over If, Related, and unknown elementAst', () => {
  it('round-trips honest Rows fold over If(flag, listA, listB)', async () => {
    const Item = Schema.Struct({ x: Schema.Int })
    const Env = {
      row: Schema.Struct({
        flag: Schema.Boolean,
        a: Schema.Array(Item),
        b: Schema.Array(Item),
      }),
    }
    const expr = Expr.in(Env, ({ row }) =>
      Arr.any(Expr.when(row.flag, { then: row.a, else: row.b }), each => Ord.gt(each.x, 0)),
    )
    const wire = await run(Artifact.encodeExpr(expr))
    const decoded = await run(Artifact.decodeExpr(wire, { env: Env, result: Schema.Boolean }))
    for (const flag of [true, false]) {
      const input = { row: { flag, a: [{ x: 2 }], b: [{ x: -1 }] } }
      expect(Expr.evalResult(decoded, input)).toEqual(Expr.evalResult(expr, input))
    }
  })

  it('refuses forged bound:0 read:null inside Rows over If and over Lit when allowUntypedReads is false', async () => {
    const SecretItem = Schema.Struct({ secret: Schema.Unknown })
    const Env = {
      row: Schema.Struct({
        flag: Schema.Boolean,
        a: Schema.Array(SecretItem),
        b: Schema.Array(SecretItem),
      }),
    }
    const honest = Expr.in(Env, ({ row }) =>
      Arr.any(Expr.when(row.flag, { then: row.a, else: row.b }), each => Eq.is(each.secret, 'ok')),
    )
    const wire = await run(Artifact.encodeExpr(honest))
    const forgedIf: Artifact.PortableArtifact = {
      ...wire,
      nodes: wire.nodes.map(entry =>
        entry._tag === 'Path' && entry.bound === 0
          ? { _tag: 'Path', segments: entry.segments, bound: 0, read: null }
          : entry,
      ),
    }
    const errIf = await failOf(Artifact.decodeExpr(forgedIf, { env: Env, result: Schema.Boolean }))
    expect(errIf).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read' })

    // Even when elementAst is genuinely unknown (Rows over Lit([...])), bound: 0 read: null is refused!
    const forgedLit: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: [{ secret: 'x' }] },
        { _tag: 'Path', segments: ['secret'], bound: 0, read: null },
        { _tag: 'Lit', value: 'x' },
        { _tag: 'Call', op: { _tag: 'Core', id: 'eq.is' }, args: [1, 2] },
        { _tag: 'Rows', fold: 'any', over: { _tag: 'List', list: 0 }, where: 3, set: [] },
      ],
    }
    const errLit = await failOf(
      Artifact.decodeExpr(forgedLit, { env: Env, result: Schema.Boolean }),
    )
    expect(errLit).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read' })
  })

  it('round-trips honest Relation.any with relations option and validates bound path claims', async () => {
    const Order = Schema.Struct({ id: Schema.String })
    const Line = Schema.Struct({ orderId: Schema.String, qty: Schema.Int })
    const Lines = Relation.define({
      name: 'lines',
      from: Line,
      to: Order,
      by: l => l.orderId,
      key: o => o.id,
    })
    const Env = { order: Order }
    const expr = Expr.in(Env, ({ order }) =>
      Relation.any(order, Lines, line => Ord.gt(line.qty, 0)),
    )
    const wire = await run(Artifact.encodeExpr(expr))

    // Without relations supplied, claimed read cannot be verified.
    const errNoRel = await failOf(Artifact.decodeExpr(wire, { env: Env, result: Schema.Boolean }))
    expect(errNoRel).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read' })

    // With relations supplied, honest decode succeeds and evaluates identically to original.
    const decoded = await run(
      Artifact.decodeExpr(wire, { env: Env, result: Schema.Boolean, relations: [Lines] }),
    )
    const sample = {
      order: Relation.withRows({ id: 'o1' }, Lines, [{ orderId: 'o1', qty: 3 }]),
    }
    expect(Expr.evalResult(decoded, sample)).toEqual(Expr.evalResult(expr, sample))
    expect(Expr.evaluate(decoded, sample)).toBe(true)

    // Tampered read on related bound path is refused.
    const tampered: Artifact.PortableArtifact = {
      ...wire,
      nodes: wire.nodes.map(entry =>
        entry._tag === 'Path' && entry.bound === 0
          ? { ...entry, read: { _tag: 'Number', checks: [] } }
          : entry,
      ),
    }
    const errTampered = await failOf(
      Artifact.decodeExpr(tampered, { env: Env, result: Schema.Boolean, relations: [Lines] }),
    )
    expect(errTampered).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'qty' })
  })
})

// ---------------------------------------------------------------------------
// H8 + H9: inferNodeKind branch order & fitsResult list/set Schema checks
// ---------------------------------------------------------------------------
describe('H8 + H9: array/set op kind inference and list/set check enforcement', () => {
  const ListEnv = {
    row: Schema.Struct({ xs: Schema.Array(Schema.Int), ys: Schema.Array(Schema.Int) }),
  }

  it('H8: round-trips arr.append, arr.include, arr.exclude, and arr.move honestly', async () => {
    const cases = [
      Expr.in(ListEnv, ({ row }) =>
        Build.wrap<unknown, ReadonlyArray<number>>(
          Node.Call({ op: Arr.appendOp, args: [row.xs.node, Node.Lit({ value: 9 })] }),
        ),
      ),
      Expr.in(ListEnv, ({ row }) => Sets.include(row.xs, 9)),
      Expr.in(ListEnv, ({ row }) => Sets.exclude(row.xs, 2)),
      Expr.in(ListEnv, ({ row }) =>
        Build.wrap<unknown, ReadonlyArray<number>>(
          Node.Call({
            op: Arr.moveOp,
            args: [
              row.xs.node,
              Node.Lit({ value: 'id' }),
              Node.Lit({ value: 0 }),
              Node.Lit({ value: 1 }),
            ],
          }),
        ),
      ),
    ]
    const sample = { row: { xs: [1, 2, 3], ys: [2, 4] } }
    for (const expr of cases) {
      const wire = await run(Artifact.encodeExpr(expr))
      const decoded = await run(
        Artifact.decodeExpr(wire, { env: ListEnv, result: Schema.Array(Schema.Int) }),
      )
      expect(Expr.evalResult(decoded, sample)).toEqual(Expr.evalResult(expr, sample))
    }
  })

  it('H9: refuses list/set-transforming ops when result carries length or refinement checks', async () => {
    const Min2 = Schema.Array(Schema.Int).check(Schema.isMinLength(2))
    const Max2 = Schema.Array(Schema.Int).check(Schema.isMaxLength(2))
    const CheckedEnv = { row: Schema.Struct({ xs: Min2, ys: Min2 }) }

    const keepWire = await run(
      Artifact.encodeExpr(
        Expr.in(CheckedEnv, ({ row }) => Arr.keep(row.xs, () => Expr.lit(false))),
      ),
    )
    expect(
      await failOf(Artifact.decodeExpr(keepWire, { env: CheckedEnv, result: Min2 })),
    ).toMatchObject({
      _tag: 'ArtifactDecodeError',
      phase: 'type',
    })

    const diffWire = await run(
      Artifact.encodeExpr(Expr.in(CheckedEnv, ({ row }) => Sets.difference(row.xs, row.xs))),
    )
    expect(
      await failOf(Artifact.decodeExpr(diffWire, { env: CheckedEnv, result: Min2 })),
    ).toMatchObject({
      _tag: 'ArtifactDecodeError',
      phase: 'type',
    })

    const appendWire = await run(
      Artifact.encodeExpr(
        Expr.in({ row: Schema.Struct({ xs: Max2 }) }, ({ row }) =>
          Build.wrap<unknown, ReadonlyArray<number>>(
            Node.Call({ op: Arr.appendOp, args: [row.xs.node, Node.Lit({ value: 9 })] }),
          ),
        ),
      ),
    )
    expect(
      await failOf(
        Artifact.decodeExpr(appendWire, {
          env: { row: Schema.Struct({ xs: Max2 }) },
          result: Max2,
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    const unionWire = await run(
      Artifact.encodeExpr(
        Expr.in({ row: Schema.Struct({ xs: Max2, ys: Max2 }) }, ({ row }) =>
          Sets.union(row.xs, row.ys),
        ),
      ),
    )
    expect(
      await failOf(
        Artifact.decodeExpr(unionWire, {
          env: { row: Schema.Struct({ xs: Max2, ys: Max2 }) },
          result: Max2,
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Wrapper check on NullOr(Array(Int)) must also refuse list-mutating ops.
    const PlainNullList = Schema.NullOr(Schema.Array(Schema.Int))
    const CheckedNullList = PlainNullList.check(
      Schema.makeFilter(v => v === null || v.length >= 1, { title: 'nonEmptyWhenPresent' }),
    )
    const nullKeepWire = await run(
      Artifact.encodeExpr(
        Expr.in({ row: Schema.Struct({ xs: PlainNullList }) }, ({ row }) =>
          Arr.keep(row.xs, () => Expr.lit(false)),
        ),
      ),
    )
    expect(
      await failOf(
        Artifact.decodeExpr(nullKeepWire, {
          env: { row: Schema.Struct({ xs: PlainNullList }) },
          result: CheckedNullList,
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  })
})

// ---------------------------------------------------------------------------
// H10 + M2 + L1 + L4: decodeBundle canonicality, narrowed case labels, requires: [], boundJson parity
// ---------------------------------------------------------------------------
describe('H10 + M2 + L1 + L4: decodeBundle canonicality, narrowing parity, and limits', () => {
  it('H10: decodeBundle refuses Core Call carrying calls payload even with recomputed fingerprint', async () => {
    const Env = { state: Schema.Struct({ n: Schema.Int }) }
    const expr = Expr.in(Env, ({ state }) => Ord.gt(state.n, 0))
    const bundle = await run(Artifact.encodeExprBundle(expr, { env: Env, profile: safeIntProfile }))
    const forgedNodes = bundle.nodes.map(entry =>
      entry._tag === 'Call' && entry.op._tag === 'Core'
        ? { ...entry, calls: 'forged-core-calls-payload' }
        : entry,
    )
    const hashes = Result.getOrThrow(tableHashes(forgedNodes))
    const forged = { ...bundle, nodes: forgedNodes, fingerprint: hashes[bundle.node]! }
    const err = await failOf(Artifact.decodeBundle(forged, { env: Env, profile: safeIntProfile }))
    expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })
  })

  it('M2: decodeBundle rejects invalid inner Match case label under outer Match narrowing', async () => {
    const InnerA = Schema.Union([
      Schema.TaggedStruct('X', { v: Schema.Int }),
      Schema.TaggedStruct('Y', { v: Schema.Int }),
    ])
    const InnerB = Schema.Union([
      Schema.TaggedStruct('Z', { v: Schema.Int }),
      Schema.TaggedStruct('W', { v: Schema.Int }),
    ])
    const Outer = Schema.Union([
      Schema.TaggedStruct('A', { inner: InnerA }),
      Schema.TaggedStruct('B', { inner: InnerB }),
    ])
    const Env = { state: Schema.Struct({ u: Outer }) }
    const honest = Expr.in(Env, ({ state }) =>
      Expr.matchTagsExhaustive(state.u, {
        A: a => Expr.matchTagsExhaustive(a.inner, { X: x => x.v, Y: y => y.v }),
        B: b => Expr.matchTagsExhaustive(b.inner, { Z: z => z.v, W: w => w.v }),
      }),
    )
    const bundle = await run(
      Artifact.encodeExprBundle(honest, { env: Env, profile: safeIntProfile }),
    )
    // Swap an inner case label under A from 'X' to 'Z' (valid only under B).
    const tamperedNodes = bundle.nodes.map(entry =>
      entry._tag === 'Match' && entry.cases.some(([label]) => label === 'X')
        ? {
            ...entry,
            cases: entry.cases.map(([label, idx]) => [label === 'X' ? 'Z' : label, idx] as const),
          }
        : entry,
    )
    const hashes = Result.getOrThrow(tableHashes(tamperedNodes))
    const tampered = { ...bundle, nodes: tamperedNodes, fingerprint: hashes[bundle.node]! }
    const err = await failOf(Artifact.decodeBundle(tampered, { env: Env, profile: safeIntProfile }))
    expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema', path: 'Match.cases' })
  })

  it('L1: decodeBundle rejects non-canonical requires: [] on transition writes', async () => {
    const State = Schema.Struct({ count: Schema.Int })
    const Input = Schema.Struct({ delta: Schema.Int })
    const Supplied = Schema.Struct({})
    const t = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.add(state.count, input.delta)],
    })
    const bundle = await run(Artifact.encodeTransitionBundle(t, { profile: safeIntProfile }))
    const forged = {
      ...bundle,
      writes: bundle.writes.map(w => ({ ...w, requires: [] })),
    }
    const err = await failOf(
      Artifact.decodeBundle(forged, {
        env: { state: State, input: Input, supplied: Supplied },
        profile: safeIntProfile,
      }),
    )
    expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })
  })

  it('L4: decodeBundle floors boundJson string limit at 80 for sha256 fingerprints under tiny limits', async () => {
    const Env = { state: Schema.Struct({ n: Schema.Int }) }
    const tinyProfile = {
      ...safeIntProfile,
      limits: { ...safeIntProfile.limits, maxStringLength: 20 },
    }
    const expr = Expr.in(Env, ({ state }) => Ord.gt(state.n, 0))
    const bundle = await run(Artifact.encodeExprBundle(expr, { env: Env, profile: safeIntProfile }))
    const decoded = await run(Artifact.decodeBundle(bundle, { env: Env, profile: tinyProfile }))
    expect(decoded.fingerprint).toBe(bundle.fingerprint)
  })
})

// ---------------------------------------------------------------------------
// H11 + M1: Single-read getter isolation & non-plain class instance rejection
// ---------------------------------------------------------------------------
describe('H11 + M1: getter isolation, TOCTOU elimination, and non-plain object rejection', () => {
  const Env = { state: Schema.Struct({ n: Schema.Int }) }

  it('H11: throwing getters fail with typed ArtifactDecodeError (never Die) in decodeExpr and decodeBundle', async () => {
    const explosive = {
      codecVersion: Artifact.CODEC_VERSION,
      get nodes() {
        throw new Error('getter-exploded')
      },
    }
    const exprExit = await Effect.runPromiseExit(
      Artifact.decodeExpr(explosive, { env: Env, result: Schema.Int }),
    )
    expect(Exit.isFailure(exprExit)).toBe(true)
    if (Exit.isFailure(exprExit)) {
      expect(Cause.hasDies(exprExit.cause)).toBe(false)
      expect(Cause.hasFails(exprExit.cause)).toBe(true)
    }

    const bundleExit = await Effect.runPromiseExit(
      Artifact.decodeBundle(explosive, { env: Env, profile: safeIntProfile }),
    )
    expect(Exit.isFailure(bundleExit)).toBe(true)
    if (Exit.isFailure(bundleExit)) {
      expect(Cause.hasDies(bundleExit.cause)).toBe(false)
      expect(Cause.hasFails(bundleExit.cause)).toBe(true)
    }
  })

  it('H11: changing getter TOCTOU is read at most once in decodeExpr and decodeBundle', async () => {
    let exprReads = 0
    const deep80 = Array.from({ length: 80 }).reduce<unknown>(acc => [acc], 0)
    const toctouExpr = {
      codecVersion: Artifact.CODEC_VERSION,
      get nodes() {
        exprReads++
        return exprReads === 1 ? [{ _tag: 'Lit', value: 1 }] : [{ _tag: 'Lit', value: deep80 }]
      },
    }
    await run(
      Artifact.decodeExpr(toctouExpr, {
        env: Env,
        result: Schema.Int,
        limits: { maxDepth: 5 },
      }),
    )
    expect(exprReads).toBe(1)

    let bundleReads = 0
    const honestBundle = await run(
      Artifact.encodeExprBundle(
        Expr.in(Env, ({ state }) => Ord.gt(state.n, 0)),
        { env: Env, profile: safeIntProfile },
      ),
    )
    const toctouBundle = {
      ...honestBundle,
      get fingerprint() {
        bundleReads++
        return bundleReads === 1 ? honestBundle.fingerprint : 'x'.repeat(200_000)
      },
    }
    const decodedBundle = await run(
      Artifact.decodeBundle(toctouBundle, { env: Env, profile: safeIntProfile }),
    )
    expect(bundleReads).toBe(1)
    expect(decodedBundle.fingerprint).toBe(honestBundle.fingerprint)
  })

  it('M1: rejects non-plain class instances (Date, Set, Map, Option) in decodeExpr, decodeBundle, and PortableLiteral', async () => {
    const nonPlainValues: ReadonlyArray<unknown> = [
      new Date(0),
      new Set([1]),
      new Map([['a', 1]]),
      Option.some(1),
      Option.none(),
    ]
    for (const bad of nonPlainValues) {
      const wire = {
        codecVersion: Artifact.CODEC_VERSION,
        nodes: [{ _tag: 'Lit', value: bad }],
      }
      const errExpr = await failOf(Artifact.decodeExpr(wire, { env: Env, result: Schema.Unknown }))
      expect(errExpr).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })

      const errBundle = await failOf(
        Artifact.decodeBundle(
          {
            _tag: 'Expr',
            codecVersion: Artifact.CODEC_VERSION,
            profile: safeIntProfile.id,
            fingerprint: 'sha256:' + '0'.repeat(64),
            slots: [],
            nodes: [{ _tag: 'Lit', value: bad }],
            node: 0,
          },
          { env: Env, profile: safeIntProfile },
        ),
      )
      expect(errBundle).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })

      const direct = await Effect.runPromise(
        Effect.result(Schema.decodeUnknownEffect(Artifact.PortableLiteral)(bad)),
      )
      expect(Result.isFailure(direct)).toBe(true)
    }
  })
})

// ---------------------------------------------------------------------------
// M3 + M6: Schema.suspend path resolution, Rows.set field validation, Lit excess keys
// ---------------------------------------------------------------------------
describe('M3 + M6: Schema.suspend resolution, Rows.set validation, and Lit excess keys', () => {
  it('M3: resolves paths through Schema.suspend during decodeExpr and decodeForSchema', async () => {
    const Leaf = Schema.Struct({ v: Schema.Int })
    const PlainOuter = Schema.Struct({ next: Schema.NullOr(Leaf) })
    const SuspendedOuter = Schema.Struct({
      next: Schema.NullOr(Schema.suspend(() => Leaf)),
    })
    const expr = Expr.in({ tree: PlainOuter }, ({ tree }) => tree.next.v)
    const wire = await run(Artifact.encodeExpr(expr))
    const decoded = await run(
      Artifact.decodeExpr(wire, {
        env: { tree: SuspendedOuter },
        result: Schema.NullOr(Schema.Int),
      }),
    )
    const sample = { tree: { next: { v: 7 } } }
    expect(Expr.evalResult(decoded, sample)).toEqual(Expr.evalResult(expr, sample))
  })

  it('M6: refuses Rows.set with undeclared field names or __proto__', async () => {
    const Row = Schema.Struct({ a: Schema.Int })
    const Env = { rows: Schema.Array(Row) }
    const honestPath = await run(Artifact.encodeExpr(Expr.in(Env, ({ rows }) => rows)))
    const rowsEntry = honestPath.nodes[0]!

    for (const badField of ['undeclared', '__proto__']) {
      const forged: Artifact.PortableArtifact = {
        codecVersion: Artifact.CODEC_VERSION,
        nodes: [
          rowsEntry,
          { _tag: 'Lit', value: 1 },
          {
            _tag: 'Rows',
            fold: 'patch',
            over: { _tag: 'List', list: 0 },
            set: [[badField, 1]],
          },
        ],
      }
      const err = await failOf(Artifact.decodeExpr(forged, { env: Env, result: Schema.Unknown }))
      expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'scope' })
    }
  })

  it('M6: refuses Lit struct carrying excess undeclared keys for closed Struct result', async () => {
    const Closed = Schema.Struct({ a: Schema.Int })
    const Env = { n: Schema.Int }
    const forged: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Lit', value: { a: 1, extra: 'undeclared' } }],
    }
    const err = await failOf(Artifact.decodeExpr(forged, { env: Env, result: Closed }))
    expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  })
})
