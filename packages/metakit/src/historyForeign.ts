/** What `History.Foreign` gives the readers of a history. */
import { Effect, Option } from 'effect'
import { Foreign, type ForeignService } from './historyTypes.js'
import { askTable, UNMADE_TABLE } from './implementationTable.js'
import type { Authentic } from './made.js'
import type { ForeignImplementations } from './nodeTree.js'
import { madeOption, orThrow } from './optionReads.js'

/**
 * The implementations and identities of the service where one is provided. A
 * layer of the caller's own can provide it, so its table is asked about here,
 * once, by every reader of it: one this copy did not make, or one behind a
 * getter, throws by name.
 */
export const givenForeign: Effect.Effect<{
  readonly implementations?: Authentic<ForeignImplementations>
  readonly identities?: ForeignService['identities']
}> = /* @__PURE__ */ Effect.map(
  /* @__PURE__ */ Effect.serviceOption(Foreign),
  Option.match({
    onNone: () => ({}),
    onSome: service => {
      const at = 'History.Foreign'
      const read = madeOption<ForeignImplementations>(
        service,
        'implementations',
        'table',
        UNMADE_TABLE,
        at,
      )
      return {
        implementations: askTable(orThrow(read).value, at),
        identities: service.identities,
      }
    },
  }),
)
