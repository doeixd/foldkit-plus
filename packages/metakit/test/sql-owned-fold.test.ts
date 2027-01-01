/**
 * A fold built with a reading of its own (`ownFold`, as `Machine.each`
 * builds its guard and patch) keeps a kernel fold's name, but not its
 * reading: `Machine.each`'s guard refuses a repeated key where the kernel's
 * `any` does not. SQL names a fold by its id, so it refuses such a fold,
 * naming its owner, rather than lower it as the kernel's.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { anyFold, Node, Path } from '@doeixd/metakit'
import { wrap } from '@doeixd/metakit/build'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { expectRefusedNode } from './support/refusal.js'
import { ownFold } from '../src/foldMade.js'

const Owner = Schema.Struct({ id: Schema.String })
const Line = Schema.Struct({ id: Schema.String, owner: Schema.String, open: Schema.Boolean })
const { row } = Path.forEnv({ row: Owner })
const Lines = Relation.make('Line.owner', Line)

const node = Path.nodeOf(Relation.any(row, Lines, each => each.open))
const owned: Node.Node = Node.$is('Rows')(node)
  ? Node.Rows({ ...node, fold: ownFold('Machine.each', { ...anyFold }) })
  : node

const lower = (term: Node.Node) =>
  Sql.toWhere(wrap<{ readonly row: typeof Owner.Type }, boolean>(term), {
    dialect: 'sqlite',
    table: 'owners',
    relations: [[Lines, { table: 'lines', foreignKey: 'owner' }]],
  })

describe('SQL and a fold with a reading of its own', () => {
  it('lowers the kernel fold of the same name', () => {
    expect(Result.isSuccess(lower(node))).toBe(true)
  })

  it('refuses the owned fold, naming its owner', () => {
    expect(Node.$is('Rows')(owned)).toBe(true)
    const lowered = lower(owned)
    expectRefusedNode(lowered, owned)
    expect(
      Result.isFailure(lowered) ? Option.some(lowered.failure.message) : Option.none(),
    ).toEqual(Option.some(expect.stringMatching(/rows\.any.*Machine\.each/)))
  })
})
