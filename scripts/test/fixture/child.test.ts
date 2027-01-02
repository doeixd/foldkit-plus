// @vitest-environment node
/** A test that runs a script as a process, from the disk and from a copy: `mutate.test.ts` mutates the script. */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { mutatedText } from '../../mutation-plugin.mjs'

const script = join(import.meta.dirname, 'child.mjs')
const says = (file: string) => spawnSync(process.execPath, [file], { encoding: 'utf8' }).stdout

test('a script run from the disk says yes', () => {
  expect(says(script)).toBe('yes')
})

test('a copy of it says yes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutate-child-'))
  try {
    const copy = join(dir, 'copy.mjs')
    writeFileSync(copy, mutatedText(script))
    expect(says(copy)).toBe('yes')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
