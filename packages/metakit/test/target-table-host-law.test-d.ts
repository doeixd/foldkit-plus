import { Effect } from 'effect'
import { expectTypeOf, test } from 'vitest'
import type { Host, HostTransportError, InProcessProgram } from '../src/hostBatch.js'
import { hostedLaw, type HostedLawReport } from '../src/hostLaw.js'
import {
  defineExtensionTarget,
  extensionRow,
  Row,
  supportMatrix,
  Table,
  tableIdentity,
  type SealedTable,
  type SupportMatrix,
  type TableIdentity,
} from '../src/targetTable.js'

type Op = 'bool.and' | 'num.add' | 'str.len'
const OPS: ReadonlyArray<Op> = ['bool.and', 'num.add', 'str.len']

type OpRowMap = {
  readonly 'bool.and': (a: boolean, b: boolean) => boolean
  readonly 'num.add': (a: number, b: number) => number
  readonly 'str.len': (s: string) => number
}

test('Table.for infers dependent row signatures and seals with exact types', () => {
  const sealed = Table.for<Op, OpRowMap>(OPS)
    .add({
      'bool.and': Row.lower((a, b) => a && b, 't.and@1'),
      'num.add': Row.lower((a, b) => a + b, 't.add@1'),
    })
    .add({
      'str.len': Row.refuse('not supported'),
    })
    .seal()

  expectTypeOf(sealed).toEqualTypeOf<SealedTable<Op, OpRowMap>>()
  expectTypeOf(sealed.get('num.add')).toEqualTypeOf<Row.Row<(a: number, b: number) => number>>()
  expectTypeOf(sealed.get('str.len')).toEqualTypeOf<Row.Row<(s: string) => number>>()
  expectTypeOf(supportMatrix(sealed)).toEqualTypeOf<SupportMatrix<Op>>()
  expectTypeOf(tableIdentity(sealed)).toEqualTypeOf<TableIdentity<Op>>()
})

test('duplicate key in .add() fails on the colliding key line', () => {
  const partial = Table.for<Op, OpRowMap>(OPS).add({
    'bool.and': Row.lower((a, b) => a && b),
  })

  partial.add({
    // @ts-expect-error duplicate key 'bool.and' was already added
    'bool.and': Row.lower((a, b) => a || b),
    'num.add': Row.lower((a, b) => a + b),
  })
})

test('missing key in .seal() fails with the exact missing key', () => {
  const incomplete = Table.for<Op, OpRowMap>(OPS).add({
    'bool.and': Row.lower((a, b) => a && b),
    'num.add': Row.lower((a, b) => a + b),
  })

  // @ts-expect-error missing key 'str.len' prevents sealing
  incomplete.seal()
})

test('unknown key in .add() fails on the offending key', () => {
  Table.for<Op, OpRowMap>(OPS).add({
    'bool.and': Row.lower((a, b) => a && b),
    // @ts-expect-error 'unknown.op' is outside Op
    'unknown.op': Row.refuse('nope'),
  })
})

test('extensionRow preserves exact static dialect keys on spec', () => {
  type SqlSpec = {
    readonly sqlite?: (x: string) => string
    readonly postgres?: (x: string) => string
  }
  const sql = defineExtensionTarget<'sql', SqlSpec, 'sqlite' | 'postgres'>({
    id: 'sql',
    dialects: ['sqlite', 'postgres'],
  })

  const row = extensionRow(sql, {
    op: { id: 'acme/trim', version: 1 } as const,
    spec: {
      postgres: x => `btrim(${x})`,
    },
    identity: 'acme.sql.trim@1',
  })

  expectTypeOf(row.targetId).toEqualTypeOf<'sql'>()
  expectTypeOf(row.spec.postgres).toEqualTypeOf<(x: string) => string>()
  expectTypeOf(row.supportedDialects).toEqualTypeOf<ReadonlyArray<'sqlite' | 'postgres'>>()
})

test('hostedLaw keeps HostTransportError in the Effect error channel', () => {
  const check = (host: Host<string>, referenceProgram: InProcessProgram) => {
    const effect = hostedLaw({
      host,
      program: 'compiled-js',
      referenceProgram,
      identity: 'id@1',
      calls: [],
    })

    expectTypeOf(effect).toEqualTypeOf<Effect.Effect<HostedLawReport, HostTransportError>>()
  }
  expectTypeOf(check).toBeFunction()
})
