/**
 * Rule 27 (W12 item 41 part c): a reader of a partly known environment
 * reaches no operator module and no table of every operator.
 *   `pnpm mutate packages/metakit/test/operator-facts.mutations.ts`
 *
 * `import-graph.test.ts` reads `src` with `readFileSync`, which the mutation
 * plugin never sees, so each mutation edits the test's own read to append an
 * import to one source file: it proves the test reports the edge.
 */
const tests = ['packages/metakit/test/import-graph.test.ts']
const find =
  '[file, ts.createSourceFile(file, read(file, srcDir), ts.ScriptTarget.Latest)] as const,'
const reading = (appended: string, target: string) =>
  `[file, ts.createSourceFile(file, read(file, srcDir) + (file === '${target}' ? ${JSON.stringify(appended)} : ''), ts.ScriptTarget.Latest)] as const,`

export default [
  {
    name: 'the laws read the calendar range through the time operators',
    edits: [
      {
        file: './import-graph.test.ts',
        find,
        replace: reading("\nimport { EARLIEST_DAY } from './time.js'\n", 'ops/laws.ts'),
      },
    ],
    tests,
  },
  {
    name: 'the kind reader looks operators up in the table of every operator',
    edits: [
      {
        file: './import-graph.test.ts',
        find,
        replace: reading("\nimport { coreOps } from './table.js'\n", 'ops/kind.ts'),
      },
    ],
    tests,
  },
  {
    name: 'partial evaluation reads the gathered table of properties',
    edits: [
      {
        file: './import-graph.test.ts',
        find,
        replace: reading(
          "\nimport { opProperties } from '../opProperties.js'\n",
          'ops/residualize.ts',
        ),
      },
    ],
    tests,
  },
]
