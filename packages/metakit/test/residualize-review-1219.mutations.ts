/**
 * Mutations proving the 2026-12-19 residualize review's tests catch each fix:
 *   `pnpm mutate packages/metakit/test/residualize-review-1219.mutations.ts`
 */
const tests = ['packages/metakit/test/residualize-review-1219.test.ts']

export default [
  {
    name: 'H1: a partial fold reads an answer it does not hold as a refusal',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: '    open = true\n    return notHeld',
        replace: '    return notHeld',
      },
    ],
    tests,
  },
  {
    name: "H1: countDistinct's lower bound skips a known value that refuses",
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: '    if (Node.isRefusal(key)) return undefined',
        replace: '    if (Node.isRefusal(key)) continue',
      },
    ],
    tests,
    survives:
      'a known value whose distinct key refuses comes only from a value that can refuse, and the bound is read only where it cannot (partialFoldCannotRefuse)',
  },
  {
    name: 'H1: the lower bound skips a known test that refuses',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: '    if (Node.isRefusal(passed)) return undefined',
        replace: '    if (Node.isRefusal(passed)) continue',
      },
    ],
    tests,
    survives:
      'a known test refuses only where its where can refuse, and both readers of the known passes use them only where it cannot (partialFoldCannotRefuse for the bound, cannotRefuse for `the`)',
  },
  {
    name: '`the` is ambiguous over two known passes even where an unknown test may refuse first',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: '    Option.match(rows.where, { onNone: () => true, onSome: cannotRefuse }) &&',
        replace: '    true &&',
      },
    ],
    tests,
  },
  {
    name: '`the` over known passes is never ambiguous before every row is known',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: '    (knownPasses(tests, reader.known)?.length ?? 0) > 1',
        replace: '    false',
      },
    ],
    tests: ['packages/metakit/test/relation-the-distinct.test.ts'],
  },
  {
    name: 'H2: isWhole walks into a value it is already inside',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: '  if (open.has(value)) return false\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H3: a fold source is looked up by its segments alone, without its forms',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: '): Option.Option<unknown> => readPartial(partial, path, reads, true)',
        replace:
          '): Option.Option<unknown> =>\n  lookupPartial(Node.rootOf(partial), path.segments, Option.none(), true, reads)',
      },
    ],
    tests,
  },
  {
    name: "H4: residualize's same term ignores the forms",
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: '    readsAlike(left, right),',
        replace: '    true,',
      },
    ],
    tests,
  },
  {
    name: "H4: the judge's same term ignores the forms",
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: '      readsAlike(left.path, right.path)',
        replace: '      true',
      },
    ],
    tests,
  },
  {
    name: 'H4: two reads with forms are alike whatever the forms',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: '      : a.length === b.length && a.every((form, at) => form === b[at])',
        replace: '      : true',
      },
    ],
    tests,
  },
  {
    name: 'H4: no two reads are ever alike',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: "    if (!Node.$is('Path')(left) || !Node.$is('Path')(right)) return false\n    const [a, b] = [left.forms, right.forms]",
        replace:
          "    if (!Node.$is('Path')(left) || !Node.$is('Path')(right)) return false\n    return false\n    const [a, b] = [left.forms, right.forms]",
      },
    ],
    tests,
  },
  {
    name: 'H5: the list operand is kept only where its residual is a literal',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: "  !Node.$is('Path')(nextArgs[0]!) &&",
        replace: "  Node.$is('Lit')(nextArgs[0]!) &&",
      },
    ],
    tests,
  },
  {
    name: 'H5: the judge keeps the list operand only where it is known',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: '  !(isLeftover(judged[0]) && judged[0].path !== undefined) &&',
        replace: '  !isLeftover(judged[0]) &&',
      },
    ],
    tests: ['packages/metakit/test/lean-judge.differential.test.ts'],
  },
  {
    name: 'L1: the judge reads a path without the read-once walk',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: 'lookupRead(env, path, walk)',
        replace: 'lookupRead(env, path)',
      },
    ],
    tests,
  },
]
