/**
 * Text that holds no NUL character (U+0000), which Postgres cannot store and
 * every text and equality operation refuses. A field of `Text.schema` is one
 * the checker and the solver know no operation refuses for a NUL, so a rule
 * over it can be proved; partial evaluation folds a strict call beside a known
 * null over it.
 */
import { Schema } from 'effect'
import { DOMAIN_ANNOTATION_KEY } from './annotation.js'
import { refusesLoneSurrogate } from './wellFormed.js'

/**
 * Whether `text` holds a NUL, read by code unit: a step's check runs it, so
 * it calls no string method a caller could replace while the step runs.
 */
const holdsNul = (text: string): boolean => {
  for (let at = 0; at < text.length; at++) if (text[at] === '\u0000') return true
  return false
}

/** `Schema.String` refusing text that holds a NUL, with `@doeixd/metakit/domain` metadata `{ kind: 'text' }`. */
export const schema: Schema.String = Schema.String.check(
  Schema.makeFilter<string>(text => (holdsNul(text) ? 'text holding a NUL character' : undefined), {
    [DOMAIN_ANNOTATION_KEY]: { kind: 'text' },
    // Its identity in Effect's `SchemaRepresentation`, so a Schema holding it has a hash.
    representation: { id: 'metakit/text/noNul', payload: null },
    expected: 'text without a NUL character',
    toJsonSchema: () => [{}, true],
  } as Schema.Annotations.Filter),
)

/**
 * `schema`, also refusing a lone surrogate: text whose code units are its
 * meaning. The reference reads a lone surrogate as U+FFFD, so two texts that
 * differ only there compare equal; text that names a row (a key's part,
 * `@doeixd/metakit/key`) is this Schema, so equal keys are the same text.
 */
export const wellFormed: Schema.String = schema.check(refusesLoneSurrogate)
