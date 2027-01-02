/**
 * The redaction marker has one recogniser, `isRedactedMarker` (`redactedMarker.ts`), and
 * the codec of a stored value asks it (#901): the marker as written is one, a record that
 * carries its id beside another key is data. A reader of a live value asks no such
 * question: there a secret is a `Redacted`, and the marker is data like any other.
 * `pnpm mutate packages/metakit/test/redacted-marker.mutations.ts`.
 */
import { Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { stateCodecOf } from '../src/historyValueCodec.js'
import { findRedactedPlacesInStart } from '../src/historyFlow.js'
import { normalizeRedactedMarkers as migrationNormalize } from '../src/historyRedactedMarkers.js'
import { isRedactedMarker, REDACTED_ID, REDACTED_MARKER } from '../src/redactedMarker.js'
import { SECRET_STAND_IN } from '../src/redactedStandIn.js'

const Secret = Schema.NullOr(Schema.Redacted(Schema.String))
const ast: SchemaAST.AST = Secret.ast

/** Whether each reader of a text takes `value`, held at a `NullOr(Redacted)` place, for the marker. */
const readers = (value: unknown) => ({
  recogniser: isRedactedMarker(value),
  codec: Result.isSuccess(
    Result.flatMap(stateCodecOf(Secret), codec => Schema.decodeUnknownResult(codec)(value)),
  ),
})

/** Whether each reader of a live value takes it for a secret whose content is gone. */
const liveReaders = (value: unknown) => ({
  migration: migrationNormalize(value, ast, [], []) === null,
  flow: findRedactedPlacesInStart(ast, value).length > 0,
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
    expect(readers(value)).toEqual({ recogniser: answer, codec: answer })
    expect(liveReaders(value)).toEqual({ migration: false, flow: false })
  })

  it('a live value has a secret with no content instead', () => {
    expect(isRedactedMarker(SECRET_STAND_IN)).toBe(false)
    expect(liveReaders(SECRET_STAND_IN).migration).toBe(true)
    expect(liveReaders(null)).toEqual({ migration: true, flow: true })
  })

  it('is no instance of a class, even one whose one own key is the marker id', () => {
    class Carrier {
      readonly _id = REDACTED_ID
    }
    expect(isRedactedMarker(new Carrier())).toBe(false)
  })
})
