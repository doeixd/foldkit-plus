/** What `History.Foreign` gives the readers of a history. */
import { Effect, identity, Option } from 'effect'
import { Foreign, type ForeignService } from './historyTypes.js'
import { askTable, UNMADE_TABLE } from './implementationTable.js'
import type { Authentic } from './made.js'
import type { ForeignImplementations } from './foreignImplementation.js'
import { noIds, ownIds, type Own, type ForeignIds } from './journalTake.js'
import { madeOption, orThrow } from './optionReads.js'

const tableOf = (service: ForeignService): Authentic<ForeignImplementations> => {
  const at = 'History.Foreign'
  const read = madeOption<ForeignImplementations>(
    service,
    'implementations',
    'table',
    UNMADE_TABLE,
    at,
  )
  return askTable(orThrow(read).value, at)
}

const service = /* @__PURE__ */ Effect.serviceOption(Foreign)

/** Standalone execution needs no identities. */
export const givenImplementations = /* @__PURE__ */ Effect.map(service, Option.map(tableOf))

type Under = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>

/** The runner and the certificate must see the same service, even for a caller's Layer. */
export const givenForeign: Effect.Effect<{
  readonly implementations: Option.Option<Authentic<ForeignImplementations>>
  readonly identities: Own<ForeignIds>
  readonly under: Under
}> = /* @__PURE__ */ Effect.map(
  service,
  Option.match({
    onNone: () => ({
      implementations: Option.none<Authentic<ForeignImplementations>>(),
      identities: noIds,
      under: identity,
    }),
    onSome: given => {
      const implementations = tableOf(given)
      const identities = ownIds(given.identities)
      const held = Object.freeze({ implementations, identities: identities.value })
      const under: Under = effect => Effect.provideService(effect, Foreign, held)
      return { implementations: Option.some(implementations), identities, under }
    },
  }),
)
