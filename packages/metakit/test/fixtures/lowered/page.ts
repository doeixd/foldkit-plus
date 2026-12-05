// A page that runs a lowered step. It compiles with no cast: `Increment` has the type its
// definitions module gives it, a plain function.
import { Increment } from './counter.loadable.js'

export const stepped = Increment({ count: 0 }, { by: 2 })
export const guarded = Increment({ count: 10 }, { by: 2 })
export const unchecked = Increment({ count: 0 }, { by: 1.5 })
