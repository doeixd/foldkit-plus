/**
 * Every declared obligation and every discharge in the repository, in one
 * report that fails while one is open. A package exports its `evidence`
 * (`@doeixd/metakit/temporal`) from a file named `*.obligations.ts` in its
 * `test` folder; this test imports each and reports all their evidence
 * together. `foldkit-plus laws <file>#report` prints the list for one such file.
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
// By path: the repository root has no `metakit` of its own. Evidence is plain data, so any copy reads it.
import * as Temporal from '../../packages/metakit/src/temporal.js'

const root = join(import.meta.dirname, '..', '..')

/** The `*.obligations.ts` files in the `test` folder of each package and example, in a fixed order. */
const obligationFiles = (): ReadonlyArray<string> =>
  ['packages', 'examples', join('examples', 'foldkit')].flatMap(group =>
    readdirSync(join(root, group), { withFileTypes: true })
      .filter(entry => entry.isDirectory() && existsSync(join(root, group, entry.name, 'test')))
      .flatMap(entry =>
        readdirSync(join(root, group, entry.name, 'test'), { recursive: true })
          .map(String)
          .filter(file => file.endsWith('.obligations.ts'))
          .map(file => join(root, group, entry.name, 'test', file)),
      ),
  )

test('no obligation is open and no decision is refuted, in any package of the repository', async () => {
  const files = obligationFiles()
  const evidence: Array<Temporal.Evidence> = []
  for (const file of files) {
    const loaded: { readonly evidence?: Temporal.Evidence } = await import(/* @vite-ignore */ file)
    expect(loaded.evidence, `${file} exports its evidence`).toBeDefined()
    if (loaded.evidence !== undefined) evidence.push(loaded.evidence)
  }
  const report = Temporal.report(...evidence)

  expect(
    report.open.map(
      ({ owner, obligation, where, why }) =>
        `${owner} ${obligation.name}, declared at ${where}: ${why}`,
    ),
  ).toEqual([])
  expect(
    report.refuted.map(({ owner, name, where }) => `${owner} ${name}, decided at ${where}`),
  ).toEqual([])
  expect(report.ok).toBe(true)

  // An empty glob would pass the lines above: at least the todo app's pairs are in.
  expect(files.some(file => file.includes('todo-app'))).toBe(true)
  expect(report.discharged.some(({ owner }) => owner === 'todo-app')).toBe(true)
}, 120_000)
