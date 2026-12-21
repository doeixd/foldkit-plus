/**
 * Rows 243 and 244 (H-4, L-1): no module a step runs calls a platform
 * function a caller can replace while the step runs. A proxy's trap runs
 * while a state is read; whatever built-in it swaps (an array method, an
 * iterator, `Object.getPrototypeOf`, a class's `Symbol.hasInstance`) must
 * not be one a step calls afterwards. The modules read arrays by index and
 * call built-ins only through the functions `platform.ts` captured when
 * MetaKit loaded (the rules: `support/builtinGuard.ts`).
 *
 * The guarded modules are found, not listed: every `src` module a step's
 * entry imports for its values, transitively. A module that a step never
 * calls into is an exception, with why.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { type Allowed, allowance, closureOf, importsOf, offences } from './support/builtinGuard.js'

/** Where a step starts: each module a step calls first, with how it gets there. */
const entries: Readonly<Record<string, string>> = {
  'transitionStep.ts':
    "`Transition.step`'s stages: the input, the guard, the writes, the `Written` stage",
  'writtenStage.ts': 'the `Written` stage',
  'stepCheck.ts': 'the check the `Written` stage runs of each owed place',
  'wholeCheck.ts': 'the oracle, and the whole check of the input and supplied values',
  'stateCopy.ts': 'the copy every check makes',
  'copyWalk.ts': 'the walk over plain records and arrays every copy makes',
  'keyedCopy.ts': "the copy of a keyed list, which the list's module registers",
  'loweredWritten.ts': "the lowered step's check",
  'lowered.ts': 'every function a compiled step calls on a page',
  'loweredStructured.ts': 'what a compiled step calls of a structured keyed list',
  'loweredWrittenTable.ts': "the lowered check's reading of a keyed table",
  'keyedParse.ts': "the parse a keyed list's declaration runs, in the oracle's and a step's parse",
  'keyedList.ts':
    'registers the copy of a keyed list (`kindCopiers`), and holds the methods a write and the copy call and the parse its declaration runs',
  'keyRow.ts':
    "the functions a structured key (`Key.by`) carries, which the copy of a keyed list and a write call, reached through the declaration's value, not an import",
  'domain/text.ts': "`Text.schema`'s filter, which Effect's parse runs in a step's check",
  'domain/wellFormed.ts': "`Text.wellFormed`'s and `Id.make`'s filter, which Effect's parse runs",
}

/** A module the closure reaches that no step calls into, and why. */
const exceptions: Readonly<Record<string, string>> = {
  'domain/annotation.ts':
    "the domain's annotation keys and the readers of its metadata, which a filter's definition, a form, the solver and SQL read; no check calls into it",
  'keyedPin.ts':
    "only `Keyed.pinOf` calls it, which evaluation asks to find a fold's row; no copy, check or write does",
}

const source = (file: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/${file}`, import.meta.url)), 'utf8')

/** Every module reached from the entries, but past an exception. */
const guarded = closureOf(Object.keys(entries), Object.keys(exceptions), source)

const allowedIn = allowance(guarded, source)

describe('the modules a step runs call only built-ins captured at load', () => {
  it.each(guarded)('%s', file => {
    expect(offences(source(file), allowedIn(file))).toEqual([])
  })

  it('the closure holds every entry and the keyed table under it, and no exception', () => {
    expect(guarded).toEqual(
      expect.arrayContaining([
        ...Object.keys(entries),
        'keyedTable.ts',
        'keyedTree.ts',
        'keyedIndex.ts',
        'nodeOps.ts',
        'platform.ts',
      ]),
    )
    for (const file of Object.keys(exceptions)) expect(guarded).not.toContain(file)
  })

  it('the guard finds each forbidden form, and passes what runs at load', () => {
    const found = (line: string, allowed?: Allowed) => offences(line, allowed).length
    expect(
      [
        'const a = keys.find(x => x)',
        '  for (const key of keys) {}',
        '  f(...rest)',
        '  const [a, b] = pair',
        '  xs.forEach(([a, b]) => a)',
        '  Object.getPrototypeOf(x)',
        '  String(x)',
        '  x instanceof Refusal',
        'const plans = new WeakMap<object, number>()',
        'const each = (x: object) => Object.getPrototypeOf(x)',
        "  'value' in descriptor",
        '  for (const key in row) {}',
        '  f.call(x, 1)',
        '  pattern.test(text)',
        '  list.at(-1)',
        '  check?.(value)',
        '  known.get(key)',
        '  Refusal.from(x)',
        '  text.charCodeAt(at)',
        '  xs.map(f) // the names a host gives',
        // Row 245 (L-1): the forms the eleventh review found the guard passed.
        '  xs!.map(f)',
        '  rows[0]!.push(x)',
        "  'a,b'.split(',')",
        '  `a`.split(``)',
        "  xs['push'](x)",
        '  xs[method](x)',
        '    .map(f)',
        '  arr.toSorted()',
        '  arr.with(0, 1)',
        '  arr.toSpliced(0, 1)',
        '  text.localeCompare(x)',
        '  text.normalize()',
        '  d.getTime()',
        '  it.next()',
        '  x.toString()',
        '  x.valueOf()',
      ].map(line => found(line)),
      // A global's static counts twice: a capital receiver, and a global namespace.
    ).toEqual([
      1, 1, 1, 1, 2, 2, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
      1, 1, 1, 1, 1,
    ])
    expect(
      [
        "import './x.js'",
        "const m = await import('./x.js')",
        'import { a } from "./x.js"',
        "import type { a } from './x.js'",
      ].map(line => importsOf(line)),
    ).toEqual([
      [{ from: './x.js', names: [] }],
      [{ from: './x.js', names: [] }],
      [{ from: './x.js', names: ['a'] }],
      [],
    ])
    const allowed: Allowed = {
      receivers: new Set(['Option', 'Segment']),
      records: new Set(['known']),
    }
    expect(
      [
        'Option.map(x, f)',
        'const next = Object.getPrototypeOf(new Set().values()).next',
        'export const apply = Reflect.apply',
        'const names = keys.map(f) // at load: the names a host gives',
        '  known.get(key)',
        '  Segment.Key({ key })',
        '  const out = { ...base, [key]: child }',
        '  if (#rows in node) return',
        '  type Each = { [K in keyof T]: T[K] }',
        "  fail('a value held in a list')",
        'const f = (...rest: ReadonlyArray<unknown>) => rest',
        '  const text = `${at.size} in ${where}`',
        '  out.replace(key, row) // frozen method: Keyed.prototype is frozen',
        "  list.toArray() // held list's method: a Keyed's, or a caller's the copy refuses",
      ].map(line => found(line, allowed)),
    ).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  })
})
