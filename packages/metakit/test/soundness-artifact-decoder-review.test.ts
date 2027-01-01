/**
 * Regression and security tests for the 2026-12-21 outside reader + security
 * review of `Artifact.decodeExpr`, `Artifact.decodeForSchema`, and
 * `Artifact.decodeBundle` (H1-H11, M1-M6, L1, L4).
 */
import { Cause, Effect, Exit, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Opt, Ord, Path, Rec, Sets, Transition } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import { tableHashes } from '../src/artifactEntry.js'
import { kindOfAst } from '../src/artifactKinds.js'
import * as Build from '../src/build.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyedList.js'
import * as Language from '../src/language.js'
import * as Node from '../src/node.js'
import * as Relation from '../src/relation.js'

const failOf = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.flip(effect))
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const safeIntProfile = Language.safeIntK3

describe('result claims include absence produced inside an operator', () => {
  const env = { row: Schema.Struct({ d: Schema.Int, x: Schema.NullOr(Schema.Int) }) }
  const schema = Schema.Struct(env)
  const { row } = Path.from(schema)
  const remainder = (r: typeof row) => Num.rem(7, r.d, { onZero: 'null' })
  const missing = { row: { d: 0, x: null } }
  const present = { row: { d: 2, x: 5 } }
  const Box = Schema.Struct({
    d: Schema.Int,
    x: Schema.NullOr(Schema.Int),
    absent: Schema.optionalKey(Schema.Int),
  })
  const box = (r: typeof row) => Rec.make(Box, { d: r.d, x: r.x })

  it.each([
    ['membership', (r: typeof row) => Eq.among(r.d, [2, null]), Schema.Boolean, true],
    [
      'division',
      (r: typeof row) => Num.div(7, r.d, { rounding: 'floor', onZero: 'null' }),
      Schema.Number,
      3,
    ],
    ['remainder', remainder, Schema.Int, 1],
    ['nested remainder', (r: typeof row) => Num.add(remainder(r), 1), Schema.Number, 2],
    [
      'constructed projection',
      (r: typeof row) =>
        Num.add(
          Rec.get(box(r), f => f.x),
          1,
        ),
      Schema.Number,
      6,
    ],
    [
      'projection',
      (r: typeof row) =>
        Num.add(
          Rec.get(r, f => f.x),
          1,
        ),
      Schema.Number,
      6,
    ],
  ] as const)('%s requires a nullable result on both routes', async (_, make, result, expected) => {
    const root = await run(Artifact.encodeExpr(make(row)))
    const term = Expr.in(env, (p): Expr.Expr<typeof schema.Type, boolean | number | null> =>
      make(p.row),
    )
    const slices = await run(Artifact.encodeExpr(term))
    const error = { _tag: 'ArtifactDecodeError', phase: 'type' }
    expect(await failOf(Artifact.decodeForSchema(root, { schema, result }))).toMatchObject(error)
    expect(await failOf(Artifact.decodeExpr(slices, { env, result }))).toMatchObject(error)
    const nullable = Schema.NullOr(result)
    for (const term of [
      await run(Artifact.decodeForSchema(root, { schema, result: nullable })),
      await run(Artifact.decodeExpr(slices, { env, result: nullable })),
    ]) {
      expect(Expr.evaluate(term, missing)).toBeNull()
      expect(Expr.evaluate(term, present)).toBe(expected)
    }
  })

  it('a refusal or a fallback keeps the result non-nullable', async () => {
    for (const term of [Num.rem(7, row.d), Opt.getOrElse(remainder(row), 9)]) {
      const wire = await run(Artifact.encodeExpr(term))
      const decoded = await run(Artifact.decodeForSchema(wire, { schema, result: Schema.Int }))
      expect(Expr.evalResult(decoded, missing)).toEqual(Expr.evalResult(term, missing))
      expect(Expr.evaluate(decoded, present)).toBe(1)
    }
  })

  it('a constructed field has its own nullability beside an omitted field', async () => {
    const record = box(row)
    const read = Num.add(
      Rec.get(record, f => f.d),
      1,
    )
    const wire = await run(Artifact.encodeExpr(read))
    const decoded = await run(Artifact.decodeForSchema(wire, { schema, result: Schema.Number }))
    expect(Expr.evaluate(decoded, missing)).toBe(1)
    const omitted = await run(
      Artifact.encodeExpr(
        Num.add(
          Rec.get(record, f => f.absent),
          1,
        ),
      ),
    )
    expect(
      await failOf(Artifact.decodeForSchema(omitted, { schema, result: Schema.Number })),
    ).toMatchObject({ phase: 'type' })
    const nullable = await run(
      Artifact.decodeForSchema(omitted, { schema, result: Schema.NullOr(Schema.Number) }),
    )
    expect(Expr.evaluate(nullable, present)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// H1 + H2 + H3 + H4 + M5: Hold plans, recordFits, OptionBeside, Key.by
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
    expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })

    // A record made for an Option field is answered with the plain value, which an Int field takes too.
    const OptXStruct = Schema.Struct({ x: Schema.Option(Schema.Int) })
    const EnvWithOpt = Schema.Struct({
      n: Schema.Int,
      optRec: OptXStruct,
    })
    const receiverAuthorizedOpt = await run(
      Artifact.encodeExpr(Rec.make(OptXStruct, { x: Expr.lit(42) })),
    )
    const asInt = await run(
      Artifact.decodeForSchema(receiverAuthorizedOpt, { schema: EnvWithOpt, result: IntStruct }),
    )
    expect(Expr.evaluate(asInt, { n: 0, optRec: { x: Option.none() } })).toEqual({ x: 42 })
    const none = await run(Artifact.encodeExpr(Rec.make(OptXStruct, { x: null })))
    const errType = await failOf(
      Artifact.decodeForSchema(none, { schema: EnvWithOpt, result: IntStruct }),
    )
    expect(errType).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // So is one made for a declared set: with the list it was given, which its elements must fit.
    const EnvWithSet = Schema.Struct({
      setRec: Schema.Struct({ xs: Sets.of(Schema.String) }),
    })
    const PlainArrStruct = Schema.Struct({ xs: Schema.Array(Schema.String) })
    const receiverAuthorizedSet = await run(
      Artifact.encodeExpr(
        Rec.make(Schema.Struct({ xs: Sets.of(Schema.String) }), { xs: Expr.lit(['a']) }),
      ),
    )
    const asList = await run(
      Artifact.decodeForSchema(receiverAuthorizedSet, {
        schema: EnvWithSet,
        result: PlainArrStruct,
      }),
    )
    expect(Expr.evaluate(asList, { setRec: { xs: new Set<string>() } })).toEqual({ xs: ['a'] })
    const errElement = await failOf(
      Artifact.decodeForSchema(receiverAuthorizedSet, {
        schema: EnvWithSet,
        result: Schema.Struct({ xs: Schema.Array(Schema.Int) }),
      }),
    )
    expect(errElement).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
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

    // Even when Env declares an optionalKey struct, omit hold without omitNull: true is refused.
    const EnvWithOptKey = Schema.Struct({
      optKey: Schema.Struct({ x: Schema.optionalKey(Schema.Int) }),
    })
    const errSubOptKey = await failOf(
      Artifact.decodeForSchema(forgedSub, { schema: EnvWithOptKey, result: Schema.Boolean }),
    )
    expect(errSubOptKey).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })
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
    expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })
  })

  it('H2: takes null for a field that may hold nothing, and for no other', async () => {
    const making: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: ['x'] },
        { _tag: 'Lit', value: null },
        { _tag: 'Call', op: { _tag: 'Core', id: 'rec.make' }, args: [0, 1] },
      ],
    }
    const decode = (x: Schema.Codec<unknown>) =>
      run(
        Effect.result(
          Artifact.decodeForSchema(making, { schema: Env, result: Schema.Struct({ x }) }),
        ),
      )
    const mayHoldNothing = [
      Schema.optionalKey(Schema.Int),
      Schema.Option(Schema.Int),
      NullIntStruct.fields.x,
    ]
    for (const x of mayHoldNothing) expect(Result.isSuccess(await decode(x))).toBe(true)
    expect(await decode(Schema.Int)).toMatchObject({ failure: { phase: 'type' } })
  })

  it('H2: takes the plain value a field declared an Option reads as, and none of another type', async () => {
    const making = (value: Artifact.PortableLiteral): Artifact.PortableArtifact => ({
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: ['opt'] },
        { _tag: 'Lit', value },
        { _tag: 'Call', op: { _tag: 'Core', id: 'rec.make' }, args: [0, 1] },
      ],
    })
    const row = { n: 0, maybe: null }
    for (const value of [42, null]) {
      const decoded = await run(
        Artifact.decodeForSchema(making(value), { schema: Env, result: OptStruct }),
      )
      expect(Expr.evaluate(decoded, row)).toEqual({ opt: value })
    }
    const err = await failOf(
      Artifact.decodeForSchema(making('text'), { schema: Env, result: OptStruct }),
    )
    expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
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

  it('H2: refuses rec.make of a value that may be null on a required field', async () => {
    const forgedIf: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: ['x'] },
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
    // A cast let a null in: the record is answered with it, so no receiver may be told of an Int there.
    expect(Expr.evaluate(honestPath, { row: { n: 0, maybe: null } })).toEqual({ x: null })
    const errCast = await failOf(
      Artifact.decodeExpr(wire, { env: { row: Env }, result: IntStruct }),
    )
    expect(errCast).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  })
})

