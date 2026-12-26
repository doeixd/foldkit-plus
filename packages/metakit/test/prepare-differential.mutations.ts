/**
 * Each of the 2026-12-11 Interpreter soundness pass's Highs 1-6 put back in turn:
 * `pnpm mutate packages/metakit/test/prepare-differential.mutations.ts` checks
 * that the generated differential test fails for every one.
 */
const tests = ['packages/metakit/test/prepare-differential.test.ts']

export default [
  {
    name: 'H1: a prepared path skips the held-value boundary',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'const read: CompiledFn = (env, reads) => readSegments(env, segments, reads, forms, rows)',
        replace:
          'const read = (env: unknown) => valueOf(segments.reduce<unknown>((at, s) => (typeof at === "object" && at !== null && Object.hasOwn(at, s) ? Reflect.get(at, s) : null), env))',
      },
    ],
    tests,
  },
  {
    name: 'H2: a prepared long path reads own properties only',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'const read: CompiledFn = (env, reads) => readSegments(env, segments, reads, forms, rows)',
        replace:
          'const read = (env: unknown) => (segments.reduce<unknown>((at, s) => (typeof at === "object" && at !== null && Object.hasOwn(at, s) ? Reflect.get(at, s) : null), env))',
      },
    ],
    tests,
  },
  {
    name: 'H3: a prepared call drops its argument nodes',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: '(values: ReadonlyArray<unknown>, reads: Copying) => applyCallOp(op, values, args, reads)',
        replace: '(values: ReadonlyArray<unknown>, _reads: Copying) => Node.apply(op, values)',
      },
    ],
    tests,
  },
  {
    name: 'H4: a prepared literal keeps -0',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'const resolved = valueOf(value)',
        replace: 'const resolved = value === undefined ? null : value',
      },
    ],
    tests,
  },
  {
    name: 'H4: a prepared opaque result keeps -0',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'return delegated(opaque)',
        replace: 'return (env: unknown) => opaque.run(env, foreign, () => null) ?? null',
      },
    ],
    tests,
  },
  {
    name: "H5: an evidence key ignores a derived operation's dependencies",
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'foreignRunBy(root)',
        replace: 'foreignRunBy(root).filter(op => op.definition !== undefined)',
      },
    ],
    tests,
  },
  {
    name: 'H5: an evidence key ignores what the backend holds',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'runs.every(name => foreignEntry(table, name) !== undefined)',
        replace: 'runs.every(name => name !== "")',
      },
    ],
    tests,
  },
  {
    name: 'H6: readiness calls an owned fold portable',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: "          portable = false\n          if (target._tag !== 'js') {\n            unsupported.push({\n              path: at,\n              kind: 'opaque',\n              detail: `the fold",
        replace:
          "          if (target._tag !== 'js') {\n            unsupported.push({\n              path: at,\n              kind: 'opaque',\n              detail: `the fold",
      },
    ],
    tests,
  },
]
