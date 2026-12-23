/**
 * The redaction marker has one recogniser, `isRedactedMarker` (`redactedMarker.ts`), and
 * every reader of a stored history or journal asks it (#901): the marker as written is
 * one, a record that carries its id beside another key is data, everywhere.
 * `pnpm mutate packages/metakit/test/redacted-marker.mutations.ts`.
 */
import { Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { stateCodecOf } from '../src/historyValueCodec.js'
import { findRedactedPlacesInStart } from '../src/historyFlow.js'
import { normalizeRedactedMarkers as migrationNormalize } from '../src/historyRedactedMarkers.js'
import { isRedactedMarker, REDACTED_ID, REDACTED_MARKER } from '../src/redactedMarker.js'

const Secret = Schema.NullOr(Schema.Redacted(Schema.String))
const ast: SchemaAST.AST = Secret.ast

/** Whether each reader takes `value`, held at a `NullOr(Redacted)` place, for the marker. */
const readers = (value: unknown) => ({
  recogniser: isRedactedMarker(value),
  codec: Result.isSuccess(
    Result.flatMap(stateCodecOf(Secret), codec => Schema.decodeUnknownResult(codec)(value)),
  ),
  migration: migrationNormalize(value, ast, [], []) === null,
  flow: findRedactedPlacesInStart(ast, value).length > 0,
})

const all = (answer: boolean) => ({
  recogniser: answer,
  codec: answer,
  migration: answer,
  flow: answer,
})

describe('the redaction marker, as each history reader takes it', () => {
  it.each([
    ['the marker as written', REDACTED_MARKER, true],
    ['the marker as decoded JSON', JSON.parse(JSON.stringify(REDACTED_MARKER)), true],
    ['the marker with a key beside it', { _id: REDACTED_ID, x: 1 }, false],
    ['a record holding the marker', { data: REDACTED_MARKER }, false],
    [
      'the marker with a null prototype and a key beside it',
      Object.assign(Object.create(null), { _id: REDACTED_ID, x: 1 }),
      false,
    ],
  ])('%s', (_, value, answer) => {
    expect(readers(value)).toEqual(all(answer))
  })

  it('is no instance of a class, even one whose one own key is the marker id', () => {
    class Carrier {
      readonly _id = REDACTED_ID
    }
    expect(isRedactedMarker(new Carrier())).toBe(false)
  })
})
