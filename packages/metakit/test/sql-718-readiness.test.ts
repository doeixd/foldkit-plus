/**
 * `Tooling.explain` for a SQL target built by `Sql.target` asks of a
 * transition what `Sql.toUpdate` asks (#718): the same lowering, with every path read as a column of its
 * Schema, so a transition whose write `toUpdate` refuses is not reported
 * supported, and the report carries `toUpdate`'s own reason.
 * `pnpm mutate packages/metakit/test/sql-718-readiness.mutations.ts`.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Transition } from '@doeixd/metakit'
import type * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
import * as Sql from '@doeixd/metakit/sql'
import * as Tooling from '@doeixd/metakit/tooling'

const Units = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const twiceOf = <const C extends { readonly total?: true }>(claims: C) =>
  Operation.define({ id: 'ready718.twice', version: 1, args: [Units], returns: Units, claims })
const twice = twiceOf({ total: true })
const sql = lowerings(
  lowering(twice, { sqlite: n => piece`(${n} * 2)`, postgres: n => piece`(${n} * 2)` }),
)

const Item = Schema.Struct({ id: Schema.Int, n: Units })
const Input = Schema.Struct({ by: Units })

const WritesCall = Transition.make({
  state: Item,
  input: Input,
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, twice(input.by)))],
})
const GuardsCall = Transition.make({
  state: Item,
  input: Input,
  when: ({ state, input }) => Ord.lte(twice(input.by), state.n),
  apply: ({ state, input }) => [Transition.set(state.n, input.by)],
})

const entries = [
  Tooling.Definition.transition('WritesCall', WritesCall),
  Tooling.Definition.transition('GuardsCall', GuardsCall),
]

const explain = (id: string, target: Language.ReadinessTarget) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const index = yield* Tooling.SemanticIndex
      return yield* index.explain(id, target)
    }).pipe(Effect.provide(Tooling.layer(entries))),
  )

const reasonOf = <A>(result: Result.Result<A, { readonly reason: string }>): string =>
  Result.isFailure(result) ? result.failure.reason : ''

describe('a SQL target asks of a transition what Sql.toUpdate asks (#718)', () => {
  it.each(['sqlite', 'postgres'] as const)(
    'reports the refused write with toUpdate’s own reason, on %s',
    async dialect => {
      const report = await explain('WritesCall', Sql.target(dialect, { lowerings: sql }))
      const refused = reasonOf(Sql.toUpdate('t', WritesCall, { by: 3 }, { dialect, foreign: sql }))
      expect(refused).toContain('may refuse where "ready718.twice@1" does')
      expect(report.supported).toBe(false)
      expect(report.unsupportedNodes).toEqual([
        { path: 'update', kind: 'unsupported-node', detail: refused },
      ])
    },
  )

  it('reports it supported under the policy toUpdate takes, as toUpdate writes it', async () => {
    const policy = { rewritePolicy: Expr.RewritePolicy.trusted }
    const report = await explain('WritesCall', Sql.target('sqlite', { lowerings: sql, ...policy }))
    expect(report.supported).toBe(true)
    expect(
      Result.isSuccess(
        Sql.toUpdate('t', WritesCall, { by: 3 }, { dialect: 'sqlite', foreign: sql, ...policy }),
      ),
    ).toBe(true)
  })

  it('reports a custom call in the guard supported, as toUpdate lowers it', async () => {
    const report = await explain('GuardsCall', Sql.target('sqlite', { lowerings: sql }))
    expect(report.supported).toBe(true)
    expect(
      Result.isSuccess(
        Sql.toUpdate('t', GuardsCall, { by: 3 }, { dialect: 'sqlite', foreign: sql }),
      ),
    ).toBe(true)
  })

  it('asks nothing of the UPDATE for a target that is not SQL, or a SQL target not built by Sql.target', async () => {
    for (const target of [
      { _tag: 'portable' },
      { _tag: 'sql', dialect: 'sqlite', lowerings: sql },
    ] as const) {
      const report = await explain('WritesCall', target)
      expect(report.unsupportedNodes.filter(node => node.path === 'update')).toEqual([])
    }
  })
})
