/**
 * Diagnostic-code stability and documentation guards broken in turn:
 * `pnpm mutate packages/metakit/test/tooling-diagnostic-codes.mutations.ts`
 * checks that `tooling-diagnostic-codes.test.ts` fails for every one.
 */
const tests = ['packages/metakit/test/tooling-diagnostic-codes.test.ts']

export default [
  {
    name: 'adding an undocumented diagnostic code MK006 to toolingDefinitions.ts is caught',
    edits: [
      {
        file: '../src/toolingDefinitions.ts',
        find: `  readonly code: 'MK001' | 'MK002' | 'MK003' | 'MK004' | 'MK005'`,
        replace: `  readonly code: 'MK001' | 'MK002' | 'MK003' | 'MK004' | 'MK005' | 'MK006'`,
      },
    ],
    tests,
  },
  {
    name: 'removing retired diagnostic code MK001 from toolingDefinitions.ts is caught',
    edits: [
      {
        file: '../src/toolingDefinitions.ts',
        find: `  readonly code: 'MK001' | 'MK002' | 'MK003' | 'MK004' | 'MK005'`,
        replace: `  readonly code: 'MK002' | 'MK003' | 'MK004' | 'MK005'`,
      },
    ],
    tests,
  },
  {
    name: 'changing MK003 emitted severity from warning to error is caught',
    edits: [
      {
        file: '../src/tooling.ts',
        find: `          code: 'MK003',
          severity: 'warning',`,
        replace: `          code: 'MK003',
          severity: 'error',`,
      },
    ],
    tests,
  },
  {
    name: 'changing MK004 emitted severity from error to warning is caught',
    edits: [
      {
        file: '../src/tooling.ts',
        find: `            code: 'MK004',
            severity: 'error',`,
        replace: `            code: 'MK004',
            severity: 'warning',`,
      },
    ],
    tests,
  },
  {
    name: 'changing MK005 emitted severity from warning to error is caught',
    edits: [
      {
        file: '../src/tooling.ts',
        find: `          code: 'MK005',
          severity: 'warning',`,
        replace: `          code: 'MK005',
          severity: 'error',`,
      },
    ],
    tests,
  },
  {
    name: 'renumbering MK002 in tooling.ts is caught',
    edits: [
      {
        file: '../src/tooling.ts',
        find: `          code: 'MK002',`,
        replace: `          code: 'MK009',`,
      },
    ],
    tests,
  },
  {
    name: 'dropping a ### MK005 heading from docs/diagnostic-codes.md is caught',
    edits: [
      {
        file: '../docs/diagnostic-codes.md',
        find: `### MK005`,
        replace: `### MK999`,
      },
    ],
    tests,
  },
  {
    name: 'adding a GitHub issue number to docs/diagnostic-codes.md is caught',
    edits: [
      {
        file: '../docs/diagnostic-codes.md',
        find: `## Next`,
        replace: `## Next (#780)`,
      },
    ],
    tests,
  },
]
