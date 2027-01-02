import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { holdWritten, readWhole, type Place } from './spec/held.js'

const absence = Schema.Option(Schema.NullOr(Schema.Int))
const copy = (place: Place, stored: unknown) => {
  const read = Result.getOrThrow(readWhole(place, stored))
  return Option.getOrThrow(Result.getOrThrow(holdWritten(place, read, Option.some(stored))))
}

it.each([Schema.String, Schema.Literal('\ud800')])(
  'repairs the text without reopening a sibling Some(null) before the final check %#',
  text => {
    const row = Schema.Struct({ text, opt: absence })
    const stored = { text: '\ud800', opt: Option.some(null) }
    const repaired = copy([row.ast], stored)
    expect(repaired).toStrictEqual({ text: '\ufffd', opt: stored.opt })
    expect(Schema.is(row)(repaired)).toBe(text === Schema.String)
  },
)

it('repairs a key and a nested value while preserving unrelated storage and reusing the repaired copy', () => {
  const row = Schema.Struct({
    labels: Schema.Record(Schema.String, Schema.Option(Schema.String)),
    opt: absence,
    spare: Schema.optional(Schema.Int),
    n: Schema.Number,
    open: Schema.Unknown,
  })
  const place = [Schema.Array(row).ast]
  const keep = { opt: Option.some(null), spare: undefined, open: { n: -0 } }
  const unchanged = { ...keep, labels: {}, n: 1 }
  const input = [
    unchanged,
    { ...keep, labels: { ['\ud800']: Option.some('\udc00') }, n: -0, hidden: 3 },
  ]
  const repaired = copy(place, input)
  expect(repaired).toStrictEqual([
    unchanged,
    { ...keep, labels: { ['\ufffd']: Option.some('\ufffd') }, n: 0 },
  ])
  expect(Array.isArray(repaired) && repaired[0]).toBe(unchanged)
  expect(copy(place, repaired)).toBe(repaired)
})
