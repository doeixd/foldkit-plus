/**
 * Which annotations a reader of MetaKit answers from. Each key read in `src`
 * is frozen with the Schema (`READ` in `schemaFreeze.ts`) or named with why a
 * change of it alters no answer; a read of another key, or by a shape this
 * cannot follow, fails here. The search follows a record only into functions
 * called by their own name: one passed to a method, as in
 * `helpers.read(annotations)`, is passed over, and a key read there is not
 * seen. What the freeze does with each is
 * `schema-taken.test.ts`'s.
 *
 * `pnpm mutate packages/metakit/test/annotation-reads.mutations.ts`.
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { mutatedText } from '../../../scripts/mutation-plugin.mjs'
import { KEYED_ANNOTATION_KEY, SET_ANNOTATION_KEY } from '../src/pathSchemaLists.js'
import { annotationReads, FREE, FROZEN, READ_BY_EFFECT, WHOLE } from './support/annotationReads.js'

const src = fileURLToPath(new URL('../src', import.meta.url))

describe('the annotations read in src', () => {
  it('are each frozen, or named with why they need not be', () => {
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(file =>
      file.endsWith('.ts'),
    )
    const reads = annotationReads(
      new Map(files.map(file => [file.replaceAll('\\', '/'), mutatedText(join(src, file))])),
    )
    expect(reads.unread.map(use => use.replace(/:\d+/, '')).sort()).toEqual(
      Object.keys(WHOLE).sort(),
    )
    expect([...reads.keys.keys()].sort()).toEqual(
      [...FROZEN.filter(key => !READ_BY_EFFECT.includes(key)), ...Object.keys(FREE)].sort(),
    )
  }, 60_000)

  it('and the freeze has the same list', () => {
    const freeze = mutatedText(join(src, 'schemaFreeze.ts'))
    const list = /const READ = \[([^\]]*)\]/.exec(freeze)?.[1] ?? ''
    const named: Readonly<Record<string, string>> = { KEYED_ANNOTATION_KEY, SET_ANNOTATION_KEY }
    const keys = [...list.matchAll(/'([^']+)'|(\w+)/g)].map(
      ([, key, name]) => key ?? named[name ?? ''] ?? `${name}, whose key is not known here`,
    )
    expect(keys.sort()).toEqual([...FROZEN].sort())
  })
})

const shapes: ReadonlyArray<readonly [string, string]> = [
  ['a property', 'x.annotations.k'],
  ['an optional index', "x.annotations?.['k']"],
  ['an index by a constant', "const KEY = 'k' as const; x.annotations![KEY]"],
  ['a cast', "(x.annotations as Row | undefined)?.['k']"],
  ['a key asked for', "'k' in x.annotations"],
  ['a reader of own keys', "ownValue(x.annotations, 'k')"],
  ['a method of Object', "Object.hasOwn(x.annotations, 'k')"],
  ['a record read by its own key', "priorAt(priorAt(x, 'annotations'), 'k')"],
  ['a variable', 'const ann = x.annotations; ann?.k'],
  ['a pattern', 'const { k: mine } = x.annotations'],
  [
    'the rest of a pattern',
    'const { a: _, ...rest } = y; const { ...more } = x.annotations; more.k',
  ],
  ['a pattern of a parameter', 'const f = ({ annotations }: Row) => annotations.k'],
  ['a parameter', 'const f = (ann: unknown) => ann.k; f(x.annotations)'],
  [
    'a key that is a parameter',
    "const f = (ann: Row, key: string) => ann[key]; f(x.annotations, 'k')",
  ],
  [
    'a key that is a parameter, of what holds the record',
    "const f = (of: Held, key: string) => priorAt(of.annotations, key); f(x, 'k')",
  ],
  ['a parameter of one text', "const f = (key: 'k') => x.annotations[key]"],
  ['what a function gives back', 'const f = () => { return x.annotations }; f().k'],
]
const passes: ReadonlyArray<readonly [string, string]> = [
  ['a spread', 'const y = { ...x.annotations }'],
  ['a field', 'const y = { annotations: x.annotations }'],
  ['a question whether it is there', 'x.annotations === undefined'],
  ['a call of Effect', 'schema.annotate(x.annotations)'],
]
const unknown: ReadonlyArray<readonly [string, string]> = [
  ['a key worked out', 'x.annotations[key()]'],
  ['every key', 'Object.keys(x.annotations)'],
  ['a loop', 'for (const key in x.annotations) use(key)'],
  ['a reader of Effect', 'SchemaAST.resolveIdentifier(ast)'],
  ['a list', 'const all = [x.annotations]'],
]
const of = (text: string) => annotationReads(new Map([['a.ts', text]]))

describe('the search', () => {
  it.each(shapes)('reads the key of %s', (_, text) => {
    const { keys, unread } = of(text)
    expect([[...keys.keys()], unread]).toEqual([['k'], []])
  })

  it.each(passes)('passes over %s', (_, text) => {
    const { keys, unread } = of(text)
    expect([keys.size, unread]).toEqual([0, []])
  })

  it.each(unknown)('tells of %s', (_, text) => {
    expect(of(text).unread).toHaveLength(1)
  })

  it('and follows a record into the function of another file', () => {
    const { keys } = annotationReads(
      new Map([
        ['a.ts', "import { f } from './b.js'; f(x.annotations)"],
        ['b.ts', 'export const f = (ann: unknown) => ann.k'],
      ]),
    )
    expect([...keys]).toEqual([['k', new Set(['b.ts'])]])
  })
})
