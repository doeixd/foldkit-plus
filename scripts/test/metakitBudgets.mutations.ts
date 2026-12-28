/**
 * What one use of MetaKit takes into an application (the `uses` of `metakitBudgets.test.ts`),
 * broken in turn: `pnpm mutate scripts/test/metakitBudgets.mutations.ts`.
 *
 * The package is built into a scratch folder, so a fixture, the package's `tsdown.config.ts` or
 * its source (which `buildPublished` hands the mutation plugin) is what is edited.
 */
import manifest from '../../packages/metakit/package.json' with { type: 'json' }

const tests = ['scripts/test/metakitBudgets.test.ts']
const config = '../../packages/metakit/tsdown.config.ts'
const entries = Object.values(manifest.exports).map(entry => entry['foldkit-plus:source'])

export default [
  {
    name: 'the step fixture also declares a keyed list',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: "import * as Eq from '@doeixd/metakit/eq'\nimport * as Num from '@doeixd/metakit/num'",
        replace:
          "import * as Eq from '@doeixd/metakit/eq'\nimport * as Arr from '@doeixd/metakit/arr'\nimport * as Num from '@doeixd/metakit/num'\nconsole.log(Arr.keyed(Schema.Struct({ id: Schema.String }), each => each.id))",
      },
    ],
    tests,
  },
  {
    // `loadables()` then writes an import of `bool.not` too, and the use keeps `ops/bool`.
    name: "the load fixture's definition also calls bool.not",
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: "  when: ({ state }) => Eq.is(state.status, 'open'),\n  apply: ({ state, input }) => [\n    Transition.set(state.count, Num.add(state.count, input.by)),\n    Transition.set(state.last, input.by),\n  ],\n})\n`",
        replace:
          "  when: ({ state }) => Eq.isNot(state.status, 'shut'),\n  apply: ({ state, input }) => [\n    Transition.set(state.count, Num.add(state.count, input.by)),\n    Transition.set(state.last, input.by),\n  ],\n})\n`",
      },
    ],
    tests,
  },
  {
    name: 'the counter fixture takes the larger of the count and 1',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: 'apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],',
        replace: 'apply: ({ state }) => [Transition.set(state.count, Num.max(state.count, 1))],',
      },
    ],
    tests,
  },
  {
    // An append checks no key, so the use keeps no fold.
    name: 'the cart fixture appends where it inserts',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: 'apply: ({ state, input }) => [Transition.insert(state.items, input)],',
        replace: 'apply: ({ state, input }) => [Transition.append(state.items, input)],',
      },
    ],
    tests,
  },
  {
    name: 'the path fixture also builds an expression',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: "source: `import * as Path from '@doeixd/metakit/path'",
        replace:
          "source: `import * as Expr from '@doeixd/metakit/expr'\nimport * as Path from '@doeixd/metakit/path'\nconsole.log(Expr.lit(1))",
      },
    ],
    tests,
  },
  {
    name: 'a fixture takes in Effect code no MetaKit module holds',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: "source: `import * as Expr from '@doeixd/metakit/expr'\nconsole.log(Expr.lit(1))",
        replace:
          "source: `import { Schema } from 'effect'\nimport * as Expr from '@doeixd/metakit/expr'\nconsole.log(Schema.Struct({ a: Schema.String }))\nconsole.log(Expr.lit(1))",
      },
    ],
    tests,
  },
  {
    name: 'the root read is taken by subpath',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: "const rootLiteral = `import { Expr } from 'pkg'",
        replace: "const rootLiteral = `import * as Expr from '@doeixd/metakit/expr'",
      },
    ],
    tests,
  },
  {
    // Not a ceiling's own number: each is set anew before a push.
    name: 'each use keeps one byte more than its ceiling',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: 'withinCeiling(`${name} in ${bundler}`, kept.bytes, use.ceilings[bundler])',
        replace:
          'withinCeiling(`${name} in ${bundler}`, use.ceilings[bundler] + 1, use.ceilings[bundler])',
      },
    ],
    tests,
  },
  {
    name: 'the path use lists a module it does not keep',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: "      'nodeKey',\n      'nodeOps',\n      'nodeTree',\n      'path',",
        replace:
          "      'nodeKey',\n      'ops/judge',\n      'nodeOps',\n      'nodeTree',\n      'path',",
      },
    ],
    tests,
  },
  {
    name: 'the path fixture reads a Schema',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: "source: `import * as Path from '@doeixd/metakit/path'",
        replace:
          "source: `import { SchemaAST } from 'effect'\nimport * as Path from '@doeixd/metakit/path'\nconsole.log(SchemaAST.isUnion(globalThis.ast))",
      },
    ],
    tests,
  },
  {
    name: 'the step alone also reads a Schema into a check',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: 'console.log(Transition.step(globalThis.definition, { count: 0 }, { by: 1 }))`',
        replace:
          'console.log(Transition.checkOf(globalThis.schema))\nconsole.log(Transition.step(globalThis.definition, { count: 0 }, { by: 1 }))`',
      },
    ],
    tests,
  },
  {
    name: 'the comparison also judges one',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: 'console.log(Expr.eval(Ord.gte(Expr.lit(3), 2), {}))`',
        replace:
          'console.log(Expr.eval(Ord.gte(Expr.lit(3), 2), {}))\nconsole.log(Expr.judge(Expr.lit(true), {}))`',
      },
    ],
    tests,
  },
  {
    name: 'the step also judges one',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: "console.log(Transition.step(Add, { count: 0, last: 0, status: 'open' }, { by: 1 }))`",
        replace:
          "console.log(Transition.step(Add, { count: 0, last: 0, status: 'open' }, { by: 1 }))\nimport * as Expr from '@doeixd/metakit/expr'\nconsole.log(Expr.judge(Expr.lit(true), {}))`",
      },
    ],
    tests,
  },
  {
    name: 'the machine step also judges one',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: 'console.log(Transition.step(counter.transitions.Add, { count: 0 }, { by: 1 }))`',
        replace:
          "console.log(Transition.step(counter.transitions.Add, { count: 0 }, { by: 1 }))\nimport * as Expr from '@doeixd/metakit/expr'\nconsole.log(Expr.judge(Expr.lit(true), {}))`",
      },
    ],
    tests,
  },
  {
    name: 'the judge fixture evaluates where it should judge',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: "console.log(Expr.judge(rule, { person: { role: 'guest' } }))`",
        replace: "console.log(Expr.eval(rule, { person: { role: 'guest' } }))`",
      },
    ],
    tests,
  },
  {
    name: 'the operation fixture also validates its operation',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: 'console.log(double(Expr.lit(2)))`',
        replace: 'console.log(Operation.validate(double)(Expr.lit(2)))`',
      },
    ],
    tests,
  },
  {
    name: 'the operation fixture also judges one',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: 'console.log(double(Expr.lit(2)))`',
        replace: 'console.log(double(Expr.lit(2)))\nconsole.log(Expr.judge(Expr.lit(true), {}))`',
      },
    ],
    tests,
  },
  {
    name: 'Machine.make imports the states lowering itself',
    edits: [
      {
        file: '../../packages/metakit/src/machineMake.ts',
        find: 'import type {\n  OwnSpecs,',
        replace: "import { states } from './machineMakeStates.js'\nimport type {\n  OwnSpecs,",
      },
      {
        file: '../../packages/metakit/src/machineMake.ts',
        find: 'config.states[lowerStates](config, makeOver)',
        replace: 'states(config.states.spec)[lowerStates](config, makeOver)',
      },
    ],
    tests,
  },
  {
    name: 'a transition reads a keyed list runtime eagerly',
    edits: [
      {
        file: '../../packages/metakit/src/transitionAssemble.ts',
        find: "import { variantOf } from './variantWrite.js'",
        replace:
          "import { variantOf } from './variantWrite.js'\nimport { make as eagerKeyed } from './keyedList.js'\nconsole.log(eagerKeyed)",
      },
    ],
    tests,
  },
  {
    name: 'a transition step imports the hold plan compiler eagerly',
    edits: [
      {
        file: '../../packages/metakit/src/transitionStep.ts',
        find: "import { beforeWrite, holdWrite } from './writeHoldRun.js'",
        replace:
          "import { beforeWrite, holdWrite } from './writeHoldRun.js'\nimport { compileHoldPlan as eagerHold } from './writeHoldsOf.js'\nconsole.log(eagerHold)",
      },
    ],
    tests,
  },
  {
    name: 'pathSchema imports the set module eagerly',
    edits: [
      {
        file: '../../packages/metakit/src/pathSchema.ts',
        find: "import { declaredFormsOf } from './absenceShape.js'",
        replace:
          "import { declaredFormsOf } from './absenceShape.js'\nimport { setDeclaration as eagerSet } from './setHeld.js'\nconsole.log(eagerSet)",
      },
    ],
    tests,
  },
  {
    name: 'Arr.keyed imports the codec for its non-scalar branch',
    edits: [
      {
        file: '../../packages/metakit/src/ops/arrKeyed.ts',
        find: "import { declaredFieldOf } from '../fieldSelector.js'",
        replace:
          "import { declaredFieldOf } from '../fieldSelector.js'\nimport { admitted, textEncoder } from '../keyCodec.js'",
      },
      {
        file: '../../packages/metakit/src/ops/arrKeyed.ts',
        find: "const structured = typeof selected === 'string' ? undefined : selected",
        replace:
          "const structured = typeof selected === 'string' ? undefined : selected\n  if (structured !== undefined) console.log(textEncoder(admitted(Schema.make(row.ast))))",
      },
    ],
    tests,
  },
  {
    // c35090273's test at a union holding an `Option` beside other members, which kept Effect's
    // `Schema` and its parser in every page that calls `Path.set` or `Arr.with`.
    name: "the writer's plan tests a union's members by Schema.is",
    edits: [
      {
        file: '../../packages/metakit/src/absenceWrite.ts',
        find: "import { Option, SchemaAST } from 'effect'",
        replace: "import { Option, Schema, SchemaAST } from 'effect'",
      },
      {
        file: '../../packages/metakit/src/absenceWrite.ts',
        find: '  const tests = map(members, typeAdmits)',
        replace: '  const tests = map(members, member => Schema.is(Schema.make(member)))',
      },
    ],
    tests,
  },
  {
    // e65b66f06's runtime: the hold every printed write calls carried the keyed table. The
    // printer's own choice (`unkeyedPlan`) is broken in `lower.mutations.ts`.
    name: 'the plain hold is the keyed one',
    edits: [
      {
        file: '../../packages/metakit/src/lowered.ts',
        find: "export {\n  hold,\n  type FieldPlan,\n  type Plan,\n  type PrintedPlan,\n  type UnkeyedPlan,\n} from './loweredHold.js'",
        replace:
          "export { holdKeyed as hold } from './loweredRows.js'\nexport type { FieldPlan, Plan, PrintedPlan, UnkeyedPlan } from './loweredHold.js'",
      },
    ],
    tests,
  },
  {
    name: 'the package is built linked into its entries',
    edits: [
      {
        file: config,
        find: "  entry: ['src/**/*.ts'],\n  unbundle: true,",
        replace: `  entry: ${JSON.stringify(entries)},\n  unbundle: false,`,
      },
      { file: config, find: '/^\\.\\.?\\//, ', replace: '' },
    ],
    tests,
  },
  {
    // Stands for Expr.show importing the printer of a `For` (W12 item 35).
    name: 'the page that prints a term also builds a For',
    edits: [
      {
        file: './metakitBudgets.test.ts',
        find: "const without = await measure(root, shows(`Arr.every(board, cell => Eq.is(cell, 'x'))`), index)",
        replace:
          "const without = await measure(root, shows(`For.any(board, ({ each }) => Eq.is(each, 'x'))`), index)",
      },
    ],
    tests,
  },
  {
    name: 'every page that evaluates keeps what runs a custom operation',
    edits: [
      {
        file: '../../packages/metakit/src/implementationTable.ts',
        find: "import { create, facts, hasOwn, listOf } from './platform.js'\n",
        replace:
          "import { create, facts, hasOwn, listOf } from './platform.js'\nimport { implementationOf } from './ops/foreignCall.js'\n;(globalThis as { keeps?: unknown }).keeps = implementationOf\n",
      },
    ],
    tests,
  },
]
