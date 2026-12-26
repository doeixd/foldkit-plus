/**
 * `pnpm mutate`'s edits in every Node process a mutated run starts
 * (`--import`, set by `mutate.mjs`): a test that runs a script reads it from
 * the disk, past Vite, so without this the script ran as it is and a mutation
 * of it survived whatever the test asked.
 */
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mutatedText } from './mutation-plugin.mjs'

registerHooks({
  load: (url, context, next) => {
    const loaded = next(url, context)
    // Node reads a CommonJS file itself, and gives no source for it.
    if (!url.startsWith('file:') || loaded.source == null) return loaded
    const code =
      typeof loaded.source === 'string' ? loaded.source : Buffer.from(loaded.source).toString()
    const source = mutatedText(fileURLToPath(url), code)
    // As it came when no edit is for it: a WebAssembly module is bytes, not text.
    return source === code ? loaded : { ...loaded, source }
  },
})
