import { Schema } from 'effect'
import { Ord, Path } from '@doeixd/metakit'
import { coreOps } from '@doeixd/metakit/build'
import { checkOpSoundness } from '@doeixd/metakit/conformance'
import type { DrizzleRelation } from '@doeixd/metakit/drizzle'
import { withAllowlist } from '@doeixd/metakit/interpreter'
import * as Kit from '@doeixd/metakit/kit'
import { Definition } from '@doeixd/metakit/tooling'
import * as Operation from '@doeixd/metakit/operation'
import { toWhere } from '@doeixd/metakit/sql'
import { queryReadiness } from '@doeixd/metakit/graph/readiness'
import type { AnyColumn } from 'drizzle-orm'

const Row = Schema.Struct({ amount: Schema.Int })
const $ = Path.forSchema(Schema.Struct({ row: Row }))
const double = Operation.define({
  id: 'double',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
})

// A row prefix is the path of the row, so the Schema decides what it can be.
toWhere(Ord.gt($.row.amount, 0), { rowPrefix: $.row })
toWhere(Ord.gt($.row.amount, 0), { rowPrefix: Path.root() })
// @ts-expect-error a string list names no path of the environment
toWhere(Ord.gt($.row.amount, 0), { rowPrefix: ['row'] })
// @ts-expect-error a misspelt field is not a path
toWhere(Ord.gt($.row.amount, 0), { rowPrefix: $.rwo })
queryReadiness(Ord.gt($.row.amount, 0), {}, { rowPrefix: $.row })
// @ts-expect-error a string list names no path of the environment
queryReadiness(Ord.gt($.row.amount, 0), {}, { rowPrefix: ['row'] })

// An allowlist is the operations it lets through, not their names.
withAllowlist([double.descriptor])
// @ts-expect-error an `id@version` string is not an operation
withAllowlist(['double@1'])
// @ts-expect-error a set of names is not a list of operations
withAllowlist(new Set(['double@1']))

// An operator soundness check takes the operator, not its id.
checkOpSoundness(coreOps['num.add'])
// @ts-expect-error an operator id is not an operator
checkOpSoundness('num.add')

// A relation's keys are columns, which a misspelling cannot name.
declare const column: AnyColumn
declare const table: DrizzleRelation['table']
const relation: DrizzleRelation = { table, foreignKey: column, key: [column] }
// @ts-expect-error a column key is not a column
const byName: DrizzleRelation = { table, foreignKey: 'owner' }
void relation
void byName

// A definition is named once by `Kit.refs(...)`, never by a raw string id.
const Defs = Kit.refs('Account', {
  balance: $.row.amount,
  allowed: Ord.gt($.row.amount, 0),
})
Definition.expr(Defs.balance)
Definition.expr(Defs.allowed)
// @ts-expect-error a raw string id is not a Kit.Ref
Definition.expr('allowed', Ord.gt($.row.amount, 0))
