/**
 * Bundles (W4 step A3) and the codec checks they rely on (K26, K27), broken in turn:
 * `pnpm mutate packages/metakit/test/a3-bundle.mutations.ts`.
 */
const tests = ['packages/metakit/test/a3-bundle.test.ts']

export default [
  {
    name: 'a field only some union members have is not nullable',
    edits: [
      {
        file: '../src/bundle.ts',
        find: 'if (SchemaAST.isOptional(ast) || membersOf(ast).some(isNullish)) nullable = true',
        replace: 'if (SchemaAST.isOptional(ast)) nullable = true',
      },
    ],
    tests,
  },
  {
    name: 'a slot skips the check test',
    edits: [
      {
        file: '../src/bundle.ts',
        find: `    return onlyChecks(checks, isIntFilter)
      ? Result.succeed({ path: segments, kind: 'int', nullable })`,
        replace: `    return true
      ? Result.succeed({ path: segments, kind: 'int', nullable })`,
      },
    ],
    tests,
  },
  {
    name: 'slots are left unsorted',
    edits: [
      {
        file: '../src/bundle.ts',
        find: 'return [...found.entries()].sort(([a], [b]) => byCodeUnits(a, b)).map(([, entry]) => entry)',
        replace: 'return [...found.entries()].map(([, entry]) => entry)',
      },
    ],
    tests,
  },
  {
    name: 'a path read through an Option is admitted',
    edits: [
      {
        file: '../src/bundle.ts',
        find: 'if (i < segments.length && Option.isSome(optionInner(at.value))) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'decode does not compare the slots',
    edits: [
      {
        file: '../src/bundle.ts',
        find: 'if (JSON.stringify(checked.slots) !== JSON.stringify(bundle.slots)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'decode does not compare the fingerprint',
    edits: [
      {
        file: '../src/bundle.ts',
        find: 'if (recomputed !== bundle.fingerprint) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'decode does not compare a write',
    edits: [
      {
        file: '../src/bundle.ts',
        find: `            write.kind !== given.kind ||\n            write.nullable !== given.nullable ||\n            write.way !== given.way\n`,
        replace: `            false\n`,
      },
    ],
    tests,
  },
  {
    name: 'a write of another way is stated',
    edits: [
      {
        file: '../src/bundle.ts',
        find: `  if (way !== 'set' && way !== 'add') {`,
        replace: `  if (false) {`,
      },
    ],
    tests,
  },
  {
    name: 'two subterms written alike get two entries',
    edits: [
      {
        file: '../src/bundle.ts',
        find: '            let index = byKey.get(key)',
        replace: '            let index: number | undefined = undefined',
      },
    ],
    tests,
  },
  {
    name: 'decode does not check the table is the canonical one',
    edits: [
      {
        file: '../src/bundle.ts',
        find: `      JSON.stringify(canonicalTable.nodes) !== JSON.stringify(nodes) ||`,
        replace: `      false &&`,
      },
    ],
    tests,
  },
  {
    name: 'a literal counts one node, not two as the codec counts it',
    edits: [
      { file: '../src/bundle.ts', find: 'sizes.push(1 + size)', replace: 'sizes.push(size)' },
    ],
    tests,
  },
  {
    name: 'a shared entry counts once',
    edits: [
      {
        file: '../src/bundle.ts',
        find: 'kids.reduce((sum, kid) => sum + sizes[kid]!, 1),',
        replace: 'kids.length + 1,',
      },
    ],
    tests,
  },
  {
    name: 'the raw bundle keys are not counted',
    edits: [
      {
        file: '../src/bundle.ts',
        find: 'const failed = visit(key, depth) ?? visit(field, depth + 1)',
        replace: 'const failed = visit(field, depth + 1)',
      },
    ],
    tests,
  },
  {
    name: 'decode does not check case labels',
    edits: [
      {
        file: '../src/artifactWire.ts',
        find: '  const problem = caseProblem(on, labels, false)',
        replace: '  const problem: string | undefined = undefined',
      },
    ],
    tests,
  },
  {
    name: 'the codec does not count literal keys (K26)',
    edits: [
      {
        file: '../src/artifactWire.ts',
        find: '        yield* budget.string(key)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the bundle hash omits the reads',
    edits: [
      {
        file: '../src/bundle.ts',
        find: 'return digest(domains.expr, { ...payload, reads: collect(payload), calls: [] })',
        replace: 'return digest(domains.expr, { ...payload, reads: [], calls: [] })',
      },
    ],
    tests,
  },
]
