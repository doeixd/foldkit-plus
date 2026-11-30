const own = 'packages/metakit/test/each-absence.test.ts'
const sweep = 'packages/metakit/test/each-conformance.test.ts'
const tests = [own, sweep]

export default [
  {
    name: 'the lifted input drops the checks of the child input',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'unsafePreserveChecks: true,',
        replace: 'unsafePreserveChecks: false,',
      },
    ],
    tests,
  },
  {
    name: 'each addresses an element by === instead of Eq.is',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: '): unknown => evalNode(matchesKey, { ...outer, [binder.slot]: item }, foreign)',
        replace: '): unknown => (item as Record<string, unknown>)[key] === outer.input[key]',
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
    then: rewriteStateToEach(transition.when.node, projected, binder, list.segments),`,
        replace: `    then: matchesKey,
    cond: rewriteStateToEach(transition.when.node, projected, binder, list.segments),`,
      },
    ],
    tests,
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
        file: '../src/transitionRun.ts',
        find: 'if (Option.isNone(held) && (value === null || value === Absent)) return',
        replace: 'if (Option.isNone(held) && value === Absent) return',
      },
    ],
    tests,
  },
  {
    name: 'a step writes a deletion as null',
    edits: [
      {
        file: '../src/transitionRun.ts',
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
