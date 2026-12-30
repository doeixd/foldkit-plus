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
    name: 'H2: turn an unresolved cyclic path into absence',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: 'const settled = settlePathWithFacts(path, activeFacts, sink)',
        replace: 'const settled = Option.some(null)',
      },
    ],
    tests,
  },
  {
    name: 'H2: isWhole walks into a value it is already inside',
    edits: [
      {
        file: '../src/ops/heldWhole.ts',
        find: '  if (open.has(value)) return false\n',
        replace: '',
      },
    ],
    tests,
    survives:
      'without it the walk overflows, and the catch around it gives the same answer, not known whole; the check gives it at once',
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
        file: '../src/ops/nodeView.ts',
        find: 'same: sameTerm,',
        replace: 'same: (left, right) => Node.key(left) === Node.key(right),',
      },
    ],
    tests,
  },
  {
    name: "H4: the judge's same term ignores the forms",
    edits: [
      {
        file: '../src/ops/leftover.ts',
        find: 'sameTerm(left.path, right.path)',
        replace: 'Node.key(left.path) === Node.key(right.path)',
      },
    ],
    tests,
  },
  {
    name: 'H4: two reads with forms are alike whatever the forms',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: 'JSON.stringify(forms)',
        replace: 'forms.terminal',
      },
    ],
    tests,
  },
  {
    name: 'H4: no two reads are ever alike',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: 'termKey(left) === termKey(right)',
        replace: 'false',
      },
    ],
    tests,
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
