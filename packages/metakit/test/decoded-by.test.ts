/**
 * A copy of a value makes an instance of a class by the class's own
 * transformation alone (`decodedBy.ts`), which must say what Effect's parser
 * says of it, a refusal and a throw included.
 */
import {
  Effect,
  Exit,
  Option,
  Result,
  Schema,
  SchemaAST,
  SchemaGetter,
  SchemaIssue,
  SchemaParser,
  SchemaTransformation,
} from 'effect'
import { describe, expect, it } from 'vitest'
import { decodedBy } from '../src/decodedBy.js'
import { wholeCheck } from '../src/wholeCheck.js'

const refusing = (input: unknown) =>
  Effect.fail(new SchemaIssue.InvalidValue({ message: 'no' }, input))
const same = SchemaGetter.passthrough<unknown>()
const getters: ReadonlyArray<readonly [string, SchemaGetter.Getter<unknown, unknown>]> = [
  ['a value as it is', same],
  ['a function', SchemaGetter.transform(input => [input])],
  [
    'a function that throws',
    SchemaGetter.transform(() => {
      throw new Error('no')
    }),
  ],
  ['a function of an Option', SchemaGetter.transformOptional(Option.map(input => [input]))],
  [
    'a function of an Option that leaves it out',
    SchemaGetter.transformOptional(() => Option.none()),
  ],
  ['an effect', SchemaGetter.transformEffect(input => Effect.succeed([input]))],
  ['an effect that refuses', SchemaGetter.transformEffect(refusing)],
  [
    'an effect of an Option',
    SchemaGetter.transformOptionalEffect(input =>
      Effect.succeed(Option.map(input, each => [each])),
    ),
  ],
]

describe('a transformation run by itself', () => {
  it.each(getters)('gives what the parser gives: %s', (_, getter) => {
    const transformation = SchemaTransformation.makeTransformation({ decode: getter, encode: same })
    const codec = Schema.make<Schema.Codec<unknown>>(
      SchemaAST.decodeTo(SchemaAST.unknown, SchemaAST.unknown, transformation),
    )
    const parsed = SchemaParser.decodeUnknownExit(codec)(7)
    expect(decodedBy(transformation, 7)).toStrictEqual(
      Exit.isSuccess(parsed) ? parsed.value : undefined,
    )
  })
})

/** Its constructor refuses what its fields' Schemas take. */
class Even extends Schema.Class<Even>('Even')({ n: Schema.Int }) {
  constructor(fields: { readonly n: number }) {
    super(fields)
    if (fields.n % 2 !== 0) throw new Error('odd')
  }
}

describe('a class whose constructor refuses', () => {
  it('is copied where it builds the instance', () => {
    const held = new Even({ n: 2 })
    const copy = Result.getOrThrow(wholeCheck(Even.ast, held))
    expect(copy).toBeInstanceOf(Even)
    expect(copy).toEqual(held)
    expect(copy).not.toBe(held)
  })

  it('is refused by the name of the class where it does not', () => {
    const odd = new Even({ n: 2 })
    Object.defineProperty(odd, 'n', { value: 3, enumerable: true })
    expect(Result.flip(wholeCheck(Even.ast, odd))).toMatchObject({
      success: { _tag: 'Unreadable', kind: 'an instance of Even its class does not rebuild' },
    })
  })
})
