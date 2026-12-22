/**
 * The last look at what a history's codec wrote: every live secret in the
 * value must stand in the JSON as the marker, at its own place. A codec that
 * missed one is refused, so a mistake in how a Schema is rewritten loses a
 * write and never a secret.
 */
import { Effect, Option, Schema, SchemaGetter, SchemaIssue } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { heldOption } from './heldOption.js'
import { isHeldList } from './pathStore.js'
import { isRedactedMarker } from './redactedMarker.js'

type Place = ReadonlyArray<string>

/** The parts of `value` and what `wire` holds for each; a part with nothing there is given `undefined`. */
const partsOf = (
  value: object,
  wire: unknown,
): ReadonlyArray<readonly [string, unknown, unknown]> => {
  const at = (key: PropertyKey): unknown =>
    typeof wire === 'object' && wire !== null && Object.hasOwn(wire, key)
      ? Reflect.get(wire, key)
      : undefined
  const listed = (items: ReadonlyArray<unknown>) =>
    items.map((item, index) => [`${index}`, item, at(index)] as const)
  const option = heldOption(value)
  if (Option.isSome(option)) {
    return Option.match(option.value, {
      onNone: () => [],
      onSome: held => [['value', held, at('value')] as const],
    })
  }
  if (Array.isArray(value)) return listed(value)
  if (isHeldList(value)) return listed(value.toArray())
  if (value instanceof Map || value instanceof Set) return listed([...value])
  if (ArrayBuffer.isView(value)) return []
  return Reflect.ownKeys(value).map(key => [String(key), Reflect.get(value, key), at(key)] as const)
}

/** The first place in `value` of a live secret that `wire` does not hold the marker for. */
export const secretNotHidden = (value: unknown, wire: unknown): Option.Option<Place> => {
  // state: the objects searched with nothing written for them, which no second look would answer another way
  const searched = new Set<object>()
  const find = (part: unknown, written: unknown): Option.Option<Place> => {
    if (isEffectRedacted(part)) {
      return isRedactedMarker(written) ? Option.none() : Option.some([])
    }
    if (typeof part !== 'object' || part === null) return Option.none()
    if (written === undefined) {
      if (searched.has(part)) return Option.none()
      searched.add(part)
    }
    for (const [key, held, there] of partsOf(part, written)) {
      const found = find(held, there)
      if (Option.isSome(found)) return Option.some([key, ...found.value])
    }
    return Option.none()
  }
  return find(value, wire)
}

const NOT_HIDDEN = 'a secret would be written in the clear at '

/** What refused an encode, where it was a secret left in the clear: its place, and nothing of its value. */
export const notHiddenIn = (error: unknown): Option.Option<string> => {
  const message = error instanceof Error ? error.message : ''
  const from = message.indexOf(NOT_HIDDEN)
  return from < 0 ? Option.none() : Option.some(message.slice(from).split('\n')[0]!)
}

/** `codec`, which refuses a value with a secret it does not write as the marker. */
export const hidingSecrets = (
  codec: Schema.Codec<unknown, unknown>,
): Schema.Codec<unknown, unknown> =>
  Schema.Unknown.pipe(
    Schema.decodeTo(Schema.Unknown, {
      decode: SchemaGetter.transformEffect((wire: unknown, options) =>
        Effect.mapError(Schema.decodeUnknownEffect(codec)(wire, options), ({ issue }) => issue),
      ),
      encode: SchemaGetter.transformEffect((value: unknown, options) =>
        Schema.encodeUnknownEffect(codec)(value, options).pipe(
          Effect.mapError(({ issue }) => issue),
          Effect.flatMap(wire =>
            Option.match(secretNotHidden(value, wire), {
              onNone: () => Effect.succeed(wire),
              onSome: at =>
                Effect.fail(
                  new SchemaIssue.InvalidValue({
                    message: `${NOT_HIDDEN}${at.length === 0 ? 'the root' : at.join('.')}`,
                  }),
                ),
            }),
          ),
        ),
      ),
    }),
  )
