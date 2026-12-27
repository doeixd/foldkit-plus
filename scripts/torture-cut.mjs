/**
 * What a torture run that its time limit ended had got through, for the job's
 * summary (`sql-torture` in ci.yml): `node scripts/torture-cut.mjs <log> <file>…`,
 * with what Vitest printed and the files it was given.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { fileURLToPath } from 'node:url'
import { readFlags, takeArguments } from './flags.mjs'

/** A summary that claims neither a pass nor a failure of what did not end. */
export const cutOff = (log, files) => {
  const lines = stripVTControlCharacters(log).split(/\r?\n/)
  // Vitest prints a file's line once the whole file has ended.
  const ended = new Map(
    lines.flatMap(line => {
      const [, path, counts] = /^\s*[✓❯×↓]\s+unit\s+(\S+) \((.*?)\)/.exec(line) ?? []
      return path === undefined ? [] : [[path, counts]]
    }),
  )
  const failed = lines.flatMap(line => /^\s+× (.*?)(?: \d+ms)?$/.exec(line)?.[1] ?? [])
  const list = (title, items) =>
    items.length === 0 ? [] : ['', title, '', ...items.map(item => `- ${item}`)]
  return [
    '**Cut off by the time limit: neither passed nor failed.**',
    ...list(
      'Files that had ended:',
      files.filter(file => ended.has(file)).map(file => `\`${file}\` (${ended.get(file)})`),
    ),
    ...list(
      'Files that had not:',
      files.filter(file => !ended.has(file)).map(file => `\`${file}\``),
    ),
    ...list('Tests that had failed by then, their errors not yet printed:', failed),
  ].join('\n')
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { names } = takeArguments('torture-cut', args =>
    readFlags(args, {}, { least: 1, most: Infinity }),
  )
  const [log, ...files] = names
  console.log(cutOff(readFileSync(log, 'utf8'), files))
}
