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
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'
import type * as Platform from '../src/platform.js'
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

/** A built-in captured bare when a module loads, which a bundler keeps on a page that never uses it. */
const BARE =
  /^(?:export )?const \w+(?:: \w+)? = (?:Number\.is\w+|Array\.(?:isArray|from|of)|[A-Z]\w+\.prototype(?:\.\w+)?)\b.*$/gm

/** `platform.ts` as a page's bundler builds it. */
const builtPlatform = async (contents: string): Promise<string> => {
  const page = await build({
    stdin: { contents, loader: 'ts' },
    bundle: true,
    minify: true,
    format: 'esm',
    write: false,
  })
  return page.outputFiles[0]!.text
}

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

  it('a page that uses no built-in captured at load keeps none', async () => {
    const files = readdirSync(new URL('../src', import.meta.url), {
      recursive: true,
      encoding: 'utf8',
    }).filter(file => file.endsWith('.ts'))
    expect(files.flatMap(file => source(file).match(BARE) ?? [])).toEqual([])
    // Unexported, nothing of the module is used.
    const unused = source('platform.ts').replace(/^export /gm, '')
    expect((await builtPlatform(unused)).trim()).toBe('')
  })

  it('a page that uses them holds the originals, whatever a caller puts in their place', async () => {
    const text = await builtPlatform(source('platform.ts'))
    const page = (await import(
      `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`
    )) as typeof Platform
    // Made before the swap: their constructors call the methods it replaces.
    const [set, map] = [new Set([1, 2]), new Map([[1, 2]])]
    const probe = () => {
      const [seen, table, marks, facts] = [page.seen(), page.table(), page.marks(), page.facts()]
      const key = {}
      seen.add(1)
      table.set(1, 'a')
      marks.add(key)
      facts.set(key, 'b')
      const kept = [seen.has(1), table.get(1), marks.has(key), facts.get(key)]
      marks.delete(key)
      return [
        ...kept,
        marks.has(key),
        page.isArray([]),
        page.isInteger(1.5),
        page.isSafeInteger(1),
        page.isFiniteNumber(1),
        page.hasOwn({ a: 1 }, 'a'),
        page.codeAt('a', 0),
        page.codePointAt('a', 0),
        page.matches(/a/, 'a'),
        page.setItems(set).length,
        page.mapItems(map)[0]?.[1],
        page.dateTime(new Date(5)),
        page.regExpText(/a/g),
        page.sort([2, 1], (a, b) => a - b)[0],
        page.filled(2, at => at)[1],
        page.listOf([7])[0],
      ]
    }
    const swapped: ReadonlyArray<readonly [owner: object, names: ReadonlyArray<string>]> = [
      [Set.prototype, ['has', 'add', 'values']],
      [Map.prototype, ['get', 'set', 'entries']],
      [WeakSet.prototype, ['has', 'add', 'delete']],
      [WeakMap.prototype, ['get', 'set']],
      [Array.prototype, ['sort', 'toSpliced']],
      [Array, ['isArray', 'from', 'of']],
      [Number, ['isInteger', 'isSafeInteger', 'isFinite']],
      [Object, ['hasOwn']],
      [String.prototype, ['charCodeAt', 'codePointAt']],
      [RegExp.prototype, ['exec', 'source', 'flags']],
      [Date.prototype, ['getTime']],
      [Function.prototype, ['call', 'bind']],
    ]
    const before = probe()
    const originals = swapped.flatMap(([owner, names]) =>
      names.map(name => [owner, name, Object.getOwnPropertyDescriptor(owner, name)!] as const),
    )
    const hostile = {
      configurable: true,
      get: () => () => {
        throw new Error('a replaced built-in ran')
      },
    }
    const define = Object.defineProperty
    let after: ReadonlyArray<unknown> = []
    try {
      for (let at = 0; at < originals.length; at++)
        define(originals[at]![0], originals[at]![1], hostile)
      after = probe()
    } finally {
      for (let at = 0; at < originals.length; at++)
        define(originals[at]![0], originals[at]![1], originals[at]![2])
    }
    expect(before.slice(0, 5)).toEqual([true, 'a', true, 'b', false])
    expect(after).toEqual(before)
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
