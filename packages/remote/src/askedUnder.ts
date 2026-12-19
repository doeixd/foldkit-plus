/**
 * The generation a read or query is asked under, as the read entry stamps its
 * answer (`ReadReceived.generation`). The coalescer joins a call in flight
 * only from a request asked under the same generation, so a read asked after
 * `Data.forget` never joins one begun for the principal before, and every
 * answer carries the generation its own call began under (#762). Internal: a
 * request made outside a read entry asks under none, and joins only another
 * such request.
 */
import { Context, Option } from 'effect'

export const AskedUnder = Context.Reference<Option.Option<number>>('foldkit-remote/AskedUnder', {
  defaultValue: () => Option.none(),
})
