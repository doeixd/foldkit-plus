/**
 * Planted-offence mutations proving `transition-algebra-census.test.ts` catches
 * every bypass of the closed Transition obligation algebra.
 *
 * The census reads `src` with `readFileSync`, which Vite's in-memory mutation
 * plugin never intercepts, so each mutation injects the planted offending source
 * into the census's own `read(...)` for one module (matching `check-identity-boundary.mutations.ts`).
 *
 * Run: `pnpm mutate packages/metakit/test/transition-algebra-census.mutations.ts`
 */
const tests = ['packages/metakit/test/transition-algebra-census.test.ts']
const readAnchor = 'const text = read(file, srcDir)'
const injecting = (target: string, extra: string) =>
  `const text = read(file, srcDir) + (file === '${target}' ? ${JSON.stringify(extra)} : '')`

export default [
  {
    name: 'planted offence: spread into assemble inside machineMakeStates.ts',
    edits: [
      {
        file: './transition-algebra-census.test.ts',
        find: readAnchor,
        replace: injecting(
          'machineMakeStates.ts',
          "\nimport { assemble as _a } from './transitionAssemble.js'\nexport const _bad = (t: any) => _a({ ...t })\n",
        ),
      },
    ],
    tests,
  },
  {
    name: 'planted offence: spread into assemble even inside transitionPreserve.ts',
    edits: [
      {
        file: './transition-algebra-census.test.ts',
        find: readAnchor,
        replace: injecting(
          'transitionPreserve.ts',
          '\nexport const _bad = (t: any) => assemble({ ...t })\n',
        ),
      },
    ],
    tests,
  },
  {
    name: 'planted offence: raw Transition record literal inside machineTypes.ts',
    edits: [
      {
        file: './transition-algebra-census.test.ts',
        find: readAnchor,
        replace: injecting(
          'machineTypes.ts',
          "\nexport const _bad = (x: any) => ({ _tag: 'Transition' as const, stateSchema: x })\n",
        ),
      },
    ],
    tests,
  },
  {
    name: 'planted offence: unauthorized recorded() call inside transitionLift.ts',
    edits: [
      {
        file: './transition-algebra-census.test.ts',
        find: readAnchor,
        replace: injecting(
          'transitionLift.ts',
          "\nimport { recorded as _r } from './transitionRecorded.js'\nexport const _bad = (t: any) => _r({ ...t })\n",
        ),
      },
    ],
    tests,
  },
  {
    name: 'planted offence: unauthorized sealRecorded import inside machineEach.ts',
    edits: [
      {
        file: './transition-algebra-census.test.ts',
        find: readAnchor,
        replace: injecting(
          'machineEach.ts',
          "\nimport { sealRecorded } from './transitionRecorded.js'\nexport const _bad = sealRecorded\n",
        ),
      },
    ],
    tests,
  },
  {
    name: 'planted offence: ad-hoc keeps spread inside machineEach.ts',
    edits: [
      {
        file: './transition-algebra-census.test.ts',
        find: readAnchor,
        replace: injecting(
          'machineEach.ts',
          '\nexport const _bad = (t: any) => ({ keeps: { ...t.keeps, written: null } })\n',
        ),
      },
    ],
    tests,
  },
  {
    name: 'stale allowlist: blessed assembleCaller that no longer calls assemble',
    edits: [
      {
        file: './transition-algebra-census.test.ts',
        find: "  'hostJs.ts': 'JS host builds a fresh transition from a bundle and live Schemas',",
        replace:
          "  'hostJs.ts': 'JS host builds a fresh transition from a bundle and live Schemas',\n  'plain.ts': 'stale entry that never calls assemble',",
      },
    ],
    tests,
  },
]
