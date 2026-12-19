/**
 * `@doeixd/metakit/tooling` guards broken in turn:
 * `pnpm mutate packages/metakit/test/tooling.mutations.ts` checks that a test
 * fails for every one.
 */
const tests = ['packages/metakit/test/tooling.test.ts']

export default [
  {
    name: 'makeIndex allows duplicate declaration ids',
    edits: [
      {
        file: '../src/tooling.ts',
        find: `      if (rawById.has(entry.id)) {
        return yield* Effect.fail(`,
        replace: `      if (false && rawById.has(entry.id)) {
        return yield* Effect.fail(`,
      },
    ],
    tests,
  },
  {
    name: 'diagnostics skips non-portable check (MK003)',
    edits: [
      {
        file: '../src/tooling.ts',
        find: `      if (!info.portable) {
        diags.push({
          code: 'MK003',`,
        replace: `      if (false && !info.portable) {
        diags.push({
          code: 'MK003',`,
      },
    ],
    tests,
  },
  {
    name: 'walkDeps ignores dependency cycles (MK002)',
    survives:
      'W9 Bout 2 removed manual DefinitionEntry.dependsOn; derived edges form a DAG and tooling.test.ts no longer constructs synthetic cycles',
    edits: [
      {
        file: '../src/tooling.ts',
        find: `          if (onStackSet.has(dep)) {
            const idx = onStack.indexOf(dep)
            cycles.push([...onStack.slice(idx), dep])`,
        replace: `          if (false && onStackSet.has(dep)) {
            const idx = onStack.indexOf(dep)
            cycles.push([...onStack.slice(idx), dep])`,
      },
    ],
    tests,
  },
]
