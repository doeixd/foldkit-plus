/** `pnpm mutate packages/metakit/test/enumerate-values.mutations.ts` */
const tests = ['packages/metakit/test/enumerate-values.test.ts']

export default [
  {
    name: 'an optional key is never left out',
    edits: [
      {
        file: '../src/conformanceEnumerate.ts',
        find: 'return absenceOf(type).forms.omitted ? [...held, { value: Option.none(), size: 1 }] : held',
        replace: 'return held',
      },
    ],
    tests,
  },
  {
    name: 'a value costs nothing for an atom other than the plainest, so the order is not by size',
    edits: [
      {
        file: '../src/conformanceEnumerate.ts',
        find: 'return plus(leaf.value.map((each, at) => ({ value: each.value, size: at === 0 ? 0 : 1 })))',
        replace: 'return plus(leaf.value.map(each => ({ value: each.value, size: 0 })))',
      },
    ],
    tests,
  },
  {
    name: 'no Effect Option is given where none is declared',
    edits: [
      {
        file: '../src/conformanceEnumerate.ts',
        find: '  if (!absenceOf(ast).isOption) out.push({ value: Option.some(plain), size: 1 })',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a list holds at most one element',
    edits: [
      {
        file: '../src/conformanceEnumerate.ts',
        find: '      for (let length = 1; length <= budget; length++) {',
        replace: '      for (let length = 1; length <= Math.min(budget, 1); length++) {',
      },
    ],
    tests,
  },
  {
    name: 'a record has entries under its first index signature alone',
    edits: [
      {
        file: '../src/conformanceEnumerate.ts',
        find: 'ast.indexSignatures.flatMap(({ parameter }) => {',
        replace: 'ast.indexSignatures.slice(0, 1).flatMap(({ parameter }) => {',
      },
    ],
    tests,
  },
]
