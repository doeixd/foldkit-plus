// A page that runs a lowered step and looks one up by hash, with no Effect. It compiles with no
// cast: `Increment` has the type its definitions module gives it, a plain function.
import { trusted } from '@doeixd/metakit/loadables'
import { Increment } from './counter.loadable.js'

export const stepped = Increment({ count: 0 }, { by: 2 })
export const guarded = Increment({ count: 10 }, { by: 2 })
export const unchecked = Increment({ count: 0 }, { by: 1.5 })

export const viaIndex = async (hash: string, input: unknown = { by: 2 }) => {
  const entry = trusted(hash)
  switch (entry._tag) {
    case 'None':
      return entry
    case 'Some': {
      const loaded = await entry.value()
      return {
        _tag: 'Some' as const,
        value: typeof loaded === 'function' ? loaded({ count: 0 }, input) : loaded,
      }
    }
  }
}
