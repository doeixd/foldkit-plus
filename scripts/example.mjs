/**
 * `pnpm example <file>`: runs a TypeScript file with the workspace resolved as
 * the tests resolve it (`scripts/test-resolve.mjs`), so an example's module can
 * be printed, dumped or probed without a test written to hold it.
 * `pnpm -s example <file> > out.json` leaves only what the file prints.
 */
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'
import { becomeRunOf, readFlags, takeArguments } from './flags.mjs'
import { alias, inNode } from './test-resolve.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const {
  names: [name],
} = takeArguments('example', args => readFlags(args, {}, { least: 1, most: 1 }))
const file = resolve(name)
// A file that asks whether it is the one being run (`src/demo.ts`) reads this.
becomeRunOf(file)

// Left external, a workspace package is loaded by Node, which knows no source
// condition: it would be the last build in `dist`, however stale.
const workspace = [/^@doeixd\//, /^foldkit-/]

await runnerImport(file, {
  root,
  configFile: false,
  resolve: { alias },
  environments: { inline: { resolve: { conditions: inNode, noExternal: workspace } } },
})
