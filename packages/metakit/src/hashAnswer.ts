/**
 * How the hash a definition has now stands to the one recorded. `History.verify`
 * and the journal ask nothing else, so that a hash that cannot be made is never
 * read as one that has not changed.
 */
import { Option } from 'effect'

/** `Unknown`: neither names a hash, which says nothing of whether it changed; `Changed`: a hash that differs, came or went. */
export type HashAnswer = 'Unknown' | 'Same' | 'Changed'

/** How the hash a definition has now, `is`, stands to the one recorded. */
export const compareHash = (was: Option.Option<string>, is: Option.Option<string>): HashAnswer => {
  if (Option.isNone(was)) return Option.isNone(is) ? 'Unknown' : 'Changed'
  return Option.contains(is, was.value) ? 'Same' : 'Changed'
}
