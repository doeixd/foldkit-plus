/**
 * What one read of MetaKit takes into an application (`use-budgets.test.ts`),
 * broken in turn: `pnpm mutate packages/metakit/test/use-budgets.mutations.ts`.
 *
 * The Rolldown build reads `dist` through the mutation plugin, so one mutation
 * edits `dist/path.js` (build `packages/metakit` first); esbuild reads `dist`
 * from disk, so the others edit the fixtures the test writes.
 */
const tests = ['packages/metakit/test/use-budgets.test.ts']

export default [
  {
    name: 'a path-only module imports a reader',
    edits: [
      {
        file: '../dist/path.js',
        find: 'import * as Node from "./node.js";',
        replace: 'import * as Node from "./node.js";\nimport { judgeNode } from "./ops/judge.js";',
      },
      {
        file: '../dist/path.js',
        find: 'const ExprTypeId = Symbol.for("metakit/Expr");',
        replace: 'const ExprTypeId = Symbol.for("metakit/Expr" + judgeNode.name);',
      },
    ],
    tests,
  },
  {
    name: 'the path fixture also builds an expression',
    edits: [
      {
        file: './use-budgets.test.ts',
        find: "const pathFixture = `import * as Path from '@doeixd/metakit/path'",
        replace:
          "const pathFixture = `import * as Expr from '@doeixd/metakit/expr'\nimport * as Path from '@doeixd/metakit/path'",
      },
      {
        file: './use-budgets.test.ts',
        find: 'console.log(path.segments)',
        replace: 'console.log(path.segments, Expr.lit(1))',
      },
    ],
    tests,
  },
  {
    name: 'a fixture takes in Effect code no MetaKit module holds',
    edits: [
      {
        file: './use-budgets.test.ts',
        find: "const literalFixture = `import * as Expr from '@doeixd/metakit/expr'",
        replace:
          "const literalFixture = `import { Schema } from 'effect'\nimport * as Expr from '@doeixd/metakit/expr'\nconsole.log(Schema.Struct({ a: Schema.String }))",
      },
    ],
    tests,
  },
  {
    name: 'the root read is taken by subpath',
    edits: [
      {
        file: './use-budgets.test.ts',
        find: "const rootLiteralFixture = `import { Expr } from '@doeixd/metakit'",
        replace: "const rootLiteralFixture = `import * as Expr from '@doeixd/metakit/expr'",
      },
    ],
    tests,
  },
]
