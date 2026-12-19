import { Context, Effect, Layer, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Ord, Path } from '@doeixd/metakit'
import * as Transition from '@doeixd/metakit/transition'
import {
  BATCH_PROTOCOL_VERSION,
  HostTransportError,
  inProcessHost,
  type BatchResponse,
  type CallEntry,
  type Host,
  type InProcessProgram,
} from '../src/hostBatch.js'
import { hosted, hostedLaw, hostedLawWith, matchReport, ReferenceHost } from '../src/hostLaw.js'
import {
  defineExtensionTarget,
  extensionRow,
  Row,
  supportMatrix,
  Table,
  tableIdentity,
} from '../src/targetTable.js'

type DemoOp = 'bool.and' | 'num.add' | 'arr.append' | 'str.len'
const DEMO_OPS: ReadonlyArray<DemoOp> = ['bool.and', 'num.add', 'arr.append', 'str.len']

type DemoRowMap = {
  readonly 'bool.and': (a: boolean, b: boolean) => boolean
  readonly 'num.add': (a: number, b: number) => number
  readonly 'arr.append': (xs: ReadonlyArray<number>, x: number) => ReadonlyArray<number>
  readonly 'str.len': (s: string) => number
}

describe('targetTable', () => {
  it('assembles dependent rows across groups, seals, and reads via get()', () => {
    const table = Table.for<DemoOp, DemoRowMap>(DEMO_OPS)
      .add({
        'bool.and': Row.lower((a, b) => a && b, 'demo.bool.and@1'),
        'num.add': Row.lower((a, b) => a + b, 'demo.num.add@1'),
      })
      .add({
        'arr.append': Row.refuse('list mutation is not supported', 'lower in JS'),
        'str.len': Row.lower(s => s.length, 'demo.str.len@1'),
      })
      .seal()

    expect(table._tag).toBe('SealedTable')
    expect(table.keys).toEqual(['arr.append', 'bool.and', 'num.add', 'str.len'])

    const addRow = table.get('num.add')
    expect(Row.isLower(addRow)).toBe(true)
    if (Row.isLower(addRow)) {
      expect(addRow.lower(2, 3)).toBe(5)
      expect(Option.getOrUndefined(addRow.identity)).toBe('demo.num.add@1')
    }

    const appendRow = table.get('arr.append')
    expect(Row.isRefused(appendRow)).toBe(true)
    if (Row.isRefused(appendRow)) {
      expect(appendRow.reason).toBe('list mutation is not supported')
      expect(Option.getOrUndefined(appendRow.fix)).toBe('lower in JS')
    }
  })

  it('supports Table.uniform for targets with one shared lowerer signature', () => {
    type UniformOp = 'a' | 'b'
    const table = Table.uniform<UniformOp, (x: number) => string>(['a', 'b'])
      .add({ a: Row.lower(x => `a:${x}`, 'u.a@1') })
      .add({ b: Row.refuse('unsupported b') })
      .seal()

    expect(table.keys).toEqual(['a', 'b'])
    const rowA = table.get('a')
    const out = Row.match(rowA, {
      Lower: ({ lower }) => lower(7),
      Refuse: ({ reason }) => reason,
    })
    expect(out).toBe('a:7')
  })

  it('derives supportMatrix statically without executing any lowering function', () => {
    let executed = false
    const table = Table.for<DemoOp, DemoRowMap>(DEMO_OPS)
      .add({
        'bool.and': Row.lower(() => {
          executed = true
          return true
        }, 'demo.bool.and@1'),
        'num.add': Row.lower(() => {
          executed = true
          return 0
        }, 'demo.num.add@1'),
      })
      .add({
        'arr.append': Row.refuse('no array append in SQL', 'compute client-side'),
        'str.len': Row.refuse('no string length'),
      })
      .seal()

    const matrix = supportMatrix(table)
    expect(executed).toBe(false)
    expect(matrix.supported).toEqual(['bool.and', 'num.add'])
    expect(matrix.refused).toEqual([
      {
        key: 'arr.append',
        reason: 'no array append in SQL',
        fix: Option.some('compute client-side'),
      },
      {
        key: 'str.len',
        reason: 'no string length',
        fix: Option.none(),
      },
    ])
    expect(matrix.byKey['bool.and']).toBe('supported')
    expect(matrix.byKey['num.add']).toBe('supported')
    expect(matrix.byKey['arr.append']).toBe('refused')
    expect(matrix.byKey['str.len']).toBe('refused')
  })

  it('computes deterministic, order-independent, identity-sensitive tableIdentity', () => {
    const t1 = Table.for<DemoOp, DemoRowMap>(DEMO_OPS)
      .add({
        'bool.and': Row.lower((a, b) => a && b, 'demo.bool.and@1'),
        'num.add': Row.lower((a, b) => a + b, 'demo.num.add@1'),
      })
      .add({
        'arr.append': Row.refuse('no append'),
        'str.len': Row.lower(s => s.length, 'demo.str.len@1'),
      })
      .seal()

    // Same identities and refusal reasons, added in reverse order with different closures.
    const t2 = Table.for<DemoOp, DemoRowMap>(DEMO_OPS)
      .add({
        'str.len': Row.lower(s => s.length + 0, 'demo.str.len@1'),
        'arr.append': Row.refuse('no append'),
      })
      .add({
        'num.add': Row.lower((a, b) => b + a, 'demo.num.add@1'),
        'bool.and': Row.lower((a, b) => b && a, 'demo.bool.and@1'),
      })
      .seal()

    // Bump one row's identity version.
    const t3 = Table.for<DemoOp, DemoRowMap>(DEMO_OPS)
      .add({
        'bool.and': Row.lower((a, b) => a && b, 'demo.bool.and@1'),
        'num.add': Row.lower((a, b) => a + b, 'demo.num.add@2'),
      })
      .add({
        'arr.append': Row.refuse('no append'),
        'str.len': Row.lower(s => s.length, 'demo.str.len@1'),
      })
      .seal()

    // Change a refused row's reason.
    const t4 = Table.for<DemoOp, DemoRowMap>(DEMO_OPS)
      .add({
        'bool.and': Row.lower((a, b) => a && b, 'demo.bool.and@1'),
        'num.add': Row.lower((a, b) => a + b, 'demo.num.add@1'),
      })
      .add({
        'arr.append': Row.refuse('different refusal reason'),
        'str.len': Row.lower(s => s.length, 'demo.str.len@1'),
      })
      .seal()

    // Omit identity on one Lower row.
    const t5 = Table.for<DemoOp, DemoRowMap>(DEMO_OPS)
      .add({
        'bool.and': Row.lower((a, b) => a && b, 'demo.bool.and@1'),
        'num.add': Row.lower((a, b) => a + b),
      })
      .add({
        'arr.append': Row.refuse('no append'),
        'str.len': Row.lower(s => s.length, 'demo.str.len@1'),
      })
      .seal()

    const id1 = tableIdentity(t1)
    const id2 = tableIdentity(t2)
    const id3 = tableIdentity(t3)
    const id4 = tableIdentity(t4)
    const id5 = tableIdentity(t5)

    expect(id1.digest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(id1.digest).toBe(id2.digest)
    expect(id1.entries).toEqual(id2.entries)
    expect(id1.complete).toBe(true)
    expect(id1.unidentified).toEqual([])

    expect(id3.digest).not.toBe(id1.digest)
    expect(id4.digest).not.toBe(id1.digest)
    expect(id5.digest).not.toBe(id1.digest)
    expect(id5.complete).toBe(false)
    expect(id5.unidentified).toEqual(['num.add'])
  })

  it('rejects invalid row metadata and runtime key violations', () => {
    expect(() => Row.lower((x: number) => x, '   ')).toThrow(/identity must be a non-empty/)
    expect(() => Row.refuse('')).toThrow(/reason must be a non-empty/)
    expect(() => Row.refuse('bad', '  ')).toThrow(/fix must be a non-empty/)

    const allowed: ReadonlyArray<'a' | 'b'> = ['a', 'b']
    const started = Table.uniform<'a' | 'b', () => number>(allowed).add({
      a: Row.lower(() => 1),
    })
    const withDuplicate = () =>
      Table.uniform<string, () => number>(['a', 'b'])
        .add({ a: Row.lower(() => 1) })
        // @ts-expect-error intentional duplicate key to exercise the runtime guard
        .add({ a: Row.lower(() => 2) })
    expect(withDuplicate).toThrow(/duplicate key "a"/)

    const withUnknown = () =>
      Table.uniform<string, () => number>(['a']).add({ c: Row.lower(() => 1) })
    expect(withUnknown).toThrow(/unknown key "c"/)

    const withMissing = () =>
      Table.uniform<string, () => number>(['a', 'b'])
        .add({ a: Row.lower(() => 1) })
        // @ts-expect-error intentional incomplete table to exercise the runtime guard
        .seal()
    expect(withMissing).toThrow(/missing keys: b/)

    const sealed = started.add({ b: Row.lower(() => 2) }).seal()
    expect(sealed.keys).toEqual(['a', 'b'])
  })

  it('separates public extensionRow specs and preserves static dialect keys', () => {
    type SqlDialectSpec = {
      readonly sqlite?: (arg: string) => string
      readonly postgres?: (arg: string) => string
    }
    const sqlTarget = defineExtensionTarget<'sql', SqlDialectSpec, 'sqlite' | 'postgres'>({
      id: 'sql',
      dialects: ['sqlite', 'postgres'],
    })

    const op = { id: 'acme/slugify', version: 1 } as const
    const row = extensionRow(sqlTarget, {
      op,
      spec: {
        postgres: arg => `lower(${arg})`,
      },
      identity: 'acme.sql.slugify@1',
    })

    expect(row._tag).toBe('ExtensionRow')
    expect(row.targetId).toBe('sql')
    expect(row.op).toBe(op)
    expect(row.supportedDialects).toEqual(['postgres'])
    expect(Option.getOrUndefined(row.identity)).toBe('acme.sql.slugify@1')
    expect(row.spec.postgres('col')).toBe('lower(col)')

    expect(() => defineExtensionTarget({ id: '  ' })).toThrow(/id must be a non-empty/)
    expect(() => extensionRow(sqlTarget, { op, spec: {}, identity: ' ' })).toThrow(
      /identity must be a non-empty/,
    )
  })
})

describe('hostLaw', () => {
  const EnvSchema = Schema.Struct({ a: Schema.Number, b: Schema.Number })
  const $ = Path.from(EnvSchema)
  const sumExpr = Num.add($.a, $.b)
  const exprProgram: InProcessProgram = { _tag: 'Expr', expr: sumExpr }

  const StateSchema = Schema.Struct({ count: Schema.Number })
  const InputSchema = Schema.Struct({ delta: Schema.Number })
  const incTransition = Transition.make({
    state: StateSchema,
    input: InputSchema,
    when: ({ input }) => Ord.gt(input.delta, 0),
    apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
  })
  const transitionProgram: InProcessProgram = {
    _tag: 'Transition',
    transition: incTransition,
  }

  it('agrees across Expr and Transition calls against inProcessHost', async () => {
    const exprCalls: ReadonlyArray<CallEntry> = [
      { id: 'c1', call: { _tag: 'Expr', env: { a: 2, b: 3 } } },
      { id: 'c2', call: { _tag: 'Expr', env: { a: -5, b: 10 } } },
    ]
    const exprReport = await Effect.runPromise(
      hostedLaw({
        host: inProcessHost({ id: 'target/in-process-js' }),
        program: exprProgram,
        referenceProgram: exprProgram,
        identity: 'expr-sum@1',
        calls: exprCalls,
      }),
    )

    expect(exprReport._tag).toBe('Loaded')
    if (exprReport._tag === 'Loaded') {
      expect(exprReport.ok).toBe(true)
      expect(exprReport.checked).toBe(2)
      expect(exprReport.agreed).toEqual(['c1', 'c2'])
      expect(exprReport.diverged).toEqual([])
      expect(exprReport.protocolIssues).toEqual([])
    }

    const stepCalls: ReadonlyArray<CallEntry> = [
      { id: 'ok-step', call: { _tag: 'Step', state: { count: 1 }, input: { delta: 4 } } },
      { id: 'guard-refused', call: { _tag: 'Step', state: { count: 1 }, input: { delta: 0 } } },
    ]
    const stepReport = await Effect.runPromise(
      hosted({
        host: inProcessHost({ id: 'target/in-process-transition' }),
        program: transitionProgram,
        referenceProgram: transitionProgram,
        identity: 'transition-inc@1',
        calls: stepCalls,
      }),
    )

    const summary = matchReport(stepReport, {
      Loaded: r => ({ tag: r._tag, ok: r.ok, agreed: r.agreed }),
      Unloadable: r => ({ tag: r._tag, ok: r.ok, agreed: [] }),
    })
    expect(summary).toEqual({
      tag: 'Loaded',
      ok: true,
      agreed: ['ok-step', 'guard-refused'],
    })
  })

  it('detects divergence with exact call id, expected, and actual answers', async () => {
    const buggyHost: Host<string> = {
      id: 'target/buggy',
      runBatch: req =>
        Effect.succeed<BatchResponse>({
          _tag: 'Loaded',
          version: BATCH_PROTOCOL_VERSION,
          answers: req.calls.map(entry => ({
            id: entry.id,
            answer: entry.id === 'c2' ? { _tag: 'Value', value: 999 } : { _tag: 'Value', value: 5 },
          })),
        }),
    }

    const report = await Effect.runPromise(
      hostedLaw({
        host: buggyHost,
        program: 'sum-program-source',
        referenceProgram: exprProgram,
        identity: 'expr-sum@1',
        calls: [
          { id: 'c1', call: { _tag: 'Expr', env: { a: 2, b: 3 } } },
          { id: 'c2', call: { _tag: 'Expr', env: { a: 10, b: 20 } } },
        ],
      }),
    )

    expect(report._tag).toBe('Loaded')
    if (report._tag === 'Loaded') {
      expect(report.ok).toBe(false)
      expect(report.checked).toBe(2)
      expect(report.agreed).toEqual(['c1'])
      expect(report.diverged).toHaveLength(1)
      expect(report.diverged[0]).toEqual({
        id: 'c2',
        expected: { _tag: 'Value', value: 30 },
        actual: { _tag: 'Value', value: 999 },
      })
    }
  })

  it('reports missing, duplicate, and unknown call IDs as protocol issues', async () => {
    const badIdsHost: Host<string> = {
      id: 'target/bad-ids',
      runBatch: () =>
        Effect.succeed<BatchResponse>({
          _tag: 'Loaded',
          version: BATCH_PROTOCOL_VERSION,
          answers: [
            { id: 'c1', answer: { _tag: 'Value', value: 5 } },
            { id: 'c1', answer: { _tag: 'Value', value: 5 } },
            { id: 'extra', answer: { _tag: 'Value', value: 0 } },
          ],
        }),
    }

    const report = await Effect.runPromise(
      hostedLaw({
        host: badIdsHost,
        program: 'src',
        referenceProgram: exprProgram,
        identity: 'expr-sum@1',
        calls: [
          { id: 'c1', call: { _tag: 'Expr', env: { a: 2, b: 3 } } },
          { id: 'c2', call: { _tag: 'Expr', env: { a: 1, b: 1 } } },
        ],
      }),
    )

    expect(report._tag).toBe('Loaded')
    if (report._tag === 'Loaded') {
      expect(report.ok).toBe(false)
      expect(report.agreed).toEqual(['c1'])
      expect(report.protocolIssues).toEqual([
        { _tag: 'DuplicateId', id: 'c1' },
        { _tag: 'UnknownId', id: 'extra' },
        { _tag: 'MissingId', id: 'c2' },
      ])
    }
  })

  it('handles Unloadable responses cleanly and enforces allowUnloadable and maxDeclined', async () => {
    const unloadableHost: Host<string> = {
      id: 'target/unloadable',
      runBatch: () =>
        Effect.succeed<BatchResponse>({
          _tag: 'Unloadable',
          version: BATCH_PROTOCOL_VERSION,
          reasons: [{ code: 'unsupported-program', detail: 'float arithmetic unsupported' }],
        }),
    }

    const calls: ReadonlyArray<CallEntry> = [
      { id: 'c1', call: { _tag: 'Expr', env: { a: 1, b: 2 } } },
      { id: 'c2', call: { _tag: 'Expr', env: { a: 3, b: 4 } } },
    ]

    const unexpected = await Effect.runPromise(
      hostedLaw({
        host: unloadableHost,
        program: 'src',
        referenceProgram: exprProgram,
        identity: 'expr-sum@1',
        calls,
      }),
    )
    expect(unexpected._tag).toBe('Unloadable')
    if (unexpected._tag === 'Unloadable') {
      expect(unexpected.ok).toBe(false)
      expect(unexpected.checked).toBe(0)
      expect(unexpected.expectedDeclined).toBe(0)
      expect(unexpected.reasons).toEqual([
        { code: 'unsupported-program', detail: 'float arithmetic unsupported' },
      ])
    }

    const expected = await Effect.runPromise(
      hostedLaw({
        host: unloadableHost,
        program: 'src',
        referenceProgram: exprProgram,
        identity: 'expr-sum@1',
        calls,
        allowUnloadable: true,
        maxDeclined: 2,
      }),
    )
    expect(expected._tag).toBe('Unloadable')
    if (expected._tag === 'Unloadable') {
      expect(expected.ok).toBe(true)
      expect(expected.checked).toBe(0)
      expect(expected.expectedDeclined).toBe(2)
    }

    const overCeiling = await Effect.runPromise(
      hostedLaw({
        host: unloadableHost,
        program: 'src',
        referenceProgram: exprProgram,
        identity: 'expr-sum@1',
        calls,
        allowUnloadable: true,
        maxDeclined: 1,
      }),
    )
    expect(overCeiling._tag).toBe('Unloadable')
    if (overCeiling._tag === 'Unloadable') {
      expect(overCeiling.ok).toBe(false)
      expect(overCeiling.expectedDeclined).toBe(2)
    }
  })

  it('keeps HostTransportError in the Effect error channel', async () => {
    const crashingHost: Host<string> = {
      id: 'target/crashed-pipe',
      runBatch: () => Effect.fail(new HostTransportError({ detail: 'worker process exited 137' })),
    }

    const error = await Effect.runPromise(
      Effect.flip(
        hostedLaw({
          host: crashingHost,
          program: 'src',
          referenceProgram: exprProgram,
          identity: 'expr-sum@1',
          calls: [{ id: 'c1', call: { _tag: 'Expr', env: { a: 1, b: 2 } } }],
        }),
      ),
    )

    expect(error._tag).toBe('HostTransportError')
    expect(error.detail).toContain('worker process exited 137')
  })

  it('composes with Effect Context.Service via hostedLawWith and ReferenceHost layers', async () => {
    class CustomHost extends Context.Service<CustomHost, Host<InProcessProgram>>()(
      'test/CustomHost',
    ) {}

    const program = hostedLawWith({
      host: Effect.service(CustomHost),
      program: exprProgram,
      referenceProgram: exprProgram,
      identity: 'expr-sum@1',
      calls: [{ id: 'c1', call: { _tag: 'Expr', env: { a: 4, b: 6 } } }],
    }).pipe(
      Effect.provide(
        Layer.merge(
          Layer.succeed(CustomHost, inProcessHost({ id: 'target/provided' })),
          Layer.succeed(ReferenceHost, inProcessHost({ id: 'ref/provided' })),
        ),
      ),
    )

    const report = await Effect.runPromise(program)
    expect(report._tag).toBe('Loaded')
    if (report._tag === 'Loaded') {
      expect(report.ok).toBe(true)
      expect(report.hostId).toBe('target/provided')
      expect(report.agreed).toEqual(['c1'])
    }
  })

  it('fails with HostTransportError if the reference host itself returns Unloadable', async () => {
    const error = await Effect.runPromise(
      Effect.flip(
        hostedLaw({
          host: inProcessHost(),
          program: exprProgram,
          referenceProgram: exprProgram,
          identity: 'wrong-id',
          referenceHost: inProcessHost({ expectedIdentity: 'expected-id' }),
          calls: [{ id: 'c1', call: { _tag: 'Expr', env: { a: 1, b: 2 } } }],
        }),
      ),
    )

    expect(error._tag).toBe('HostTransportError')
    expect(error.detail).toContain('identity-mismatch')
  })
})
