/**
 * Every published function that writes a statement with a query library, in
 * this package and in `@doeixd/metakit/sql/writer`, which takes a transition, a
 * table of implementations or a rewrite policy. The functions are the ones the
 * checker finds in the exports (`publishedTakers`): a new one is in no row
 * here and fails the first test until it has a call.
 *
 * Broken in turn: `pnpm mutate packages/metakit-drizzle/test/takers.mutations.ts`.
 */
import { fileURLToPath } from 'node:url'
import { Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Expr from '@doeixd/metakit/expr'
import * as Operation from '@doeixd/metakit/operation'
import { integer, pgTable } from 'drizzle-orm/pg-core'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { publishedTakers, type Taken } from '../../metakit/test/support/publishedTakers.js'
import { Text } from '../../metakit/test/support/textWriter.js'
import * as Drizzle from '../src/index.js'

const fileOf = (path: string) => fileURLToPath(new URL(path, import.meta.url)).replace(/\\/g, '/')
const entries = [
  { specifier: '@doeixd/metakit-drizzle', file: fileOf('../src/index.ts') },
  { specifier: '@doeixd/metakit/sql/writer', file: fileOf('../../metakit/src/sqlWriter.ts') },
]
const found = (taken: Omit<Taken, 'entries'>) => publishedTakers({ ...taken, entries }).takes

const Row = Schema.Struct({ n: Schema.Int })
const Given = Schema.Struct({ n: Schema.Int })
const input = { n: 2 }
const step = Transition.make({
  state: Row,
  input: Given,
  when: ({ input: given }) => Ord.gt(given.n, 0),
  apply: ({ state, input: given }) => [Transition.set(state.n, given.n)],
})
type Step = typeof step
const { n } = Path.from(Schema.Struct({ row: Row })).row
const [test, value] = [Ord.gt(n, 1), Num.add(n, 1)]

const table = pgTable('row', { n: integer('n').notNull() })
const ofTransition: Readonly<Record<string, (given: Step) => Result.Result<unknown, unknown>>> = {
  '/#toUpdate': given => Drizzle.toUpdate(given, input, table),
  '/sql/writer#SqlStatements.toUpdate': given => Text.toUpdate(given, input, null),
}

const Larger = Operation.define({
  id: 'takers.larger',
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: { total: true },
})
const made = {
  implementations: Operation.implementations(
    'made',
    Operation.implement(Larger, (a, b) => Math.max(a, b)),
  ),
  rewritePolicy: Expr.RewritePolicy.trusted,
}
const other = { ...made, rewritePolicy: Expr.RewritePolicy.verified([]) }
type Claims = Partial<typeof made>
const keys = ['implementations', 'rewritePolicy'] as const

const ofClaims: Readonly<Record<string, (options: Claims) => Result.Result<unknown, unknown>>> = {
  '/#toUpdate': o => Drizzle.toUpdate(step, input, table, o),
  '/#toValue': o => Drizzle.toValue(value, table, o),
  '/#toWhere': o => Drizzle.toWhere(test, table, o),
  '/sql/writer#SqlStatements.toUpdate': o => Text.toUpdate(step, input, null, o),
  '/sql/writer#SqlStatements.toValue': o => Text.toValue(value, null, o),
  '/sql/writer#SqlStatements.toWhere': o => Text.toWhere(test, null, o),
}

const said = (given: Result.Result<unknown, unknown>) =>
  Result.isFailure(given) ? String(given.failure) : 'written'

describe('a published function that writes a statement', () => {
  it(
    'has a call here where it takes a transition, a table or a policy',
    { timeout: 120_000 },
    () => {
      const transitions = found({
        named: ['Transition', 'AnyTransition', 'TransitionDefinition'],
        every: 'passes/frontDefinition.ts#AnyTransition',
      })
      expect(Object.keys(ofTransition).sort()).toEqual(transitions)
      const claims = [
        ...found({
          named: ['ForeignImplementations'],
          every: 'foreignImplementation.ts#ForeignImplementations',
        }),
        ...found({
          named: ['ForeignRewritePolicy'],
          every: 'ops/rewritePolicy.ts#ForeignRewritePolicy',
        }),
      ]
      expect(Object.keys(ofClaims).sort()).toEqual([...new Set(claims)].sort())
    },
  )

  it.each(Object.entries(ofTransition))('%s writes the step', (_, call) => {
    expect(said(call(step))).toBe('written')
  })

  it.each(Object.entries(ofTransition))('%s refuses a copied step', (_, call) => {
    const copies = [{ ...step }, Object.create(step), new Proxy(step, {})]
    for (const copy of copies) {
      expect(() => call(copy)).toThrow('of this copy of MetaKit')
    }
  })

  const claims = Object.entries(ofClaims).flatMap(([name, call]) =>
    keys.map(key => ({ name, key, call })),
  )
  it.each(claims)('$name takes a made options.$key', ({ key, call }) => {
    expect(said(call({ [key]: made[key] }))).toBe('written')
  })
  it.each(claims)('$name refuses an unmade options.$key', ({ key, call }) => {
    expect(said(call({ [key]: { ...made[key] } }))).toContain('this copy of MetaKit did not make')
  })
  it.each(claims)('$name refuses an options.$key it inherits', ({ key, call }) => {
    expect(said(call(Object.create({ [key]: made[key] })))).toContain('cannot be read')
  })
  it.each(claims)('$name reads options.$key once', ({ key, call }) => {
    let reads = 0
    const turning = new Proxy({} as Claims, {
      has: (_, name) => name === key,
      get: (_, name) => (name === key ? (reads++, other[key]) : undefined),
      getOwnPropertyDescriptor: (_, name) =>
        name === key
          ? { value: (reads++, made[key]), configurable: true, enumerable: true, writable: true }
          : undefined,
    })
    expect([said(call(turning)), reads]).toEqual(['written', 1])
  })
})
