// A page that steps a loaded transition and looks one up by hash. It compiles with no cast:
// `Add` has the type its definitions module gives it.
import { Option } from 'effect'
import { trusted } from '@doeixd/metakit/loadables'
import { step } from '@doeixd/metakit/transition'
import { Add } from './counter.loadable.js'

const state = { count: 0, last: 0, status: 'open' }

export const stepped = step(Add, state, { by: 2 })

export const viaIndex = (hash: string) =>
  Option.match(trusted(hash), {
    onNone: async () => Option.none(),
    onSome: async load => Option.some(step(await load(), state, { by: 2 })),
  })
