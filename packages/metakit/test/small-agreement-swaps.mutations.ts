/**
 * `pnpm mutate packages/metakit/test/small-agreement-swaps.mutations.ts`: a
 * reader that hands a stored form from one operator to the next, which the
 * law over one operator cannot see.
 */
const tests = ['packages/metakit/test/small-agreement-swaps.test.ts']

export default [
  {
    name: 'swap law: only the reference sees the refusal samples',
    edits: [
      {
        file: './support/swapLaw.ts',
        find: 'if (!term.sampled && !sampleRefusal) continue',
        replace: 'if (!term.sampled) continue',
      },
    ],
    tests,
  },
  {
    name: 'swap law: a page hands a stored set on',
    edits: [
      {
        file: '../src/loweredBase.ts',
        find: '  return isSet(value) ? listOfSet(value, sets) : value',
        replace: '  return value',
      },
    ],
    tests,
  },
  {
    name: 'swap law: a page hands a stored Option on',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: '  opened(value, form, shape, detail => {\n    throw new Refusal(',
        replace:
          '  form !== undefined ? value : opened(value, form, shape, detail => {\n    throw new Refusal(',
      },
    ],
    tests,
  },
  {
    name: 'swap law: a set is listed in the order it was filled',
    edits: [
      {
        file: '../src/logicalWalk.ts',
        find: 'return apart ? unsupported(at, MEMBERS_APART) : list',
        replace: 'return apart ? unsupported(at, MEMBERS_APART) : members',
      },
    ],
    tests,
  },
  {
    name: 'swap law: a count takes an array alone',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: 'isList(items) ? items.length',
        replace: 'Array.isArray(items) ? items.length',
      },
    ],
    tests,
  },
]
