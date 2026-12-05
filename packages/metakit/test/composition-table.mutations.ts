/**
 * Mutations for the W2 composition table: each drops one contract in passing.
 * Run with: `pnpm mutate packages/metakit/test/composition-table.mutations.ts`
 */
const tests = ['packages/metakit/test/composition-table.test.ts']

export default [
  {
    name: 'Fn.compose drops the first function where clauses',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: 'whereClauses: [...f.whereClauses, ...gWheres],',
        replace: 'whereClauses: [...gWheres],',
      },
    ],
    tests,
  },
  {
    name: 'Fn.map drops the input return and ensures obligation',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: "obligations: [...f.obligations, ...selfReturnObligation(f, 'map.input')],",
        replace: 'obligations: [...f.obligations],',
      },
    ],
    tests,
  },
  {
    name: 'Fn.contramap drops the parameter Schema obligations',
    edits: [{ file: '../src/fnCombinators.ts', find: '      ...paramObligations,\n', replace: '' }],
    tests,
  },
  {
    name: 'Fn.partial drops ensures',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: 'wrap<EnsuresEnv<Remaining, R>, boolean | null>(substituteEnsuresParams(e.node, fixedNodes)),',
        replace: 'wrap<EnsuresEnv<Remaining, R>, boolean | null>(Node.Lit({ value: true })),',
      },
    ],
    tests,
  },
  {
    name: 'Fn.iterate of two returns the bare identity',
    edits: [
      {
        file: '../src/fnCombinators.ts',
        find: 'if (n === 0) {',
        replace: 'if (n === 0 || n === 2) {',
      },
    ],
    tests,
  },
  {
    name: 'Fn.ifElse drops the then-branch where clauses',
    edits: [{ file: '../src/fnCombinators.ts', find: '      ...guardedTrue,\n', replace: '' }],
    tests,
  },
  {
    name: 'Fn.or drops the left return and ensures obligation',
    edits: [
      {
        file: '../src/fnCombinators.ts',
        find: "      ...(selfReturnObligation(f, 'or.left') as ReadonlyArray<FnObligation<ParamValues<P1 & P2>>>),\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Fn.not drops the input return and ensures obligation',
    edits: [
      {
        file: '../src/fnCombinators.ts',
        find: "obligations: [...f.obligations, ...selfReturnObligation(f, 'not.input')],",
        replace: 'obligations: [...f.obligations],',
      },
    ],
    tests,
  },
  {
    name: 'Operation.derived drops its argument Schemas',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: '      args: orderedSchemas,',
        replace: '      args: orderedSchemas.map(() => Schema.Number),',
      },
      // `Schema` is a type-only import there; without a value the run fails to load (invalid).
      {
        file: '../src/operationDerived.ts',
        find: "import type { Schema } from 'effect'",
        replace: "import { Schema } from 'effect'",
      },
    ],
    tests,
  },
  {
    name: 'Operation.derived ignores the table it is evaluated with',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: 'const result = runChecked(definition, env, { foreign })',
        replace: 'const result = runChecked(definition, env, { foreign: spec.foreign ?? {} })',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived drops the result guard',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'for (const cond of planConditions(returnPlan.value, subBody, GuardSubject.Result(), integer)) {',
        replace:
          'for (const cond of integer === deferredInteger ? [] : planConditions(returnPlan.value, subBody, GuardSubject.Result(), integer)) {',
      },
    ],
    tests,
  },
  {
    name: 'Language.compose drops lowerings',
    edits: [
      {
        file: '../src/language.ts',
        find: 'return make(families, { lowerings: { entries } })\n}\n\n/** The members',
        replace: 'return make(families)\n}\n\n/** The members',
      },
    ],
    tests,
  },
  {
    name: 'Language.restrict drops lowerings',
    edits: [
      {
        file: '../src/language.ts',
        find: 'const defaults = language.lowerings\n  if (defaults === undefined)',
        replace: 'const defaults = language.lowerings\n  if (true)',
      },
    ],
    tests,
  },
  {
    name: 'Machine.each drops foreign in its opaque step',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: '                        evaluate,\n                        transition,',
        replace:
          '                        (node, env) => evalNode(node, env),\n                        transition,',
      },
      {
        file: '../src/machineEach.ts',
        find: "import { rowsOver } from './ops/arr.js'",
        replace:
          "import { rowsOver } from './ops/arr.js'\nimport { evalNode } from './ops/eval.js'",
      },
    ],
    tests,
  },
  {
    name: 'Transition.lift drops ensures',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: 'boolean | null>(movePost(post.node))',
        replace: 'boolean | null>(Node.Lit({ value: true }))',
      },
    ],
    tests,
  },
  {
    name: 'Transition.lift drops the input Schema',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: '    inputSchema: transition.inputSchema,',
        replace: '    inputSchema: Option.none(),',
      },
    ],
    tests,
  },
]
