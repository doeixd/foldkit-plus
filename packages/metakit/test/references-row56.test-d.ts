import { Option, Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Ord, Path } from '@doeixd/metakit'
import { evidenceKey, type ArtifactFingerprint } from '@doeixd/metakit/artifact'
import * as Drizzle from '@doeixd/metakit/drizzle'
import { prepare } from '@doeixd/metakit/interpreter'
import * as Operation from '@doeixd/metakit/operation'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { SQL } from 'drizzle-orm'

const Row = Schema.Struct({ id: Schema.String, amount: Schema.Int })
const $ = Path.forSchema(Schema.Struct({ row: Row }))
const where = Ord.gt($.row.amount, 0)
const double = Operation.define({
  id: 'double',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
})
const Lines = Relation.make('Line.owner', Row)
const lines = sqliteTable('lines', { id: text('id').primaryKey(), owner: integer('owner') })
const fingerprint = 'sha256:0' as ArtifactFingerprint

describe('a table keyed by a defined thing is a list of [thing, value] pairs', () => {
  it('names a foreign operation by the operation, and infers its SQL from the table', () => {
    Sql.toWhere(where, {
      foreign: [
        [
          double,
          {
            sql: (args, dialect) => {
              expectTypeOf(args).toEqualTypeOf<ReadonlyArray<Sql.Sql>>()
              expectTypeOf(dialect).toEqualTypeOf<Sql.SqlDialect>()
              return args[0]!
            },
          },
        ],
      ],
    })
    Drizzle.toWhere(where, lines, {
      foreign: [
        [
          double,
          {
            sql: args => {
              expectTypeOf(args).toEqualTypeOf<ReadonlyArray<SQL>>()
              return args[0]!
            },
          },
        ],
      ],
    })
    // @ts-expect-error an `id@version` string is not an operation
    Sql.toWhere(where, { foreign: [['double@1', { sql: args => args[0]! }]] })
    // @ts-expect-error a record keyed by `id@version` is no longer a table
    Sql.toWhere(where, { foreign: { 'double@1': { sql: args => args[0]! } } })
    // @ts-expect-error the descriptor alone is not the operation a person lists
    Drizzle.toWhere(where, lines, { foreign: [[double.descriptor, { sql: args => args[0]! }]] })
  })

  it('names a relation by the Relation', () => {
    Sql.toWhere(where, { relations: [[Lines, { table: 'lines', foreignKey: 'owner' }]] })
    Drizzle.toWhere(where, lines, {
      relations: [[Lines, { table: lines, foreignKey: lines.owner }]],
    })
    // @ts-expect-error a relation's name is not the relation
    Sql.toWhere(where, { relations: [['Line.owner', { table: 'lines', foreignKey: 'owner' }]] })
    Sql.toWhere(where, {
      // @ts-expect-error an object with a name is not a relation
      relations: [[{ name: 'Line.owner' }, { table: 'lines', foreignKey: 'owner' }]],
    })
    Drizzle.toWhere(where, lines, {
      // @ts-expect-error a record keyed by name is no longer a table
      relations: { 'Line.owner': { table: lines, foreignKey: lines.owner } },
    })
  })

  it('names the identity of a foreign implementation by the operation', () => {
    evidenceKey({
      fingerprint,
      reader: { id: 'r', version: '1' },
      foreignIdentities: [[double, Option.some('v1')]],
    })
    evidenceKey({
      fingerprint,
      reader: { id: 'r', version: '1' },
      // @ts-expect-error an `id@version` string is not an operation
      foreignIdentities: [['double@1', Option.some('v1')]],
    })
    evidenceKey({
      fingerprint,
      reader: { id: 'r', version: '1' },
      // @ts-expect-error an identity is an Option, not a bare string
      foreignIdentities: [[double, 'v1']],
    })
    prepare(where, { foreignIdentities: [[double, Option.none()]] })
    // @ts-expect-error a record keyed by `id@version` is no longer a table
    prepare(where, { foreignIdentities: { 'double@1': Option.none() } })
  })
})
