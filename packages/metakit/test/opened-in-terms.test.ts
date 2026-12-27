/**
 * Every place where an operator or a reader of a term opens a stored form
 * itself: an `Option` a read left inside a value it gave. A read should give a
 * value as its Schema says, to every depth, and then there is nothing left to
 * open. Until it does, the places are counted, so a new one is a decision and
 * the list is what is left to do.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const src = fileURLToPath(new URL('../src/', import.meta.url))
const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map(name => name.replaceAll('\\', '/'))
  .filter(name => name.endsWith('.ts'))
const textOf = (name: string): string => readFileSync(join(src, name), 'utf8')

const importsOf = (text: string): string =>
  [...text.matchAll(/^import [^;]*?from '[^']+'/gms)].map(([statement]) => statement).join('\n')

/** How often each file that imports `name` uses it. */
const usesOf = (name: string): Readonly<Record<string, number>> => {
  const named = new RegExp(`\\b${name}\\b`, 'g')
  return Object.fromEntries(
    files.flatMap(file => {
      const text = textOf(file)
      const imported = importsOf(text).match(named)?.length ?? 0
      return imported === 0 ? [] : [[file, (text.match(named)?.length ?? 0) - imported]]
    }),
  )
}

describe('a stored form opened inside a term', () => {
  it('an Option, in these places', () => {
    expect(usesOf('openedInTerm')).toEqual({
      'graph/readiness.ts': 3,
      'ops/admitted.ts': 1,
      'ops/folds.ts': 1,
      'ops/heldWhole.ts': 1,
      'ops/kind.ts': 1,
      'ops/partialRows.ts': 1,
      'ops/rows.ts': 1,
      'ops/waits.ts': 1,
      'sqlStatements.ts': 1,
    })
  })

  it('an Option, a Set and a text, in these', () => {
    expect(usesOf('readHeld')).toEqual({
      'ops/arrOps.ts': 2,
      'ops/eval.ts': 1,
    })
  })

  it('no operator opens one under the name writes and checks use', () => {
    const operators = files.filter(file => file.startsWith('ops/') || file === 'graph/readiness.ts')
    expect(operators.length).toBeGreaterThan(20)
    expect(
      operators.filter(file => /\breadable\b/.test(importsOf(textOf(file)))),
      'import openedInTerm, and count it above',
    ).toEqual([])
    expect(operators.filter(file => /\bPath\.readable\(/.test(textOf(file)))).toEqual([])
  })
})
