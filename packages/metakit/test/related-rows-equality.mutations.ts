/**
 * What `related-rows-equality.test.ts` holds: related rows are no part of a
 * value, and no set loses a member's.
 * `pnpm mutate packages/metakit/test/related-rows-equality.mutations.ts`
 */
const tests = ['packages/metakit/test/related-rows-equality.test.ts']

export default [
  {
    name: 'the screen of a literal lets a set through whose list it did not make',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: 'new Set(), equalityScalar, () => true)',
        replace: 'new Set(), equalityScalar, () => false)',
      },
    ],
    tests,
  },
  {
    name: 'a Match walks its whole target, and refuses a record for a set in it',
    edits: [
      {
        file: '../src/ops/matchArm.ts',
        find: "  const held = typeof target === 'string' ? Node.wellFormed(target) : target",
        replace:
          '  const held = Node.textIdentity(target)\n  if (Node.isRefusal(held)) return { value: held }',
      },
    ],
    tests,
  },
  {
    name: 'a Match compares text as it was given',
    edits: [
      {
        file: '../src/ops/matchArm.ts',
        find: "  const held = typeof target === 'string' ? Node.wellFormed(target) : target",
        replace: '  const held = target',
      },
    ],
    tests,
  },
  {
    name: 'a page compares the text of a Match as it was given',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: "  return typeof target === 'string' ? wellFormed(target) : target",
        replace: '  return target',
      },
    ],
    tests,
  },
  {
    name: 'a set read with no Schema keeps one of two members and its related rows',
    edits: [
      {
        file: '../src/logicalWalk.ts',
        find: 'return apart ? unsupported(at, MEMBERS_APART) : list',
        replace: 'return list',
      },
    ],
    tests: ['packages/metakit/test/related-rows-equality.test.ts'],
  },
  {
    name: 'a member with rows beside one without is no loss',
    edits: [
      {
        file: '../src/nodeOrder.ts',
        find: '  if (symbols.length !== ownSymbols(b).length) return NaN',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'different symbol membership is not compared',
    edits: [
      {
        file: '../src/nodeOrder.ts',
        find: '    if (!hasOwn(b, name)) return NaN',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'members are not looked into for rows',
    edits: [
      {
        file: '../src/nodeOrder.ts',
        find: 'compareWithin(x.held[at], y.held[at], within, fields)',
        replace:
          'compareWithin(x.held[at], y.held[at], within, fields === sameSymbols ? undefined : fields)',
      },
    ],
    tests,
  },
  {
    name: 'the copy evaluation reads loses the rows',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '            Object.defineProperty(out, s, Object.getOwnPropertyDescriptor(value, s)!)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the copy a page reads loses the rows',
    edits: [
      {
        file: '../src/loweredSets.ts',
        find: '    put(out, s, (value as Record<symbol, unknown>)[s])',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the screen of evaluation lets such a set by',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: 'isSet && within?.held === true && apart(rows)',
        replace: 'false && isSet && within?.held === true && apart(rows)',
      },
    ],
    tests,
  },
  {
    name: 'the screen of a page lets such a set by',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: 'isSet && parts.member?.held === true && within.sets?.apart(value) === true',
        replace:
          'false && isSet && parts.member?.held === true && within.sets?.apart(value) === true',
      },
    ],
    tests,
  },
  {
    name: 'stored equality drops related rows',
    edits: [
      {
        file: '../src/storedSame.ts',
        find: 'const keys = Reflect.ownKeys(x)',
        replace: 'const keys = Object.keys(x)',
      },
    ],
    tests,
  },
]
