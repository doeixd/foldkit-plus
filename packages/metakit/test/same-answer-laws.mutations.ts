/**
 * Mutations proving the referee's laws and the equality row's ratchet can
 * fail (W12 item 78 (c)): the referee back on Effect's `Equal.equals`, calling
 * two different atoms the same, or dropping a refusal's place must turn the
 * laws red; a second equality planted in `src` must turn the seam map red.
 *
 * Run: `pnpm mutate packages/metakit/test/same-answer-laws.mutations.ts`
 */
const laws = ['packages/metakit/test/same-answer-laws.test.ts']
const seams = ['packages/metakit/test/seams-map.test.ts']
const referee = '../src/ops/sameAnswer.ts'

export default [
  {
    name: 'the referee treats a partial list as its known rows',
    edits: [
      {
        file: referee,
        find: 'if (isPart(value)) return [[], partlyKnown(value, (partial ??= new Map()))]',
        replace: 'if (isPart(value)) return [map(value.toArray(), visit), false]',
      },
    ],
    tests: laws,
  },
  {
    name: 'the referee misses different forms inside held lists',
    edits: [{ file: referee, find: 'filled(length, i => field(rows, i))', replace: 'rows' }],
    tests: laws,
  },
  {
    name: "the referee compares values by Effect's Equal.equals, not the kernel",
    edits: [
      {
        file: referee,
        find: '    : sameValues(left, right)',
        replace:
          '    : Object.is(left, right) || (left === 0 && right === 0) || Equal.equals(left, right)',
      },
      {
        file: referee,
        find: "import { isRefusal, Refusal } from '../node.js'",
        replace: "import { Equal } from 'effect'\nimport { isRefusal, Refusal } from '../node.js'",
      },
    ],
    tests: laws,
  },
  {
    name: 'the referee calls two different atoms the same (text by case)',
    edits: [
      {
        file: referee,
        find: '    : sameValues(left, right)',
        replace:
          "    : sameValues(left, right) ||\n      (typeof left === 'string' && typeof right === 'string' && left.toLowerCase() === right.toLowerCase())",
      },
    ],
    tests: laws,
  },
  {
    name: 'the referee calls every number the same as zero',
    edits: [
      {
        file: referee,
        find: '    : sameValues(left, right)',
        replace:
          "    : sameValues(left, right) || (typeof left === 'number' && typeof right === 'number')",
      },
    ],
    tests: laws,
  },
  {
    name: 'the referee equates a set and its list',
    edits: [
      {
        file: referee,
        find: '    : sameValues(left, right)',
        replace: '    : same(left, right)',
      },
    ],
    tests: laws,
  },
  {
    name: "the referee does not compare a refusal's place",
    edits: [{ file: referee, find: '(!place || left.at === right.at)', replace: 'true' }],
    tests: laws,
  },
  {
    name: 'a kept module keeps an equality of its own (Effect Equal)',
    edits: [
      {
        file: '../src/keptSort.ts',
        find: "import { sameStored } from './storedSame.js'",
        replace:
          "import { Equal } from 'effect'\nimport { sameStored } from './storedSame.js'\nexport const plantedSame = (a: unknown, b: unknown): boolean => Equal.equals(a, b)",
      },
    ],
    tests: seams,
  },
  {
    name: 'a module compares its two parameters by identity, a hand-rolled equality',
    edits: [
      {
        file: '../src/keptSort.ts',
        find: "import { sameStored } from './storedSame.js'",
        replace:
          "import { sameStored } from './storedSame.js'\nexport const plantedSame = (a: unknown, b: unknown): boolean => Object.is(a, b)",
      },
    ],
    tests: seams,
  },
]
