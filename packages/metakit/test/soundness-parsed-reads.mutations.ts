/**
 * A rule read through a node the parser projects is neither assumed nor proved
 * (#758): each mutation lets one way of projecting through, or lets one reader
 * prove past such a rule.
 * `pnpm mutate packages/metakit/test/soundness-parsed-reads.mutations.ts`.
 */
const test = 'packages/metakit/test/soundness-parsed-reads.test.ts'

export default [
  {
    name: 'a declared field is read by the signatures its key falls under',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: '        ? [field.type]\n',
        replace: '        ? signatures.map(({ type }) => type)\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'a key is read by the plain string signatures alone',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: '    const signatures = signaturesOf(node, head)\n',
        replace: '    const signatures = node.indexSignatures.filter(isPlainStringIndex)\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'a key is read by the first signature it falls under',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: 'signatures.slice(-1)',
        replace: 'signatures.slice(0, 1)',
      },
    ],
    tests: [test],
  },
  {
    name: 'a small step is proved by a key read by the first signature it falls under',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: 'signatures.slice(-1)',
        replace: 'signatures.slice(0, 1)',
      },
    ],
    tests: ['packages/metakit/test/small-agreement.test.ts'],
  },
  {
    name: 'a small step is proved by a key read by the plain string signatures alone',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: '    const signatures = signaturesOf(node, head)\n',
        replace: '    const signatures = node.indexSignatures.filter(isPlainStringIndex)\n',
      },
    ],
    tests: ['packages/metakit/test/small-agreement.test.ts'],
  },
  {
    name: 'a projected-read entry does not carry the path it reads',
    edits: [
      {
        file: '../src/exprRules.ts',
        find: '          reads: read,\n',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'every rule is kept, whatever it reads',
    edits: [
      {
        file: '../src/exprRules.ts',
        find: '    Option.match(projectedRead(root, node), {',
        replace: '    Option.match(Option.none(), {',
      },
    ],
    tests: [test],
  },
  {
    name: 'a union with no tag known reads as its last member, which declares the field',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: '    () => union.types.filter(member => !isNullish(member)),',
        replace: '    () => union.types.filter(member => !isNullish(member)).slice(-1),',
      },
    ],
    tests: [test],
  },
  {
    name: 'a known tag does not narrow a union to its member',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: 'allLeaves(membersOf(node, known(at)), member =>',
        replace: 'allLeaves(membersOf(node, Option.none()), member =>',
      },
    ],
    tests: [test],
  },
  {
    name: 'a tag narrows its union whatever its value',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: 'variants.filter(variant => variant.tag === value)',
        replace: 'variants.filter(variant => variant.tag !== value)',
      },
    ],
    tests: [test],
  },
  {
    name: 'an and knows no tag its earlier arguments test',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: "    ['bool.and', tagTest],\n",
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'a conditional’s branch knows no tag its condition tests',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: '[then, knowing(tags, [tagTest(cond)])]',
        replace: '[then, tags]',
      },
    ],
    tests: [test],
  },
  {
    name: 'a match’s arm knows no tag',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: "Node.$is('Path')(on) ? knowing(tags, [tagAt(on, value)]) : tags",
        replace: 'tags',
      },
    ],
    tests: [test],
  },
  {
    name: 'a declaration is read as its stored value',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: '  if (SchemaAST.isDeclaration(node)) return Option.none()\n  const [head, ...rest] = segments',
        replace: '  const [head, ...rest] = segments',
      },
    ],
    tests: [test],
  },
  {
    name: 'a struct read whole keeps everything storage holds',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: '      node.indexSignatures.some(isPlainStringIndex) &&\n',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'a count reads its list whole',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: "const SHAPE_ONLY = new Set(['null.isNull', 'arr.count', 'arr.isEmpty'])",
        replace: "const SHAPE_ONLY = new Set(['null.isNull', 'arr.isEmpty'])",
      },
    ],
    tests: [test],
  },
  {
    name: 'a fold’s element reads are not followed through its list',
    edits: [
      {
        file: '../src/parsedReads.ts',
        find: '        if (Option.isSome(elements)) scope.set(rows.binder, elements.value)\n',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'the checker fits a write under a parsed-only rule',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '    if (Expr.isProjectedRead(check) && Path.isPrefix(written, [...root, ...check.at])) {',
        replace: '    if (false) {',
      },
    ],
    tests: [test],
  },
  {
    name: 'a state whose rules are all parsed-only asks no atomic write',
    edits: [
      {
        file: '../src/temporalObligations.ts',
        find: 'exact.rules.length > 0 || exact.unread.some(Expr.isProjectedRead)',
        replace: 'exact.rules.length > 0',
      },
    ],
    tests: [test],
  },
]
