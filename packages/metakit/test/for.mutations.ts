/**
 * Mutations for `For` (`packages/metakit/src/ops/for.ts`, and `forSource.ts` for what it iterates):
 * `pnpm mutate packages/metakit/test/for.mutations.ts`.
 */
const tests = ['packages/metakit/test/for.test.ts']
const foldTests = ['packages/metakit/test/for-fold.test.ts']
const showTests = ['packages/metakit/test/for-show.test.ts']

export default [
  {
    name: 'For.range allows non-integer bounds',
    edits: [
      {
        file: '../src/ops/forSource.ts',
        find: '  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'For.range allows start > end',
    edits: [
      {
        file: '../src/ops/forSource.ts',
        find: '  if (start > end) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'For.range skips K7 bound check',
    edits: [
      {
        file: '../src/ops/forSource.ts',
        find: '  if (length > DEFAULT_LIMITS.maxNodes) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'For.range excludes end bound',
    edits: [
      {
        file: '../src/ops/forSource.ts',
        find: '    for (let value = source.start, index = 0; value <= source.end; value++, index++) {',
        replace:
          '    for (let value = source.start, index = 0; value < source.end; value++, index++) {',
      },
    ],
    tests,
  },
  {
    name: 'For.fields accepts non-struct path',
    edits: [
      {
        file: '../src/ops/forSource.ts',
        find: '  if (!SchemaAST.isObjects(rawAst) || rawAst.indexSignatures.length > 0) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'resolveSource allows Schema.Array or TupleWithRest',
    edits: [
      {
        file: '../src/ops/forSource.ts',
        find: '    if (tupleAst.rest.length > 0) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'expand skips K7 expanded node-count bound',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '  if (count > DEFAULT_LIMITS.maxNodes) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'expand drops origin side-table entry',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '  recordOrigin(root, {',
        replace: '  if (false) recordOrigin(root, {',
      },
    ],
    tests,
  },
  {
    name: 'balanced uses unbalanced right-leaning split instead of midpoint',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '    const middle = from + Math.floor((until - from) / 2)',
        replace: '    const middle = from + 1',
      },
    ],
    tests,
  },
  {
    name: 'For.every returns false on empty source',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: 'balanced(Bool.andOp, true, nodes)',
        replace: 'balanced(Bool.andOp, false, nodes)',
      },
    ],
    tests,
  },
  {
    name: 'For.any returns true on empty source',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: 'balanced(Bool.orOp, false, nodes)',
        replace: 'balanced(Bool.orOp, true, nodes)',
      },
    ],
    tests,
  },
  {
    name: 'For.count swaps 1 and 0 branches',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: 'then: Node.Lit({ value: 1 }),\n            otherwise: Node.Lit({ value: 0 }),',
        replace: 'then: Node.Lit({ value: 0 }),\n            otherwise: Node.Lit({ value: 1 }),',
      },
    ],
    tests,
  },
  {
    name: 'For.sum returns 1 on empty source',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: 'balanced(Num.addOp, 0, nodes)',
        replace: 'balanced(Num.addOp, 1, nodes)',
      },
    ],
    tests,
  },
  {
    name: 'For.first reverses coalesce preference',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: 'balanced(Opt.coalesceOp, null, nodes)',
        replace: 'balanced(Opt.coalesceOp, null, [...nodes].reverse())',
      },
    ],
    tests,
  },
  {
    name: 'a constant table past the node bound runs the body before refusing',
    edits: [
      {
        file: '../src/ops/forSource.ts',
        find: '  if (values.length > DEFAULT_LIMITS.maxNodes) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'For.table accepts an empty name',
    edits: [
      {
        file: '../src/ops/forSource.ts',
        find: "  if (name.trim().length === 0) throw new Error('[metakit] For.table: the name must not be empty')",
        replace: '',
      },
    ],
    tests: foldTests,
  },
  {
    name: 'For.tuple collects past the depth a term may hold',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '        if (nodes.length >= DEFAULT_LIMITS.maxDepth) {',
        replace: '        if (nodes.length > DEFAULT_LIMITS.maxDepth) {',
      },
    ],
    tests: foldTests,
  },
  {
    name: 'For.tuple collects the bodies in reverse',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '        return nodes.reduce<Node.Node>(',
        replace: '        return [...nodes].reverse().reduce<Node.Node>(',
      },
    ],
    tests: foldTests,
  },
  {
    name: 'For.fold accepts a one-sided identity',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: " || identity?.side !== 'both') {",
        replace: ' || identity === undefined) {',
      },
    ],
    tests: foldTests,
  },
  {
    name: 'For.fold over no position gives null, not the identity',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: 'nodes => balanced(op, identity.value, nodes),',
        replace: 'nodes => balanced(op, null, nodes),',
      },
    ],
    tests: foldTests,
  },
  {
    name: 'rewriteReads drops the origin',
    edits: [
      {
        file: '../src/nodePaths.ts',
        find: '    if (note !== undefined && !notes.has(moved)) notes.set(moved, note.moved(visit))\n',
        replace: '',
      },
    ],
    tests: showTests,
  },
  {
    name: 'the printer ignores the notes',
    edits: [
      {
        file: '../src/exprShow.ts',
        find: '    if (note !== undefined) return note.show(current, printer)\n',
        replace: '',
      },
    ],
    tests: showTests,
  },
  {
    name: 'the printer names every fold element alike',
    edits: [
      {
        file: '../src/exprShow.ts',
        find: "names.set(rows.binder, depth === 1 ? 'element' : `element${depth}`)",
        replace: "names.set(rows.binder, 'element')",
      },
    ],
    tests: showTests,
  },
  {
    name: 'the printer keeps counting depth past a fold',
    edits: [
      {
        file: '../src/exprShow.ts',
        find: '        depth--\n',
        replace: '',
      },
    ],
    tests: showTests,
  },
  {
    name: 'the printer never names a difference by the index',
    edits: [
      {
        file: '../src/forOrigin.ts',
        find: '        return named(keyBinding(first.scope[depth]!))',
        replace: '        return Option.none()',
      },
    ],
    tests: showTests,
  },
  {
    name: 'the printer names each depth alike',
    edits: [
      {
        file: '../src/forOrigin.ts',
        find: '  depth === 0 ? binding : `${binding}${depth + 1}`',
        replace: '  binding',
      },
    ],
    tests: showTests,
  },
  {
    name: 'the printer ignores the source of an iteration',
    edits: [
      {
        file: '../src/forOrigin.ts',
        find: '    if (Option.isSome(label) && terms.value.every(other => sameTerm(other, term!))) return label',
        replace: '    if (Option.isSome(label)) return label',
      },
    ],
    tests: showTests,
  },
  {
    name: 'an element read cannot refuse over any list',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: '  holdsAdmittedElements(list) && holdsSafeIntegers(index)',
        replace: '  holdsSafeIntegers(index)',
      },
    ],
    tests: foldTests,
  },
  {
    name: 'an element read cannot refuse at any index',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: '  holdsAdmittedElements(list) && holdsSafeIntegers(index)',
        replace: '  holdsAdmittedElements(list)',
      },
    ],
    tests: foldTests,
  },
  {
    name: 'an element read is judged as any other call',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: "  if (!Node.isForeign(op) && op.id === 'arr.at' && args.length === 2) {",
        replace: '  if (false) {',
      },
    ],
    tests: foldTests,
  },
  {
    name: 'a literal list is taken whatever it holds',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: '    ? Array.isArray(node.value) && admitted(node.value)',
        replace: '    ? Array.isArray(node.value)',
      },
    ],
    tests: foldTests,
  },
  {
    name: 'a rest is not read',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: '            member.elements.every(admitsNoRefusable) &&\n            member.rest.every(admitsNoRefusable),',
        replace: '            member.elements.every(admitsNoRefusable),',
      },
    ],
    tests: foldTests,
  },
  {
    name: 'an index of any number Schema is taken',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: '            isInteger(member) ||',
        replace: '            SchemaAST.isNumber(member) ||',
      },
    ],
    tests: foldTests,
  },
  {
    name: 'a literal index of any number is taken',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: '    ? Number.isSafeInteger(node.value)',
        replace: "    ? typeof node.value === 'number'",
      },
    ],
    tests: foldTests,
  },
]
