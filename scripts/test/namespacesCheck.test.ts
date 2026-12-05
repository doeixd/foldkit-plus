// @vitest-environment node
/**
 * `pnpm namespaces:check`: an exported object literal of functions is found,
 * a value that names its type and a literal of data are not. The found
 * shapes are the ones foldkit-guard, foldkit-form and foldkit-entity held
 * before rule 29. A destructured module namespace is found; a member read is not.
 */
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import {
  check,
  destructuredNamespaces,
  namespaceExports,
  namespaceFindings,
  problemsOf,
} from '../namespaces-check.mjs'

test.each([
  ['a namespace re-export', `export * as Collation from './collationMembers.js'`, ['Collation']],
  [
    'a star import exported by name',
    `import * as Behaviors from './behaviors/index.js'\nexport { Behaviors as B }`,
    ['B'],
  ],
  ['a named export of a value', `import { a } from './a.js'\nexport { a }`, []],
  ['a star import kept to the module', `import * as Inner from './inner.js'`, []],
])('namespaceExports reads %s', (_, source, expected) => {
  expect(namespaceExports(source)).toEqual(expected)
})

const destructured = (source: string) =>
  destructuredNamespaces(source, 'file.ts', new Set(['Collation', 'Behaviors'])).map(
    ({ name, line }: { name: string; line: number }) => `${name}:${line}`,
  )

test.each([
  [
    'a named namespace import',
    `import { Collation } from './collation.js'\n\nconst { foldAscii } = Collation`,
    ['Collation:3'],
  ],
  [
    'a star import',
    `import * as RichText from 'r'\nconst { Replicated } = RichText`,
    ['RichText:2'],
  ],
  [
    'an aliased import, inside a function',
    `import { Behaviors as B } from 'm'\nconst f = () => {\n  const { Keys } = B\n}`,
    ['B:3'],
  ],
  [
    'through parentheses and as',
    `import { Behaviors } from 'm'\nconst { Keys } = (Behaviors as typeof Behaviors)`,
    ['Behaviors:2'],
  ],
])('finds %s destructured', (_, source, expected) => {
  expect(destructured(source)).toEqual(expected)
})

test.each([
  ['a member read', `import { Collation } from './c.js'\nconst f = Collation.foldAscii`],
  ['a value import of another name', `import { Blog } from './domain.js'\nconst { Post } = Blog`],
  ['a type-only import', `import type { Collation } from './c.js'\nconst { a } = Collation`],
  ['a local value', `const Collation = { a: 1 }\nconst { a } = Collation`],
  ['a member destructured', `import * as R from 'r'\nconst { a } = R.Inner`],
])('passes %s', (_, source) => {
  expect(destructured(source)).toEqual([])
})

const names = (source: string) =>
  namespaceFindings(source).map(({ name }: { name: string }) => name)

test.each([
  ['an arrow member', `export const Collation = { binary: 1, of: (x: number) => x }`],
  ['a method', `export const Words = { of(schema: unknown) { return schema } }`],
  ['a local function by shorthand', `const always = () => 1\nexport const Condition = { always }`],
  ['a function declaration by name', `function one() {}\nexport const Relation = { one: one }`],
  ['a spread', `const Core = {}\nexport const Form = { ...Core }`],
  ['a lowercase import', `import { me } from './me.js'\nexport const Guards = { me }`],
  ['through as const', `const policy = () => 1\nexport const GuardCheck = { policy } as const`],
  ['through Object.freeze', `export const Held = Object.freeze({ of: (x: number) => x })`],
  ['a local exported by name', `const Laws = { check: () => 1 }\nexport { Laws }`],
  ['a default export', `export default { make: () => 1 }`],
])('finds %s', (_, source) => {
  expect(names(source)).toHaveLength(1)
})

test.each([
  ['data alone', `export const unmapped = Object.freeze({ _tag: 'Unmapped' })`],
  ['a value naming its type', `export const op: Op = { evaluate: (x: number) => x }`],
  ['a value that satisfies a type', `export const t = { apply: () => 1 } satisfies Transform`],
  ['a value asserted to a type', `export const t = { apply: () => 1 } as Transform`],
  [
    'a frozen value with a type argument',
    `export const a = Object.freeze<All>({ rules: () => [] })`,
  ],
  ['an uppercase import', `import { Settled } from 'm'\nexport const Kinds = { Settled }`],
  ['a literal kept to the module', `const Core = { make: () => 1 }\nexport const make = Core.make`],
  ['a namespace re-export', `export * as Guards from './guards.js'`],
])('passes %s', (_, source) => {
  expect(names(source)).toEqual([])
})

test('a finding in neither list, and an entry that matches nothing, are each a problem', () => {
  const found = new Map([
    ['packages/a/src/a.ts:Owed', 3],
    ['packages/a/src/a.ts:New', 9],
  ])
  expect(
    problemsOf(found, {
      allowed: {},
      debt: ['packages/a/src/a.ts:Owed', 'packages/b/src/b.ts:Gone'],
    }),
  ).toEqual([
    'packages/a/src/a.ts:9  New  an exported object literal of functions',
    'packages/b/src/b.ts:Gone  listed in scripts/namespaces-check.mjs, but no longer found: remove the entry',
  ])
})

test('the repository holds no exported object literal of functions beyond its lists', () => {
  expect(check(resolve(import.meta.dirname, '../..')).problems).toEqual([])
}, 120_000)