describe('H3 + H4: records over a union with an Option and over lists of structured keys', () => {
  it('H3: round-trips Rec.make over Union([Option(Int), String]) with the plain value of either member', async () => {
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
    expect(decOut).toEqual(Result.succeed({ u: 1 }))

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
      xs: Build.wrap<typeof EnvSchema.Type, Path.Read<typeof ListA.Type>>(Path.nodeOf(E.row.rawA)),
      ys: Build.wrap<typeof EnvSchema.Type, Path.Read<typeof ListB.Type>>(Path.nodeOf(E.row.rawB)),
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
    // A term answers a keyed list as the list of its rows.
    expect(decRes).toEqual(Result.succeed({ xs: sample.row.rawA, ys: sample.row.rawB }))
  })
})

// ---------------------------------------------------------------------------
// H5 + H6 + M4: Match narrowing coupled (read, forms) + raw Sets.of / Keyed + PathNode.set
// ---------------------------------------------------------------------------
describe('H5 + H6 + M4: Match narrowing coupled claims, raw forms, and PathNode.set', () => {
  it.each([
    ['Unknown', Schema.Unknown, 'value'],
    ['String', Schema.String, 'exact'],
  ] as const)(
    'H5: refuses splicing narrowed %s read with Option form inside Match',
    async (tag, field, form) => {
      const U = Schema.Union([
        Schema.TaggedStruct('A', { x: field }),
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
      const honest = await run(Artifact.decodeExpr(wire, { env: Env, result: Schema.Unknown }))
      expect(Expr.evaluate(honest, { row: { u: { _tag: 'A', x: 'a' } } })).toBe('a')
      expect(Expr.evaluate(honest, { row: { u: { _tag: 'B', x: Option.some(7) } } })).toBe(7)
      const narrowed = wire.nodes.find(
        entry =>
          entry._tag === 'Path' &&
          entry.segments.join('.') === 'row.u.x' &&
          JSON.stringify(entry.read) === JSON.stringify({ _tag: tag, checks: [] }),
      )
      expect(narrowed).toMatchObject({ forms: ['storage', 'exact', 'exact', form] })
      const tampered: Artifact.PortableArtifact = {
        ...wire,
        nodes: wire.nodes.map(entry =>
          entry._tag === 'Path' && entry === narrowed
            ? { ...entry, forms: ['storage', 'exact', 'exact', 'option'] }
            : entry,
        ),
      }
      const err = await failOf(Artifact.decodeExpr(tampered, { env: Env, result: Schema.Unknown }))
      expect(err).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.u.x' })
      if (tag !== 'Unknown') return
      if (narrowed?._tag !== 'Path') throw new Error('missing narrowed path')
      const plain = { _tag: 'Some', value: 'plain' }
      expect(Expr.evaluate(honest, { row: { u: { _tag: 'A', x: plain } } })).toEqual(plain)

      const untyped: Artifact.PortableArtifact = {
        ...wire,
        nodes: wire.nodes.map(entry =>
          entry === narrowed
            ? { ...narrowed, read: null, forms: ['storage', 'storage', 'storage', 'storage'] }
            : entry,
        ),
      }
      const open = { row: Schema.Union([Env.row, Schema.Struct({ other: Schema.Int })]) }
      for (const [artifact, env] of [
        [{ ...wire, nodes: [narrowed] }, Env],
        [untyped, Env],
        [wire, open],
      ] as const) {
        const error = await failOf(
          Artifact.decodeExpr(artifact, { env, result: Schema.Unknown, allowUntypedReads: true }),
        )
        expect(error).toMatchObject({
          _tag: 'ArtifactDecodeError',
          phase: 'scope',
          path: 'row.u.x',
          detail: 'a union mixing Option with Unknown or Any',
        })
      }
    },
  )

  it('H6: refuses tampering Sets.of / Arr.keyed narrowed forms in decodeExpr and Match path forms in decodeBundle', async () => {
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

    // decodeBundle parity: tampering Match path forms in an expression bundle is refused.
    const BundleUnion = Schema.Union([
      Schema.TaggedStruct('Reset', {}),
      Schema.TaggedStruct('Set', { count: Schema.Int }),
    ])
    const BEnv = { msg: BundleUnion }
    const bExpr = Expr.in(BEnv, ({ msg }) =>
      Expr.matchTagsExhaustive(msg, { Reset: () => 0, Set: s => s.count }),
    )
    const bBundle = await run(
      Artifact.encodeExprBundle(bExpr, { env: BEnv, profile: safeIntProfile }),
    )
    const bTamperedNodes = bBundle.nodes.map(entry =>
      entry._tag === 'Path' && entry.segments.join('.') === 'msg._tag'
        ? { ...entry, forms: ['storage', 'storage', 'exact'] as const }
        : entry,
    )
    const bHashes = Result.getOrThrow(tableHashes(bTamperedNodes))
    const bTampered = { ...bBundle, nodes: bTamperedNodes, fingerprint: bHashes[bBundle.node]! }
    const bErr = await failOf(
      Artifact.decodeBundle(bTampered, { env: BEnv, profile: safeIntProfile }),
    )
    expect(bErr).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'msg._tag' })
  })

  it('M4: reads a Sets.of as its list inside Match case when sibling variant has plain Array', async () => {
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
    const node = Path.nodeOf(decoded)
    expect(Node.$is('Match')(node)).toBe(true)
    if (Node.$is('Match')(node)) {
      const armA = node.cases.find(([label]) => label === 'A')![1]
      expect(Node.$is('Call')(armA)).toBe(true)
      if (Node.$is('Call')(armA)) {
        const pathA = armA.args[0]!
        expect(
          Node.$is('Path')(pathA) && Option.exists(pathA.ast, ({ _tag }) => _tag === 'Arrays'),
        ).toBe(true)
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

    // Without relations supplied, the fold names one the receiver does not have.
    const errNoRel = await failOf(Artifact.decodeExpr(wire, { env: Env, result: Schema.Boolean }))
    expect(errNoRel).toMatchObject({ _tag: 'ArtifactDecodeError', path: 'Rows.over.lines' })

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
          Node.Call({ op: Arr.appendOp, args: [Path.nodeOf(row.xs), Node.Lit({ value: 9 })] }),
        ),
      ),
      Expr.in(ListEnv, ({ row }) => Sets.include(row.xs, 9)),
      Expr.in(ListEnv, ({ row }) => Sets.exclude(row.xs, 2)),
      Expr.in(ListEnv, ({ row }) =>
        Build.wrap<unknown, ReadonlyArray<number>>(
          Node.Call({
            op: Arr.moveOp,
            args: [
              Path.nodeOf(row.xs),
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
            Node.Call({ op: Arr.appendOp, args: [Path.nodeOf(row.xs), Node.Lit({ value: 9 })] }),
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

    // Additional H9 coverage across arr.include, arr.exclude, set.intersect, arr.with, and arr.move.
    const includeWire = await run(
      Artifact.encodeExpr(
        Expr.in({ row: Schema.Struct({ xs: Max2 }) }, ({ row }) => Sets.include(row.xs, 9)),
      ),
    )
    expect(
      await failOf(
        Artifact.decodeExpr(includeWire, {
          env: { row: Schema.Struct({ xs: Max2 }) },
          result: Max2,
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    const excludeWire = await run(
      Artifact.encodeExpr(Expr.in(CheckedEnv, ({ row }) => Sets.exclude(row.xs, 1))),
    )
    expect(
      await failOf(Artifact.decodeExpr(excludeWire, { env: CheckedEnv, result: Min2 })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    const intersectWire = await run(
      Artifact.encodeExpr(Expr.in(CheckedEnv, ({ row }) => Sets.intersect(row.xs, row.ys))),
    )
    expect(
      await failOf(Artifact.decodeExpr(intersectWire, { env: CheckedEnv, result: Min2 })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Custom non-length list refinements are refused even for length-preserving arr.with and arr.move.
    const CustomCheckedList = Schema.Array(Schema.Int).check(
      Schema.makeFilter(xs => xs.length === 0 || xs[0]! > 0, {
        title: 'firstPositive',
        representation: { id: 'test/firstPositive', payload: {} },
      }),
    )
    const CustomEnv = { row: Schema.Struct({ xs: CustomCheckedList }) }
    const withWire = await run(
      Artifact.encodeExpr(Expr.in(CustomEnv, ({ row }) => Arr.with(row.xs, 0, Expr.lit(-5)))),
    )
    expect(
      await failOf(Artifact.decodeExpr(withWire, { env: CustomEnv, result: CustomCheckedList })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    const moveWire = await run(
      Artifact.encodeExpr(
        Expr.in(CustomEnv, ({ row }) =>
          Build.wrap<unknown, ReadonlyArray<number>>(
            Node.Call({
              op: Arr.moveOp,
              args: [
                Path.nodeOf(row.xs),
                Node.Lit({ value: 'id' }),
                Node.Lit({ value: 0 }),
                Node.Lit({ value: 1 }),
              ],
            }),
          ),
        ),
      ),
    )
    expect(
      await failOf(Artifact.decodeExpr(moveWire, { env: CustomEnv, result: CustomCheckedList })),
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

  it('L4: decodeBundle matches decodeExpr on string-length floor (80) and depth-boundary equivalence', async () => {
    const Env = { state: Schema.Struct({ n: Schema.Int }) }
    const tinyProfile = {
      ...safeIntProfile,
      limits: { ...safeIntProfile.limits, maxStringLength: 20 },
    }
    const expr = Expr.in(Env, ({ state }) => Ord.gt(state.n, 0))
    const bundle = await run(Artifact.encodeExprBundle(expr, { env: Env, profile: safeIntProfile }))
    const decoded = await run(Artifact.decodeBundle(bundle, { env: Env, profile: tinyProfile }))
    expect(decoded.fingerprint).toBe(bundle.fingerprint)

    // Depth-boundary equivalence: depth === maxDepth succeeds, depth === maxDepth + 1 fails in both decoders.
    const depthLimits = { maxDepth: 4, maxNodes: 64, maxStringLength: 1024 }
    const depthProfile = { ...safeIntProfile, limits: depthLimits }
    const nested = (levels: number) => {
      let current: Expr.Expr<{ readonly state: { readonly n: number } }, number> = Expr.in(
        Env,
        ({ state }) => state.n,
      )
      for (let i = 0; i < levels; i++) current = Num.add(current, 1)
      return current
    }
    const atLimitExpr = nested(4)
    const overLimitExpr = nested(5)
    const atWire = await run(Artifact.encodeExpr(atLimitExpr))
    const overWire = await run(Artifact.encodeExpr(overLimitExpr))
    const atBundle = await run(
      Artifact.encodeExprBundle(atLimitExpr, { env: Env, profile: safeIntProfile }),
    )
    const overBundle = await run(
      Artifact.encodeExprBundle(overLimitExpr, { env: Env, profile: safeIntProfile }),
    )
    await run(Artifact.decodeExpr(atWire, { env: Env, result: Schema.Int, limits: depthLimits }))
    await run(Artifact.decodeBundle(atBundle, { env: Env, profile: depthProfile }))
    expect(
      await failOf(
        Artifact.decodeExpr(overWire, { env: Env, result: Schema.Int, limits: depthLimits }),
      ),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'depth' })
    expect(
      await failOf(Artifact.decodeBundle(overBundle, { env: Env, profile: depthProfile })),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'depth' })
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
    expect(kindOfAst(Schema.NullOr(Schema.suspend(() => Schema.Int)).ast)).toBe('number')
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

    const fromValue = Path.from(Schema.Struct({ tree: PlainOuter })).tree.next.v
    const decodedForSchema = await run(
      Artifact.decodeForSchema(await run(Artifact.encodeExpr(fromValue)), {
        schema: Schema.Struct({ tree: SuspendedOuter }),
        result: Schema.NullOr(Schema.Int),
      }),
    )
    expect(Expr.evalResult(decodedForSchema, sample)).toEqual(Expr.evalResult(expr, sample))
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

// ---------------------------------------------------------------------------
// Confirming review fixes (F1–F5 + PlainPortableRecord precision)
// ---------------------------------------------------------------------------
describe('F1: boundJson array proxy length validation and pre-traversal resource bound', () => {
  const Env = { state: Schema.Struct({ n: Schema.Int }) }

  const makeLengthProxy = (lengthValue: unknown) =>
    new Proxy([] as Array<unknown>, {
      get(target, prop, receiver) {
        if (prop === 'length') return lengthValue
        return Reflect.get(target, prop, receiver)
      },
    })

  it('refuses Symbol, throwing valueOf, negative, and fractional proxy array lengths in all three decoders', async () => {
    const throwingValueOf = {
      valueOf() {
        throw new Error('length-valueOf-exploded')
      },
    }
    const badLengths: ReadonlyArray<unknown> = [
      Symbol('bad-len'),
      throwingValueOf,
      -1,
      0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]
    for (const badLen of badLengths) {
      const proxyArr = makeLengthProxy(badLen)
      const exprWire = {
        codecVersion: Artifact.CODEC_VERSION,
        nodes: [{ _tag: 'Lit', value: proxyArr }],
      }
      const exprExit = await Effect.runPromiseExit(
        Artifact.decodeExpr(exprWire, { env: Env, result: Schema.Unknown }),
      )
      expect(Exit.isFailure(exprExit)).toBe(true)
      if (Exit.isFailure(exprExit)) {
        expect(Cause.hasDies(exprExit.cause)).toBe(false)
        const err = await failOf(
          Artifact.decodeExpr(exprWire, { env: Env, result: Schema.Unknown }),
        )
        expect(err).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })
      }

      const schemaErr = await failOf(
        Artifact.decodeForSchema(exprWire, {
          schema: Schema.Struct(Env),
          result: Schema.Unknown,
        }),
      )
      expect(schemaErr).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })

      const bundleWire = {
        _tag: 'Expr',
        codecVersion: Artifact.CODEC_VERSION,
        profile: safeIntProfile.id,
        fingerprint: 'sha256:' + '0'.repeat(64),
        slots: [],
        nodes: [{ _tag: 'Lit', value: proxyArr }],
        node: 0,
      }
      const bundleErr = await failOf(
        Artifact.decodeBundle(bundleWire, { env: Env, profile: safeIntProfile }),
      )
      expect(bundleErr).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })
    }
  })

  it('enforces maxJsonValues before traversing huge sparse/proxy array lengths', async () => {
    let elementReads = 0
    const hugeProxy = new Proxy([] as Array<unknown>, {
      get(target, prop, receiver) {
        if (prop === 'length') return 1_000_000_000
        if (typeof prop === 'string' && /^\d+$/.test(prop)) elementReads++
        return Reflect.get(target, prop, receiver)
      },
    })
    const wire = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Lit', value: hugeProxy }],
    }
    const err = await failOf(
      Artifact.decodeExpr(wire, {
        env: Env,
        result: Schema.Unknown,
        limits: { maxNodes: 8 },
      }),
    )
    expect(err).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'nodes' })
    expect(elementReads).toBe(0)
  })
})

describe('F2: explicit absence admission in general result proof', () => {
  const Env = {
    row: Schema.Struct({
      n: Schema.Int,
      s: Schema.Literals(['a', 'b']),
      onlyNull: Schema.Null,
      xs: Schema.Array(Schema.Int),
    }),
  }

  it('refuses If(true, null, 1) and Match/coalesce/strict null branches for non-nullable Schema.Int', async () => {
    const ifNull: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: true },
        { _tag: 'Lit', value: null },
        { _tag: 'Lit', value: 1 },
        { _tag: 'If', cond: 0, then: 1, otherwise: 2 },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(ifNull, { env: Env, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Same expression succeeds when result explicitly admits null.
    const decodedNullable = await run(
      Artifact.decodeExpr(ifNull, { env: Env, result: Schema.NullOr(Schema.Int) }),
    )
    expect(
      Expr.evaluate(decodedNullable, { row: { n: 1, s: 'a', onlyNull: null, xs: [] } }),
    ).toBeNull()

    // Literal null condition in If is refused for non-nullable Schema.Int.
    const ifNullCond: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: null },
        { _tag: 'Lit', value: 1 },
        { _tag: 'Lit', value: 2 },
        { _tag: 'If', cond: 0, then: 1, otherwise: 2 },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(ifNullCond, { env: Env, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Match with a null case arm or null otherwise is refused for Schema.Int.
    const sRead = (await run(Artifact.encodeExpr(Expr.in(Env, ({ row }) => row.s)))).nodes[0]!
    const matchNullArm: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        sRead,
        { _tag: 'Lit', value: null },
        { _tag: 'Lit', value: 1 },
        {
          _tag: 'Match',
          on: 0,
          cases: [
            ['a', 1],
            ['b', 2],
          ],
        },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(matchNullArm, { env: Env, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // null.coalesce(1, null) is refused for Schema.Int, whereas null.coalesce(null, 1) succeeds.
    const coalesceTrailingNull: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: 1 },
        { _tag: 'Lit', value: null },
        { _tag: 'Call', op: { _tag: 'Core', id: 'null.coalesce' }, args: [0, 1] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(coalesceTrailingNull, { env: Env, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    const coalesceLeadingNull: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: null },
        { _tag: 'Lit', value: 1 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'null.coalesce' }, args: [0, 1] },
      ],
    }
    const decCoalesce = await run(
      Artifact.decodeExpr(coalesceLeadingNull, { env: Env, result: Schema.Int }),
    )
    expect(Expr.evaluate(decCoalesce, { row: { n: 1, s: 'a', onlyNull: null, xs: [] } })).toBe(1)

    // Strict op with literal null argument is refused for Schema.Int.
    const addNull: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: null },
        { _tag: 'Lit', value: 1 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'num.add' }, args: [0, 1] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(addNull, { env: Env, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Null-only Path branch in If(true, row.onlyNull, 1) is refused for Schema.Int.
    const onlyNullRead = (await run(Artifact.encodeExpr(Expr.in(Env, ({ row }) => row.onlyNull))))
      .nodes[0]!
    const ifNullPath: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: true },
        onlyNullRead,
        { _tag: 'Lit', value: 1 },
        { _tag: 'If', cond: 0, then: 1, otherwise: 2 },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(ifNullPath, { env: Env, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // arr.append(xs, null) is refused for Array(Int).
    const xsRead = (await run(Artifact.encodeExpr(Expr.in(Env, ({ row }) => row.xs)))).nodes[0]!
    const appendNull: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsRead,
        { _tag: 'Lit', value: null },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.append' }, args: [0, 1] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(appendNull, { env: Env, result: Schema.Array(Schema.Int) })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  })
})

describe('F3: element-preservation proof across composed list ops, folds, patches, and tuples', () => {
  const Row = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const CheckedRow = Row.pipe(Expr.refine($ => Ord.lte($.a, $.b)))
  const Env = {
    row: Schema.Struct({
      xs: Schema.Array(Schema.Int),
      ys: Schema.Array(Schema.String),
      rows: Schema.Array(Row),
      checkedRows: Schema.Array(CheckedRow),
      mixedTuple: Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Int]),
    }),
  }

  it('refuses arr.at, nested list ops, and folds consuming unproved arr.append / arr.with / arr.include / set.union', async () => {
    const xsEntry = (await run(Artifact.encodeExpr(Expr.in(Env, ({ row }) => row.xs)))).nodes[0]!
    const ysEntry = (await run(Artifact.encodeExpr(Expr.in(Env, ({ row }) => row.ys)))).nodes[0]!

    // `arr.at` and `find` may give null: a result that admits it leaves only the element to refuse.
    // arr.at(arr.append(xs, "wrong"), 0)
    const atAppendWrong: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: 'wrong' },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.append' }, args: [0, 1] },
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [2, 3] },
      ],
    }
    expect(
      await failOf(
        Artifact.decodeExpr(atAppendWrong, { env: Env, result: Schema.NullOr(Schema.Int) }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // arr.at(arr.with(xs, 0, "wrong"), 0)
    const atWithWrong: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: 0 },
        { _tag: 'Lit', value: 'wrong' },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.with' }, args: [0, 1, 2] },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [3, 1] },
      ],
    }
    expect(
      await failOf(
        Artifact.decodeExpr(atWithWrong, { env: Env, result: Schema.NullOr(Schema.Int) }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // arr.at(arr.include(xs, "wrong"), 0)
    const atIncludeWrong: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: 'wrong' },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.include' }, args: [0, 1] },
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [2, 3] },
      ],
    }
    expect(
      await failOf(
        Artifact.decodeExpr(atIncludeWrong, { env: Env, result: Schema.NullOr(Schema.Int) }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // arr.at(set.union(xs, ys), 0) where ys: Array(String)
    const atUnionMixed: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        ysEntry,
        { _tag: 'Call', op: { _tag: 'Core', id: 'set.union' }, args: [0, 1] },
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [2, 3] },
      ],
    }
    expect(
      await failOf(
        Artifact.decodeExpr(atUnionMixed, { env: Env, result: Schema.NullOr(Schema.Int) }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // arr.at(set.union(xs, ["wrong"]), 0)
    const atUnionLitWrong: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: ['wrong'] },
        { _tag: 'Call', op: { _tag: 'Core', id: 'set.union' }, args: [0, 1] },
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [2, 3] },
      ],
    }
    expect(
      await failOf(
        Artifact.decodeExpr(atUnionLitWrong, { env: Env, result: Schema.NullOr(Schema.Int) }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Nested: arr.at(arr.exclude(arr.append(xs, "wrong"), 0), 0)
    const nestedExcludeAppend: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: 'wrong' },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.append' }, args: [0, 1] },
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.exclude' }, args: [2, 3] },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [4, 3] },
      ],
    }
    expect(
      await failOf(
        Artifact.decodeExpr(nestedExcludeAppend, { env: Env, result: Schema.NullOr(Schema.Int) }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Rows.find(arr.append(xs, "wrong"), () => true) against Schema.Int
    const findAppendWrong: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: 'wrong' },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.append' }, args: [0, 1] },
        { _tag: 'Lit', value: true },
        { _tag: 'Rows', fold: 'find', over: { _tag: 'List', list: 2 }, where: 3, set: [] },
      ],
    }
    expect(
      await failOf(
        Artifact.decodeExpr(findAppendWrong, { env: Env, result: Schema.NullOr(Schema.Int) }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Rows.any(arr.append(xs, "wrong"), x => Ord.gt(x, 0)) refuses bound read claiming Int
    const intIface = JSON.parse(JSON.stringify(await run(Artifact.schemaInterface(Schema.Int))))
    const foldOverAppendWrong: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: 'wrong' },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.append' }, args: [0, 1] },
        { _tag: 'Path', segments: [], bound: 0, read: intIface, forms: ['exact'] },
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'ord.gt' }, args: [3, 4] },
        { _tag: 'Rows', fold: 'any', over: { _tag: 'List', list: 2 }, where: 5, set: [] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(foldOverAppendWrong, { env: Env, result: Schema.Boolean })),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read' })

    // Positive (R2.2): arr.at can return null past end of list, so Schema.Int is refused while
    // Schema.NullOr(Schema.Int) succeeds and evaluates properly.
    const atAppendGood: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: 99 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.append' }, args: [0, 1] },
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [2, 3] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(atAppendGood, { env: Env, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
    const decGood = await run(
      Artifact.decodeExpr(atAppendGood, { env: Env, result: Schema.NullOr(Schema.Int) }),
    )
    expect(
      Expr.evaluate(decGood, {
        row: { xs: [], ys: [], rows: [], checkedRows: [], mixedTuple: ['s'] },
      }),
    ).toBe(99)
  })

  it('refuses arr.at and folds over Rows.patch with ill-typed replacement or struct-level checks, and rejects TupleWithRest', async () => {
    const rowsEntry = (await run(Artifact.encodeExpr(Expr.in(Env, ({ row }) => row.rows))))
      .nodes[0]!
    const checkedRowsEntry = (
      await run(Artifact.encodeExpr(Expr.in(Env, ({ row }) => row.checkedRows)))
    ).nodes[0]!
    const tupleEntry = (await run(Artifact.encodeExpr(Expr.in(Env, ({ row }) => row.mixedTuple))))
      .nodes[0]!

    // arr.at(Rows.patch(rows, set: [['a', "wrong"]]), 0) against Row
    const atPatchWrong: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        rowsEntry,
        { _tag: 'Lit', value: 'wrong' },
        {
          _tag: 'Rows',
          fold: 'patch',
          over: { _tag: 'List', list: 0 },
          set: [['a', 1]],
        },
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [2, 3] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(atPatchWrong, { env: Env, result: Schema.NullOr(Row) })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // arr.at(Rows.patch(checkedRows, set: [['a', 999]]), 0) against CheckedRow (breaks a <= b)
    const atPatchChecked: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        checkedRowsEntry,
        { _tag: 'Lit', value: 999 },
        {
          _tag: 'Rows',
          fold: 'patch',
          over: { _tag: 'List', list: 0 },
          set: [['a', 1]],
        },
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [2, 3] },
      ],
    }
    expect(
      await failOf(
        Artifact.decodeExpr(atPatchChecked, { env: Env, result: Schema.NullOr(CheckedRow) }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Positive (R2.2): arr.at(Rows.patch(rows, [['a', 7]]), 0) is refused for non-nullable Row
    // and succeeds for Schema.NullOr(Row).
    const atPatchGood: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        rowsEntry,
        { _tag: 'Lit', value: 7 },
        {
          _tag: 'Rows',
          fold: 'patch',
          over: { _tag: 'List', list: 0 },
          set: [['a', 1]],
        },
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [2, 3] },
      ],
    }
    expect(await failOf(Artifact.decodeExpr(atPatchGood, { env: Env, result: Row }))).toMatchObject(
      { _tag: 'ArtifactDecodeError', phase: 'type' },
    )
    const decPatch = await run(
      Artifact.decodeExpr(atPatchGood, { env: Env, result: Schema.NullOr(Row) }),
    )
    expect(
      Expr.evaluate(decPatch, {
        row: { xs: [], ys: [], rows: [{ a: 1, b: 2 }], checkedRows: [], mixedTuple: ['s'] },
      }),
    ).toEqual({ a: 7, b: 2 })

    // TupleWithRest([String], [Int]): arr.at(mixedTuple, 0) cannot prove Schema.Int!
    const atMixedTuple: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        tupleEntry,
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [0, 1] },
      ],
    }
    expect(
      await failOf(
        Artifact.decodeExpr(atMixedTuple, { env: Env, result: Schema.NullOr(Schema.Int) }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  })
})

describe('F4: wrapper refinements preserved on Unknown, Union, and a Union with a suspended member', () => {
  const NonZeroUnion = Schema.Union([Schema.Int, Schema.String]).check(
    Schema.makeFilter(v => v !== 0, { title: 'nonZeroUnion' }),
  )
  const NonZeroUnknown = Schema.Unknown.check(
    Schema.makeFilter(v => v !== 0, { title: 'nonZeroUnknown' }),
  )
  const NonNullNullOr = Schema.NullOr(Schema.Int).check(
    Schema.makeFilter(v => v !== null, { title: 'nonNullRefined' }),
  )
  const Env = { row: Schema.Struct({ n: Schema.Int }) }

  it('refuses literals and terms violating refinements attached to Union, Unknown, and NullOr', async () => {
    const litZero: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Lit', value: 0 }],
    }
    const litOne: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Lit', value: 1 }],
    }
    const litNull: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Lit', value: null }],
    }

    expect(
      await failOf(Artifact.decodeExpr(litZero, { env: Env, result: NonZeroUnion })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
    await run(Artifact.decodeExpr(litOne, { env: Env, result: NonZeroUnion }))

    expect(
      await failOf(Artifact.decodeExpr(litZero, { env: Env, result: NonZeroUnknown })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
    await run(Artifact.decodeExpr(litOne, { env: Env, result: NonZeroUnknown }))

    expect(
      await failOf(Artifact.decodeExpr(litNull, { env: Env, result: NonNullNullOr })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Path and arithmetic terms cannot bypass Union-level refinements via astFits / byKind.
    const pathWire = await run(Artifact.encodeExpr(Expr.in(Env, ({ row }) => row.n)))
    expect(
      await failOf(Artifact.decodeExpr(pathWire, { env: Env, result: NonZeroUnion })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    const addWire = await run(Artifact.encodeExpr(Expr.in(Env, ({ row }) => Num.add(row.n, 1))))
    expect(
      await failOf(Artifact.decodeExpr(addWire, { env: Env, result: NonZeroUnion })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  })

  it('keeps the checks of a Union whose member is a Schema.suspend', async () => {
    const SuspendedInt = Schema.suspend(() => Schema.Int)
    const CheckedSuspendedUnion = Schema.Union([SuspendedInt, Schema.String]).check(
      Schema.makeFilter(v => v !== 0, { title: 'checkedSuspendedUnion' }),
    )
    const PlainSuspendedUnion = Schema.Union([Schema.Int, Schema.String])
    const UncheckedEnv = { row: Schema.Struct({ u: PlainSuspendedUnion }) }
    const CheckedEnv = { row: Schema.Struct({ u: CheckedSuspendedUnion }) }

    // Reading row.u from an unchecked union and decoding against CheckedEnv must refuse the
    // read interface (CheckedSuspendedUnion's checks are part of it).
    const wire = await run(Artifact.encodeExpr(Expr.in(UncheckedEnv, ({ row }) => row.u)))
    const err = await failOf(Artifact.decodeExpr(wire, { env: CheckedEnv, result: Schema.Unknown }))
    expect(err).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.u' })
  })
})

describe('F5: receiver-authority hold hydration, fail-closed canonicalization, and PlainPortableRecord precision', () => {
  const Env = { row: Schema.Struct({ n: Schema.Int }) }

  it('refuses unanchored hold descriptors in subexpressions and under Schema.Unknown results', async () => {
    const forgedSubSet: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: [['xs', false, false, { _tag: 'Set', element: null }]] },
        { _tag: 'Lit', value: [1, 2] },
        { _tag: 'Call', op: { _tag: 'Core', id: 'rec.make' }, args: [0, 1] },
        { _tag: 'Lit', value: { xs: [1, 2] } },
        { _tag: 'Call', op: { _tag: 'Core', id: 'eq.is' }, args: [2, 3] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(forgedSubSet, { env: Env, result: Schema.Boolean })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })

    const forgedUnknownOpt: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: [['x', false, false, { _tag: 'Option', inner: null }]] },
        { _tag: 'Lit', value: 42 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'rec.make' }, args: [0, 1] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(forgedUnknownOpt, { env: Env, result: Schema.Unknown })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })
  })

  it('PlainPortableRecord predicate rejects invalid nested values and cyclic plain objects directly', () => {
    const isPortable = Schema.is(Artifact.PortableLiteral)
    expect(isPortable({ a: 1, b: ['ok', null, true] })).toBe(true)
    expect(isPortable({ a: new Date(0) })).toBe(false)
    expect(isPortable({ a: -0 })).toBe(false)
    expect(isPortable({ a: Number.NaN })).toBe(false)
    expect(isPortable({ a: [new Set([1])] })).toBe(false)
    const cyclic: Record<string, unknown> = {}
    cyclic['self'] = cyclic
    expect(isPortable(cyclic)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Confirming review Round 2 fixes (R2.1–R2.4)
// ---------------------------------------------------------------------------
describe('R2.1–R2.4: mixed nullability, operation-produced absence, suspended wrapper checks, getter-free PortableLiteral', () => {
  const NullableEnv = {
    row: Schema.Struct({
      n: Schema.NullOr(Schema.Int),
      opt: Schema.Option(Schema.Int),
      maybeFlag: Schema.NullOr(Schema.Boolean),
      xs: Schema.Array(Schema.Int),
    }),
  }

  it('R2.1: refuses mixed nullable paths and null-propagating ops for non-nullable results', async () => {
    const pathNullOr = await run(Artifact.encodeExpr(Expr.in(NullableEnv, ({ row }) => row.n)))
    expect(
      await failOf(Artifact.decodeExpr(pathNullOr, { env: NullableEnv, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
    await run(
      Artifact.decodeExpr(pathNullOr, { env: NullableEnv, result: Schema.NullOr(Schema.Int) }),
    )

    const pathOpt = await run(Artifact.encodeExpr(Expr.in(NullableEnv, ({ row }) => row.opt)))
    expect(
      await failOf(Artifact.decodeExpr(pathOpt, { env: NullableEnv, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    const addNullable = await run(
      Artifact.encodeExpr(Expr.in(NullableEnv, ({ row }) => Num.add(row.n, 1))),
    )
    expect(
      await failOf(Artifact.decodeExpr(addNullable, { env: NullableEnv, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    const ifNullableCond = await run(
      Artifact.encodeExpr(
        Expr.in(NullableEnv, ({ row }) => Expr.when(row.maybeFlag, { then: 1, else: 2 })),
      ),
    )
    expect(
      await failOf(Artifact.decodeExpr(ifNullableCond, { env: NullableEnv, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Coalescing a nullable path with a non-null fallback satisfies non-nullable Schema.Int.
    const coalesced = await run(
      Artifact.encodeExpr(
        Expr.in(NullableEnv, ({ row }) =>
          Build.call<unknown, number>(Build.coreOps['null.coalesce'], [row.n, 0]),
        ),
      ),
    )
    const decCoalesced = await run(
      Artifact.decodeExpr(coalesced, { env: NullableEnv, result: Schema.Int }),
    )
    expect(
      Expr.evaluate(decCoalesced, {
        row: { n: null, opt: Option.none(), maybeFlag: null, xs: [] },
      }),
    ).toBe(0)
  })

  it('R2.2: refuses arr.at, Rows.find, Rows.the, and Rows.min for non-nullable results while admitting NullOr and coalesce', async () => {
    const xsEntry = (await run(Artifact.encodeExpr(Expr.in(NullableEnv, ({ row }) => row.xs))))
      .nodes[0]!

    const atExpr: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [0, 1] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(atExpr, { env: NullableEnv, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
    await run(Artifact.decodeExpr(atExpr, { env: NullableEnv, result: Schema.NullOr(Schema.Int) }))

    const findExpr: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: true },
        { _tag: 'Rows', fold: 'find', over: { _tag: 'List', list: 0 }, where: 1, set: [] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(findExpr, { env: NullableEnv, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
    await run(
      Artifact.decodeExpr(findExpr, { env: NullableEnv, result: Schema.NullOr(Schema.Int) }),
    )

    const theExpr: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: true },
        { _tag: 'Rows', fold: 'the', over: { _tag: 'List', list: 0 }, where: 1, set: [] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(theExpr, { env: NullableEnv, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
    await run(Artifact.decodeExpr(theExpr, { env: NullableEnv, result: Schema.NullOr(Schema.Int) }))

    const minExpr: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        {
          _tag: 'Path',
          segments: [],
          bound: 0,
          read: JSON.parse(JSON.stringify(await run(Artifact.schemaInterface(Schema.Int)))),
          forms: ['exact'],
        },
        { _tag: 'Rows', fold: 'min', over: { _tag: 'List', list: 0 }, value: 1, set: [] },
      ],
    }
    expect(
      await failOf(Artifact.decodeExpr(minExpr, { env: NullableEnv, result: Schema.Int })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
    await run(Artifact.decodeExpr(minExpr, { env: NullableEnv, result: Schema.NullOr(Schema.Int) }))

    // Wrapping arr.at in null.coalesce with a non-null fallback satisfies Schema.Int.
    const coalescedAt: Artifact.PortableArtifact = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        xsEntry,
        { _tag: 'Lit', value: 0 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'arr.at' }, args: [0, 1] },
        { _tag: 'Call', op: { _tag: 'Core', id: 'null.coalesce' }, args: [2, 1] },
      ],
    }
    const dec = await run(
      Artifact.decodeExpr(coalescedAt, { env: NullableEnv, result: Schema.Int }),
    )
    expect(
      Expr.evaluate(dec, { row: { n: null, opt: Option.none(), maybeFlag: null, xs: [] } }),
    ).toBe(0)
  })

  it('R2.3: refuses arr.with against a checked Schema.suspend list wrapper carrying non-length refinements', async () => {
    const firstPositive = Schema.Array(Schema.Int).check(
      Schema.makeFilter(xs => xs.length === 0 || xs[0]! > 0, {
        title: 'suspendedFirstPositive',
        representation: { id: 'test/suspendedFirstPositive', payload: {} },
      }),
    ).ast.checks![0]!
    const baseSuspend = Schema.suspend(() => Schema.Array(Schema.Int)).ast
    const checkedSuspendAst = Object.assign(
      Object.create(Object.getPrototypeOf(baseSuspend)),
      baseSuspend,
      { checks: [firstPositive] },
    )
    const SuspendedCheckedList =
      Schema.make<Schema.Schema<ReadonlyArray<number>>>(checkedSuspendAst)
    const Env = { row: Schema.Struct({ xs: Schema.Array(Schema.Int) }) }
    const withExpr = await run(
      Artifact.encodeExpr(Expr.in(Env, ({ row }) => Arr.with(row.xs, 0, Expr.lit(-1)))),
    )
    expect(
      await failOf(Artifact.decodeExpr(withExpr, { env: Env, result: SuspendedCheckedList })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })

    // Checked inner list inside Suspend and checked Union wrapper are also refused.
    const InnerCheckedSuspended = Schema.suspend(() =>
      Schema.Array(Schema.Int).check(
        Schema.makeFilter(xs => xs.length === 0 || xs[0]! > 0, {
          title: 'innerFirstPositive',
          representation: { id: 'test/innerFirstPositive', payload: {} },
        }),
      ),
    )
    expect(
      await failOf(Artifact.decodeExpr(withExpr, { env: Env, result: InnerCheckedSuspended })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  })

  it('R2.4: PortableLiteral rejects accessors and holes at every depth without invoking getters', async () => {
    let reads = 0
    const get = () => (++reads === 1 ? 1 : undefined)
    const record = Object.defineProperty({}, 'x', { get, enumerable: true })
    const array = Object.defineProperty([], '0', { get, enumerable: true })
    const hidden = Object.defineProperty({}, 'x', { get })
    const extra = Object.defineProperty([1], 'x', { get })
    const isPortable = Schema.is(Artifact.PortableLiteral)
    const decode = Schema.decodeUnknownEffect(Artifact.PortableLiteral)
    class CustomList extends Array<number> {}
    const cyclic: unknown[] = []
    cyclic.push(cyclic)
    for (const bad of [array, record, hidden, extra, new Array(2), new CustomList(), cyclic]) {
      for (const input of [bad, [bad], { a: bad }]) {
        expect(isPortable(input)).toBe(false)
        expect(Result.isFailure(await run(Effect.result(decode(input))))).toBe(true)
        expect(reads).toBe(0)
      }
    }
  })

  it('R2.4: reads each shared record once and copies __proto__ as data in both directions', () => {
    let reads = 0
    const shared = new Proxy(
      { ['__proto__']: [1] },
      {
        getOwnPropertyDescriptor(target, key) {
          reads++
          return Object.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    const valid = [shared, [shared]]
    for (const parse of [
      Schema.decodeUnknownSync(Artifact.PortableLiteral),
      Schema.encodeSync(Artifact.PortableLiteral),
    ]) {
      reads = 0
      const copy = parse(valid)
      expect(reads).toBe(1)
      if (!Array.isArray(copy)) throw new Error('expected a list')
      expect(copy).not.toBe(valid)
      expect(copy[0]).not.toBe(shared)
      expect(copy[1][0]).toBe(copy[0])
      expect(Object.getPrototypeOf(copy[0])).toBe(Object.prototype)
      expect(Object.getOwnPropertyDescriptor(copy[0], '__proto__')?.value).toEqual([1])
      expect(copy[0]['__proto__']).not.toBe(shared['__proto__'])
    }
  })
})
