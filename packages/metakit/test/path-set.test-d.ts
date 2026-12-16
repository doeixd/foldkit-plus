import { Schema } from 'effect'
import { Path } from '@doeixd/metakit'

const S = Schema.Struct({ n: Schema.Int })
const p = Path.from(S)
const base: typeof S.Type = { n: 1 }

// The path's own type is the only source of `A`: a value cannot widen it (#813).
const good: typeof S.Type = Path.set(p.n, base, 2)
void good

// @ts-expect-error null is not an Int
Path.set(p.n, base, null)

// @ts-expect-error text is not an Int
Path.set(p.n, base, 'three')

const T = Schema.Struct({ x: Schema.Literals(['a', 'b']) })
const q = Path.from(T)
const tbase: typeof T.Type = { x: 'a' }
const goodT: typeof T.Type = Path.set(q.x, tbase, 'b')
void goodT

// @ts-expect-error 'c' is not one of the declared literals
Path.set(q.x, tbase, 'c')

