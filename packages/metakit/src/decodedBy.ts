/** One transformation of a declaration run by itself, so that a page which copies a value keeps none of Effect's `Schema`, its parser or its getters. */
import { type Effect, Exit, Option, SchemaAST, type SchemaTransformation } from 'effect'
import { isEffectOption } from './effectValue.js'
import { priorAt } from './stateCopy.js'

/** The value of an effect that has answered already; undefined of any other. */
const answered = (effect: Effect.Effect<unknown, unknown, unknown>): unknown =>
  Exit.isExit(effect) && Exit.isSuccess(effect) ? effect.value : undefined

const held = (option: unknown): unknown =>
  isEffectOption(option) ? Option.getOrUndefined(option) : undefined

/** What decoding `input` by `transformation` gives, as the parser runs it; undefined where it refuses it, throws, or does not answer at once. */
export const decodedBy = (
  { decode }: SchemaTransformation.Transformation<any, any, any, any>,
  input: unknown,
): unknown => {
  try {
    switch (decode._tag) {
      case 'Passthrough':
        return input
      case 'Transform':
        return decode.transform(input)
      case 'TransformOptional':
        return held(decode.transform(Option.some(input)))
      case 'TransformEffect':
        return answered(decode.transform(input, {}))
      case 'TransformOptionalEffect':
        return held(answered(decode.transform(Option.some(input), {})))
    }
  } catch {
    return undefined
  }
}

/** The transformation the link under `key` of a declaration's own annotations decodes by. */
export const decodeOf = (node: SchemaAST.Declaration, key: '~constructor' | 'toCodec') => {
  const describe = priorAt(node.annotations, key)
  const made: unknown = typeof describe === 'function' ? describe(node.typeParameters) : undefined
  const link = key === 'toCodec' ? made : priorAt(made, 'link')
  if (!(link instanceof SchemaAST.Link)) return undefined // at definition: of Effect's own AST
  const { transformation } = link
  switch (transformation._tag) {
    case 'Transformation':
      return transformation
    case 'Middleware':
      return undefined
  }
}
