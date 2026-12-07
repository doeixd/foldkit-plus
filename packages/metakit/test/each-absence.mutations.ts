const own = 'packages/metakit/test/each-absence.test.ts'
const sweep = 'packages/metakit/test/each-conformance.test.ts'
const tests = [own, sweep]

export default [
  {
    name: 'the lifted input drops the checks of the child input',
    edits: [
      {
        file: '../src/machineEachInput.ts',
        find: 'unsafePreserveChecks: true,',
        replace: 'unsafePreserveChecks: false,',
      },
    ],
    tests,
  },
  {
    name: 'each reads an emitted field on the first row, not the one the key addresses',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'return rowsOver(findFold, listNode, { where: matchesKey,',
        replace: 'return rowsOver(findFold, listNode, { where: Node.Lit({ value: true }),',
      },
    ],
    tests,
  },
  {
    name: 'the child guard is asked of every element, not only the addressed one',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: `    cond: matchesKey,
    then: toElement(transition.when.node),`,
        replace: `    then: matchesKey,
    cond: toElement(transition.when.node),`,
      },
    ],
    // \`any\` holds where one row passes, whatever another refuses, so the guard asked of
    // every row shows in the rows a step reads, which the agreement test counts.
    tests: [...tests, 'packages/metakit/test/each-agreement.test.ts'],
  },
  {
    name: 'an opaque write gives null for a key its body deleted',
    edits: [
      {
        file: '../src/transitionOpaque.ts',
        find: '(): unknown => Absent,',
        replace: '(): unknown => null,',
      },
    ],
    tests,
  },
  {
    name: 'an opaque write gives null for a key its body deleted, outside Machine.each',
    edits: [
      {
        file: '../src/transitionOpaque.ts',
        find: '(): unknown => Absent,',
        replace: '(): unknown => null,',
      },
    ],
    tests: ['packages/metakit/test/transition-conformance.test.ts'],
  },
  {
    name: 'a step writes null onto an absent key',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'if ((value === null || value === Absent) && Option.isNone(readAt(target, state, false))) {',
        replace: 'if (value === Absent && Option.isNone(readAt(target, state, false))) {',
      },
    ],
    tests,
  },
  {
    name: 'a step writes a deletion as null',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'if (value === Absent) return Result.succeed(removeAt(state, target, 0) as State)',
        replace: 'if (value === Absent) return Result.succeed(Path.set(path, state, null))',
      },
    ],
    tests,
  },
  {
    name: 'a patch writes null onto an absent field',
    edits: [
      {
        file: '../src/ops/folds.ts',
        find: 'if (!owned && (value === null || value === Absent)) continue',
        replace: 'if (!owned && value === Absent) continue',
      },
    ],
    tests,
  },
  {
    name: 'a patch writes a deletion as null',
    edits: [
      {
        file: '../src/ops/folds.ts',
        find: '      delete next[field]',
        replace: '      next[field] = null',
      },
    ],
    tests,
  },
]
