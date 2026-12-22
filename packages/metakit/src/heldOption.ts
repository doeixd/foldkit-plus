import { Option } from 'effect'

/**
 * The `Option` a state holds as `value`, what is inside it as it is stored; none
 * where `value` is no `Option`. Whether a read gives another value than the
 * one it was given is a different question: text with a lone surrogate, `-0`,
 * `undefined` and a set are read as something else too.
 */
export const heldOption = (value: unknown): Option.Option<Option.Option<unknown>> =>
  Option.isOption(value) ? Option.some(value) : Option.none()
