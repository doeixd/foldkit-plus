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
    name: 'findMatchedElement drops foreign implementations when evaluating child guard',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: `      if (matched !== true) continue
      const guard = evaluate(transition.when.node, {`,
        replace: `      if (matched !== true) continue
      const guard = evalNode(transition.when.node, {`,
      },
      evalNodeImport,
    ],
    tests,
  },
  {
    name: 'rewriteEmitNode drops foreign implementations when evaluating child emit',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: `          onSome: item =>
            evaluate(node, { state: item, input: outer.input, supplied: outer.supplied }),`,
        replace: `          onSome: item =>
            evalNode(node, { state: item, input: outer.input, supplied: outer.supplied }),`,
      },
      evalNodeImport,
    ],
    tests,
  },
  {
    name: 'Machine.each write loop drops foreign implementations when evaluating child guard',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: `                      if (matched !== true) {
                        next.push(item)
                        continue
                      }
                      const guard = evaluate(transition.when.node, {`,
        replace: `                      if (matched !== true) {
                        next.push(item)
                        continue
                      }
                      const guard = evalNode(transition.when.node, {`,
      },
      evalNodeImport,
    ],
    tests,
  },
  {
    name: 'Machine.each write loop drops foreign implementations when calling stepWith',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: `                      const stepped = stepWith(
                        evaluate,`,
        replace: `                      const stepped = stepWith(
                        (node, env) => evalNode(node, env),`,
      },
      evalNodeImport,
    ],
    tests,
  },
  {
    name: 'Machine.each makes the guard opaque wherever a write is nested',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: `    boolean | null
  > = hasRows(transition.when.node)`,
        replace: `    boolean | null
  > = nestedRowsOrPaths`,
      },
    ],
    tests,
  },
  {
    name: 'findMatchedElement treats a refused child guard as no match',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: `      if (Node.isRefusal(guard)) return guard
      if (guard === true) return Option.some(item)`,
        replace: `      if (guard === true) return Option.some(item)`,
      },
    ],
    tests,
  },
  {
    name: 'Machine.each write loop treats a refused child guard as no match',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: `                      if (Node.isRefusal(guard)) return guard
                      if (guard !== true) {`,
        replace: `                      if (guard !== true) {`,
      },
    ],
    tests,
  },
]
