/**
 * What every core operation keeps, by id: each operator's `properties`,
 * gathered from `coreOps` for a reader that wants every row (a report, a
 * test, the tooling). In a module of its own, so a page that names an
 * operator holds that operator's properties and not this table.
 */
import { Record } from 'effect'
import type * as Node from './node.js'
import { coreOps } from './ops/table.js'
import type { OpProperties } from './properties.js'

export const opProperties: { readonly [Id in Node.CoreOpId]: OpProperties } = Record.map(
  coreOps,
  op => op.properties,
)
