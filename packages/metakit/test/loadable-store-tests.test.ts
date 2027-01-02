/**
 * No test reads what another run wrote. `loadables()` keeps each module it prints in a folder that
 * outlives the run (`<cacheDir>/metakit-evidence`), by the definition and the versions of what
 * printed it. An application's package stands still between two of its versions. This repository's
 * source does not: a tree that changes what is printed and moves no version was handed the module
 * another tree printed, and a mutation that changes it left its module for the next honest run. So
 * a test names the store it reads: `false` for one of its own, or a folder of this run where the
 * store is what it tests.
 */
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { mutatedText } from '../../../scripts/mutation-plugin.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))

/** The code of `text`: its comments and the strings that end on their line are blanked, since a title or a message may name the call. */
const codeOf = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').replace(/'[^'\n]*'|`[^`\n]*`/g, "''")

/** What each call of `loadables` in `code` is given. */
const givenIn = (code: string): ReadonlyArray<string> =>
  [...code.matchAll(/\bloadables\(([^)]*)\)/g)].map(([, given]) => given!.trim())

/** A call that leaves the store to the default: given nothing, or options that name none. */
const byDefault = (given: string): boolean =>
  given === '' || (/^\{/.test(given) && !/\bstore\b/.test(given))

/** The calls whose options are a variable, each with why it names a store. */
const givenByName: Readonly<Record<string, string>> = {
  'packages/metakit/test/lowering-store-compile.test.ts: pluginOptions':
    'its `viteConfig` takes options whose `store` is required, and each test makes a folder of its own',
}

const calls = execFileSync(
  'git',
  ['grep', '-lF', 'loadables(', '--', '*.ts', '*.mts', '*.tsx', '*.mjs'],
  {
    cwd: root,
    encoding: 'utf8',
  },
)
  .trim()
  .split('\n')
  .filter(file => /(^|\/)test\//.test(file) && !file.endsWith('.mutations.ts'))
  .filter(file => file !== 'packages/metakit/test/loadable-store-tests.test.ts')
  .flatMap(file => givenIn(codeOf(mutatedText(join(root, file)))).map(given => ({ file, given })))

it('every test that prints through loadables() names the store it reads', () => {
  expect(calls.filter(({ given }) => byDefault(given)).map(({ file }) => file)).toEqual([])
  expect(
    calls
      .filter(({ given }) => !given.startsWith('{'))
      .map(({ file, given }) => `${file}: ${given}`),
  ).toEqual(Object.keys(givenByName))
  // The tests this reads today: one that finds none would show nothing.
  expect(calls.length).toBeGreaterThanOrEqual(5)
})
