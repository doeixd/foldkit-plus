/**
 * The one way in for the records and lists a caller gives the journal: a
 * handle, the identities of foreign operations, a list. Each is read once
 * into an `Own`, which this module alone makes, and what works with one takes
 * no other, so a second read of what the caller holds does not compile. The
 * types of these stop no JavaScript caller: a value of another shape is
 * refused here, by an error that does not hold it.
 *
 * What else comes in has its own reader: a state is copied by its Schema's
 * check (`admit`), a message by the recorder, a log by `readLog`, a runner by
 * `ownRunner`.
 */
import { Effect, Option } from 'effect'
import { numberOption, ownDataOption } from './optionReads.js'
import { lengthOf } from './historyBudget.js'
import { authority, stream, type AuthorityId, type StreamId } from './journalTypes.js'
import { effectOption } from './loweredOption.js'
import { isArray, put } from './platform.js'

/** The stable identities of the foreign operations a caller supplies, by `id@version`. */
export type ForeignIds = Readonly<Record<string, Option.Option<string>>>

class OwnCopy<out A> {
  readonly #copy: A
  constructor(copy: A) {
    this.#copy = copy
  }
  get value(): A {
    return this.#copy
  }
}

/** A copy of what a caller gave, read once. */
export type Own<A> = OwnCopy<A>

/** The stream a handle names. */
export const ownStream = (handle: StreamId): Own<StreamId> => new OwnCopy(stream(handle.name))

/** The authority a handle names. */
export const ownAuthority = (handle: AuthorityId): Own<AuthorityId> =>
  new OwnCopy(authority(handle.name))

const listOf = (name: string, given: unknown): ReadonlyArray<unknown> => {
  if (!isArray(given)) throw new Error(`[metakit/journal] ${name} must be an array`)
  return given
}

/** Pair the held migrations with their inputs before reading the next index. */
export const byPosition = <A, B>(
  items: ReadonlyArray<A>,
  values: unknown,
  take: (item: A, value: unknown) => B,
) => {
  const list = values === undefined ? [] : listOf('supplied', values)
  const length = lengthOf(list)
  return items.map((item, index) => take(item, index < length ? list[index] : undefined))
}

/** The list `given` as `name`, by its length and by index: no method of its own is called. */
export function ownList<A>(name: string, given: ReadonlyArray<A> | undefined): Own<ReadonlyArray<A>>
export function ownList<A, B>(
  name: string,
  given: ReadonlyArray<A> | undefined,
  project: (value: A) => B,
): Own<ReadonlyArray<B>>
export function ownList<A, B>(
  name: string,
  given: ReadonlyArray<A> | undefined,
  project?: (value: A) => B,
): Own<ReadonlyArray<A | B>> {
  if (given === undefined) return new OwnCopy([])
  const length = lengthOf(listOf(name, given))
  const held: Array<A | B> = []
  for (let i = 0; i < length; i++) {
    const value = given[i]!
    held.push(project === undefined ? value : project(value))
  }
  return new OwnCopy(held)
}

/** An optional text, by an `Option` that is asked once. */
export const ownOption = (given: unknown): Option.Option<string> => {
  const read = effectOption(given)
  if (read?.read === 'none') return Option.none()
  if (read?.read !== 'some') throw new Error('[metakit/journal] an identity must be an Option')
  const value = read.held
  if (typeof value !== 'string') throw new Error('[metakit/journal] an identity must be a text')
  return Object.freeze(Option.some(value))
}

/** The identity of each foreign operation, by its `id@version`. */
export const ownIds = (given: ForeignIds | undefined): Own<ForeignIds> => {
  const held: Record<string, Option.Option<string>> = {}
  if (given === undefined) return new OwnCopy(Object.freeze({}))
  if (typeof given !== 'object' || given === null) {
    throw new Error('[metakit/journal] foreign identities must be an object')
  }
  // Every name it has of its own, listed or not, since each was one a reader found.
  for (const name of Object.getOwnPropertyNames(given)) put(held, name, ownOption(given[name]))
  return new OwnCopy(Object.freeze(held))
}

/** No identities, for an answer that is asked of none. */
export const noIds: Own<ForeignIds> = /* @__PURE__ */ ownIds(undefined)

/** Read now, keeping malformed JavaScript arguments on the Effect's defect channel. */
export const takeAtCall = <A>(take: () => A): Effect.Effect<A> => {
  try {
    return Effect.succeed(take())
  } catch (defect) {
    return Effect.die(defect)
  }
}

export const requestedIds = (options?: { readonly foreignIdentities?: ForeignIds }) =>
  takeAtCall(() => {
    if (options === undefined) return noIds
    const read = ownDataOption(options, 'foreignIdentities')
    if (!read.ok)
      throw new Error('[metakit/journal] foreignIdentities must be an own data property')
    return ownIds(read.value)
  })

export const requestedFlight = <A, B>(
  options: { readonly inFlight?: ReadonlyArray<A> } | undefined,
  take: (value: A) => B,
) =>
  takeAtCall(() => {
    if (options === undefined) return ownList<A, B>('inFlight', undefined, take)
    const read = ownDataOption(options, 'inFlight')
    if (!read.ok) throw new Error('[metakit/journal] inFlight must be an own data property')
    return ownList('inFlight', read.value, take)
  })

export interface RevisionOptions {
  /** The head revision the caller read. A different one is a conflict. */
  readonly expectedRevision?: number
}

export const requestedRevision = (options?: RevisionOptions) =>
  takeAtCall(() => numberOption(options, 'expectedRevision', undefined))
