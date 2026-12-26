/**
 * `pnpm mutate`'s edits in every Node process a mutated run starts
 * (`--import`, set by `mutate.mjs`), past Vite: a test that runs a script
 * loads it from the disk, and a test that reads a source as text or gives it
 * to a compiler reads it there. Without this each saw the file as it is, and a
 * mutation of it was reported as not applied or survived whatever the test asked.
 */
import fs from 'node:fs'
import { registerHooks, syncBuiltinESMExports } from 'node:module'
import { fileURLToPath } from 'node:url'
import { isEdited, mutatedText, UNEDITED } from './mutation-plugin.mjs'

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

/** The path a read names, where an edit is for it; none for a descriptor or any other file. */
const editedPath = given => {
  const path =
    given instanceof URL && given.protocol === 'file:'
      ? fileURLToPath(given)
      : Buffer.isBuffer(given)
        ? given.toString()
        : given
  return typeof path === 'string' && isEdited(path) ? path : undefined
}

/** What a read with `options` gives of the edited file whose bytes are `held`. */
const readAs = (path, held, options) => {
  const encoding = typeof options === 'string' ? options : options?.encoding
  const bytes = Buffer.from(mutatedText(path, held.toString()))
  return encoding == null || encoding === 'buffer' ? bytes : bytes.toString(encoding)
}
const flagOf = options =>
  typeof options === 'object' && options !== null ? { ...options, encoding: null } : null

const { readFile, readFileSync } = fs
const { readFile: readLater } = fs.promises
fs.readFileSync = (given, options) => {
  const path = editedPath(given)
  return path === undefined
    ? readFileSync(given, options)
    : readAs(path, readFileSync(given, flagOf(options)), options)
}
fs.readFileSync[UNEDITED] = readFileSync
fs.promises.readFile = async (given, options) => {
  const path = editedPath(given)
  return path === undefined
    ? readLater(given, options)
    : readAs(path, await readLater(given, flagOf(options)), options)
}
fs.readFile = (given, ...rest) => {
  const path = editedPath(given)
  const done = rest.at(-1)
  if (path === undefined || typeof done !== 'function') return readFile(given, ...rest)
  const options = rest.length > 1 ? rest[0] : undefined
  return readFile(given, flagOf(options), (error, held) =>
    error === null ? done(null, readAs(path, held, options)) : done(error),
  )
}
// `import { readFileSync } from 'node:fs'` reads these too.
syncBuiltinESMExports()
