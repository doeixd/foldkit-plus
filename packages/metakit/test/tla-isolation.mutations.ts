/**
 * Planted import-leak mutants proving that `import-graph.test.ts` and
 * `entry-closures.test.ts` enforce the Row 299 / W12 item 81 prohibition on
 * importing `tla`, `tla/*`, or `machineToTla` into `packages/metakit/src/` or
 * listing `tla` in `packages/metakit/package.json`.
 *
 * Both censuses read files from disk (outside Vite's transform hook), so each
 * mutant injects the offending source or manifest entry into the census's own
 * reader (matching `transition-algebra-census.mutations.ts`).
 *
 * Run: `pnpm mutate packages/metakit/test/tla-isolation.mutations.ts`
 */
const graphTests = ['packages/metakit/test/import-graph.test.ts']
const closureTests = ['packages/metakit/test/entry-closures.test.ts']

const injectingSrc = (target: string, extra: string) =>
  `for (const [file, source] of loadSources()) {
    const text = source + (file === '${target}' ? ${JSON.stringify(extra)} : '')`

export default [
  {
    name: 'Row 299: dynamic import("tla") leaked into packages/metakit/src/temporalBfs.ts',
    edits: [
      {
        file: './import-graph.test.ts',
        find: '  for (const [file, text] of loadSources()) {',
        replace: `  ${injectingSrc('temporalBfs.ts', "\nconst _leaked = () => import('tla')\n")}`,
      },
    ],
    tests: graphTests,
  },
  {
    name: 'Row 299: static import from "tla/subpath" leaked into packages/metakit/src/temporalBfs.ts',
    edits: [
      {
        file: './import-graph.test.ts',
        find: '  for (const [file, text] of loadSources()) {',
        replace: `  ${injectingSrc('temporalBfs.ts', "\nimport * as _t from 'tla/subpath'\n")}`,
      },
    ],
    tests: graphTests,
  },
  {
    name: 'Row 299: machineToTla imported into packages/metakit/src/temporalBfs.ts',
    edits: [
      {
        file: './import-graph.test.ts',
        find: '  for (const [file, text] of loadSources()) {',
        replace: `  ${injectingSrc('temporalBfs.ts', "\nimport { machineToTla } from '../test/support/machineToTla.js'\n")}`,
      },
    ],
    tests: graphTests,
  },
  {
    name: 'Row 299: tla added to packages/metakit/package.json dependencies',
    edits: [
      {
        file: './entry-closures.test.ts',
        find: '    const deps = Object.keys(manifest[field] ?? {})',
        replace:
          "    const deps = [...Object.keys(manifest[field] ?? {}), ...(field === 'dependencies' ? ['tla'] : [])]",
      },
    ],
    tests: closureTests,
  },
]
