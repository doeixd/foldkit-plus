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
        file: '../src/bundleSlots.ts',
        find: 'if (mayHoldNoValue(ast)) nullable = true',
        replace: 'if (SchemaAST.isOptional(ast)) nullable = true',
      },
    ],
    tests,
  },
  {
    name: 'a slot skips the check test',
    edits: [
      {
        file: '../src/bundleSlots.ts',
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
        file: '../src/bundleSlots.ts',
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
        file: '../src/bundleSlots.ts',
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
        file: '../src/bundleDecode.ts',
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
        file: '../src/bundleDecode.ts',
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
        file: '../src/bundleDecode.ts',
        find: `          if (write.kind !== given.kind || write.way !== given.way) {`,
        replace: `          if (false) {`,
      },
    ],
    tests,
  },
  {
    name: "decode believes a bundle's own absence (row 290 C)",
    edits: [
      {
        file: '../src/bundleDecode.ts',
        find: `          if (!sameAbsence(write.absence, given.absence)) {`,
        replace: `          if (false) {`,
      },
    ],
    tests,
  },
  {
    name: 'decode compares only what a null stores, not the forms (row 290 C)',
    edits: [
      {
        file: '../src/bundleDecode.ts',
        find: `  left.write === right.write &&\n  left.forms.length === right.forms.length &&`,
        replace: `  left.write === right.write &&`,
      },
    ],
    tests,
  },
  {
    name: "a write's absence is not its place's (row 290 A)",
    edits: [
      {
        file: '../src/bundleSlots.ts',
        find: `  return { write: absentWrite, forms: absenceKinds.filter(kind => forms[kind]) }`,
        replace: `  return { write: absentWrite === 'omit' ? 'null' : absentWrite, forms: absenceKinds.filter(kind => forms[kind]) }`,
      },
    ],
    tests,
  },
  {
    name: 'a write of another way is stated',
    edits: [
      {
        file: '../src/bundleSlots.ts',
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
        file: '../src/artifactTable.ts',
        find: '        const known = byKey.get(key)',
        replace: '        const known: number | undefined = undefined',
      },
    ],
    tests,
  },
  {
    name: 'decode does not check the table is the canonical one',
    edits: [
      {
        file: '../src/bundleDecode.ts',
        find: '    if (problem !== undefined) return yield* wireError(problem)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'decode counts no entries against the bound',
    edits: [
      {
        file: '../src/artifactEntry.ts',
        find: '  return size > limits.maxNodes',
        replace: '  return size > Infinity',
      },
    ],
    tests,
  },
  {
    name: 'the raw bundle keys are not counted',
    edits: [
      {
        file: '../src/artifactWire.ts',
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
    name: "a transition bundle's hash leaves out the input interface",
    edits: [
      {
        file: '../src/bundle.ts',
        find: '{ input: bundle.input, supplied: bundle.supplied, state: bundle.state, carried: [] },',
        replace: '{ input: null, supplied: bundle.supplied, state: bundle.state, carried: [] },',
      },
    ],
    tests,
  },
  {
    name: "decoding leaves the bundle's state interface unchecked against the receiver's (#768)",
    edits: [
      {
        file: '../src/bundleDecode.ts',
        find: "      yield* checkInterface(bundle.state, state.ast, '$.state')\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a bundle drops the Schemas a transition carries (#768)',
    edits: [
      {
        file: '../src/bundle.ts',
        find: '      [...writes.refusals, ...carried, ...predicateRefusals(root, transition)],',
        replace: '      [...writes.refusals, ...predicateRefusals(root, transition)],',
      },
    ],
    tests,
  },
]
