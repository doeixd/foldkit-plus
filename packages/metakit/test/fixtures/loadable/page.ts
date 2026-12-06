// A page that steps a loaded transition and looks one up by hash. It compiles with no cast:
// `Add` has the type its definitions module gives it.
import { trusted } from '@doeixd/metakit/loadables'
import { step } from '@doeixd/metakit/transition'
import { Add } from './counter.loadable.js'

const state = { count: 0, last: 0, status: 'open' }

export const stepped = step(Add, state, { by: 2 })

export const viaIndex = async (hash: string) => {
  const entry = trusted(hash)
  switch (entry._tag) {
    case 'None':
      return entry
    case 'Some': {
      const loaded = await entry.value()
      return {
        _tag: 'Some' as const,
        value:
          typeof loaded === 'function' ? loaded(state, { by: 2 }) : step(loaded, state, { by: 2 }),
      }
    }
  }
}
