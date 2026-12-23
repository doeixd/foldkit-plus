/**
 * The most lists and records one inside another a literal may hold: twice the
 * depth an artifact allows by default. The Schema that decodes a literal
 * calls itself at each level, so a deeper one would end in the decoder's
 * stack: this many decode with a quarter of the stack Node gives, called from
 * 200 frames down. `Expr.lit` throws past it, so a reader of a literal from
 * outside takes the smaller of it and its caller's limit, and refuses by its
 * typed error first.
 */
export const MOST_NESTED = 128
