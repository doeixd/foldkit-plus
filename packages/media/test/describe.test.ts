// @vitest-environment node
/**
 * `describe` hashes an original's bytes as lowercase SHA-256 hex and encodes
 * its ThumbHash placeholder as standard padded Base64.
 */
import { Effect, Layer, Option } from 'effect'
import { describe, expect, it } from 'vitest'
import { Placeholder } from '../src/asset.js'
import { Inspector, describe as describeOriginal, type Thumbnail } from '../src/describe.js'

const describeWith = (bytes: Uint8Array<ArrayBuffer>, thumbnail: Option.Option<Thumbnail>) =>
  Effect.runPromise(
    describeOriginal('asset.bin', bytes).pipe(
      Effect.provide(
        Layer.succeed(Inspector, {
          inspect: () => Effect.succeed({ width: 10, height: 10, alpha: false, thumbnail }),
        }),
      ),
    ),
  )

describe('describe', () => {
  it.each([
    [
      'empty bytes',
      new Uint8Array(0),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    ],
    [
      'bytes below 0x10 and at or above 0x80',
      new Uint8Array([0x00, 0x0f, 0x80, 0xff]),
      '5da1ae74eb2400b270d8bab969d55331dd661fcdee7275f201ec351113ed7bc7',
    ],
    [
      'ASCII bytes',
      new TextEncoder().encode('hello'),
      '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    ],
  ])('pins the SHA-256 hex digest for %s', async (_, bytes, expected) => {
    const asset = await describeWith(bytes, Option.none())
    expect(asset.hash).toEqual(Option.some(expected))
    expect(asset.placeholder).toEqual(Option.none())
  })

  it.each([
    [
      '1x1 transparent black (== padding)',
      { width: 1, height: 1, rgba: new Uint8Array([0, 0, 0, 0]) },
      'AAiCBQAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    ],
    [
      '1x1 high-byte color (no padding)',
      { width: 1, height: 1, rgba: new Uint8Array([0xff, 0x80, 0x01, 0xff]) },
      '4P1Cfz8I9wiIh4hwj3CI+AiIgIAICIgA',
    ],
    [
      '3x2 gradient with alpha (= padding)',
      {
        width: 3,
        height: 2,
        rgba: new Uint8Array([
          128, 17, 200, 128, 181, 114, 137, 128, 234, 211, 74, 128, 31, 52, 11, 128, 84, 149, 204,
          128, 137, 246, 141, 128,
        ]),
      },
      'IAiKK4yIYJiqiYewOMj4iHh4iIiHiAg=',
    ],
    [
      '2x2 mixed RGBA with alpha (== padding)',
      {
        width: 2,
        height: 2,
        rgba: new Uint8Array([
          0xff, 0x00, 0x80, 0xff, 0x00, 0xff, 0x40, 0xc0, 0x80, 0x40, 0xff, 0x80, 0x10, 0x20, 0x30,
          0xff,
        ]),
      },
      'WDeyPSzMiQZ5iIhoCHKP+IiMdwiIeIh4Bw==',
    ],
  ])('pins the ThumbHash Base64 for %s', async (_, thumbnail, expected) => {
    const asset = await describeWith(new Uint8Array(0), Option.some(thumbnail))
    expect(asset.placeholder).toEqual(
      Option.some(Placeholder.cases.ThumbHash.make({ hash: expected })),
    )
  })
})
