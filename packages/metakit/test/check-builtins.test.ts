/**
 * Row 243 (H-4): the copy a check makes and the checks that read it call no
 * platform function a caller can replace while a step runs. A proxy's trap
 * runs while a state is read; whatever built-in it swaps (an array method,
 * an iterator, `Object.getPrototypeOf`) must not be one these modules call
 * afterwards. They read arrays by index and call built-ins only through the
 * functions `platform.ts` captured when MetaKit loaded (the rules:
 * `support/builtinGuard.ts`).
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { offences } from './support/builtinGuard.js'

const guarded = [
  'stateCopy.ts',
  'stateCopyForms.ts',
  'stateCopyDecimal.ts',
  'stateCopyNodes.ts',
  'stepCheck.ts',
  'writtenStage.ts',
  'wholeCheck.ts',
  'wholeCheckForms.ts',
  'wholeCheckPath.ts',
  'loweredWritten.ts',
  'loweredWrittenTable.ts',
  'loweredCopy.ts',
  'loweredRules.ts',
  'loweredTable.ts',
  'loweredPlaces.ts',
  'keyedCopy.ts',
  'platform.ts',
]

const source = (file: string): ReadonlyArray<string> =>
  readFileSync(fileURLToPath(new URL(`../src/${file}`, import.meta.url)), 'utf8').split('\n')

describe('the copy and the checks call only built-ins captured at load', () => {
  it.each(guarded)('%s', file => {
    expect(offences(source(file))).toEqual([])
  })

  it('the guard finds each forbidden form, and passes what runs at load', () => {
    const found = (line: string) => offences([line]).length
    expect(
      [
        'const a = keys.find(x => x)',
        '  for (const key of keys) {}',
        '  f(...rest)',
        '  const [a, b] = pair',
        '  xs.forEach(([a, b]) => a)',
        '  Object.getPrototypeOf(x)',
        '  String(x)',
        '  x instanceof Set',
        'const plans = new WeakMap<object, number>()',
        'const each = (x: object) => Object.getPrototypeOf(x)',
      ].map(found),
    ).toEqual([1, 1, 1, 1, 2, 1, 1, 1, 1, 1])
    expect(
      [
        'Option.map(x, f)',
        'const next = Object.getPrototypeOf(new Set().values()).next',
        'export const apply = Reflect.apply',
        'const names = keys.map(f) // at load: the names a host gives',
      ].map(found),
    ).toEqual([0, 0, 0, 0])
  })
})
