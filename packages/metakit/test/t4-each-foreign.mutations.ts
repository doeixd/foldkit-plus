const tests = ['packages/metakit/test/t4-each-foreign.test.ts']

// A plain `evalNode` has no foreign table: each of these mutations evaluates one term without
// the `evaluate` the reader handed the opaque term.
const evalNodeImport = {
  file: '../src/machineEach.ts',
  find: "import { rowsOver } from './ops/arr.js'",
  replace: "import { rowsOver } from './ops/arr.js'\nimport { evalNode } from './ops/eval.js'",
}

export default [
  {
    name: 'Machine.each drops foreign implementations when stepping the child on a row',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'const next = stepWith(evaluate, transition,',
        replace: 'const next = stepWith((node, env) => evalNode(node, env), transition,',
      },
      evalNodeImport,
    ],
    tests,
  },
  {
    name: "Machine.each treats a refusal of the child's step on the row as no change",
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'if (Node.isRefusal(row)) return row',
        replace: 'if (Node.isRefusal(row)) return null',
      },
    ],
    tests,
  },
]
