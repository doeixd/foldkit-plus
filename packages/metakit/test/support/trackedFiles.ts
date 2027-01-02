/** What a census reads: the package's own files as git lists them. */
import { spawnSync } from 'node:child_process'

/**
 * The TypeScript files git tracks under `folder` of the package, by their path
 * in it: untracked work in flight is not a census's to judge. A tree git does
 * not list (a copy of the package) throws, since a census of no file finds no
 * offence and passes.
 */
export const trackedFiles = (folder: 'src' | 'test'): ReadonlyArray<string> => {
  const listed = spawnSync('git', ['ls-files', folder], {
    cwd: new URL('../../', import.meta.url),
    encoding: 'utf8',
  })
  const files = (listed.stdout ?? '')
    .split(/\r?\n/)
    .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))
    .map(file => file.slice(folder.length + 1))
  if (files.length === 0)
    throw new Error(`git lists no file under ${folder} here: ${listed.stderr}`)
  return files
}
