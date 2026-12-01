import { Effect, Option } from 'effect'
import * as Inspect from '@doeixd/metakit/inspect'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'
import * as Tooling from '@doeixd/metakit/tooling'
import { Release, Reserve, ReservePacks, Restock, Ship, js, roundUp, sql } from './index.js'

const transitions = [
  ['Reserve', Reserve],
  ['ReservePacks', ReservePacks],
  ['Release', Release],
  ['Ship', Ship],
  ['Restock', Restock],
] as const

const entries = transitions.map(([name, transition]) =>
  Tooling.Definition.transition(`Stock.${name}`, transition),
)

const readers = {
  js: { _tag: 'js', foreign: js },
  sqlite: { _tag: 'sql', dialect: 'sqlite', lowerings: sql },
  postgres: { _tag: 'sql', dialect: 'postgres', lowerings: sql },
  z3: { _tag: 'z3' },
} as const satisfies Record<string, Language.ReadinessTarget>

/**
 * What an agent is told of the stock rule: each transition's input, what it
 * reads and writes, the operations it calls, and for each reader whether it
 * can read the transition and, if not, why.
 */
export const describeStock = Effect.gen(function* () {
  const index = yield* Tooling.SemanticIndex
  const described = []
  for (const [name, transition] of transitions) {
    const id = `Stock.${name}`
    const definition = yield* index.definition(id)
    const support: Record<string, ReadonlyArray<string>> = {}
    for (const [reader, target] of Object.entries(readers)) {
      const report = yield* index.explain(id, target)
      support[reader] = [...new Set(report.unsupportedNodes.map(node => node.detail))]
    }
    described.push({
      name,
      input: Option.match(transition.inputSchema, {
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
