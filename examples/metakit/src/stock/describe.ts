import { Effect, Option } from 'effect'
import * as Inspect from '@doeixd/metakit/inspect'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'
import * as Sql from '@doeixd/metakit/sql'
import * as Tooling from '@doeixd/metakit/tooling'
import { Release, Reserve, ReservePacks, Restock, Ship, js, roundUp, sql } from './index.js'

const Stock = Kit.refs('Stock', {
  Reserve,
  ReservePacks,
  Release,
  Ship,
  Restock,
})

const transitionRefs = [
  Stock.Reserve,
  Stock.ReservePacks,
  Stock.Release,
  Stock.Ship,
  Stock.Restock,
] as const

const entries = transitionRefs.map(ref => Tooling.Definition.transition(ref))

const readers: Readonly<Record<string, Language.ReadinessTarget>> = {
  js: { _tag: 'js', foreign: js },
  // Built by `Sql.readiness`, so a transition's UPDATE is asked as `Sql.toUpdate` asks it.
  sqlite: Sql.readiness('sqlite', { lowerings: sql }),
  postgres: Sql.readiness('postgres', { lowerings: sql }),
  z3: { _tag: 'z3' },
}

/**
 * What an agent is told of the stock rule: each transition's input, what it
 * reads and writes, the operations it calls, and for each reader whether it
 * can read the transition and, if not, why.
 */
export const describeStock = Effect.gen(function* () {
  const index = yield* Tooling.SemanticIndex
  const described = []
  for (const ref of transitionRefs) {
    const definition = yield* index.definition(ref)
    const support: Record<string, ReadonlyArray<string>> = {}
    for (const [reader, target] of Object.entries(readers)) {
      const report = yield* index.explain(ref, target)
      support[reader] = [...new Set(report.unsupportedNodes.map(node => node.detail))]
    }
    described.push({
      name: ref.name,
      input: Option.match(ref.def.inputSchema, {
        onNone: (): Readonly<Record<string, unknown>> => ({}),
        onSome: schema => Inspect.toJsonSchema(schema),
      }),
      reads: definition.reads,
      writes: definition.writes,
      calls: definition.requiredForeignOps,
      refusedBy: support,
    })
  }
  return { operations: [Operation.describe(roundUp)], transitions: described }
}).pipe(Effect.provide(Tooling.layer(entries)))
