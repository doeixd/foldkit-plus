/**
 * A JavaScript refusal names the term the definition holds: each mutation
 * drops the node, skips the origin lookup, or names a neighbouring term.
 * `pnpm mutate packages/metakit/test/js-refusal-node.mutations.ts`.
 */
const test = 'packages/metakit/test/js-refusal-node.test.ts'

export default [
  {
    name: 'refuse names no node',
    edits: [
      {
        file: '../src/compileScope.ts',
        find: '    node: node === undefined ? undefined : originOf(node),\n',
        replace: '    node: undefined,\n',
      },
    ],
    tests: [test],
  },
  {
    name: "refuse names the rewritten node, not the author's",
    edits: [
      {
        file: '../src/compileScope.ts',
        find: '    node: node === undefined ? undefined : originOf(node),\n',
        replace: '    node,\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'a refused call names no node',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: 'return refuse(scope, `the operator ${op.id} has no lowering`, call)',
        replace: 'return refuse(scope, `the operator ${op.id} has no lowering`)',
      },
    ],
    tests: [test],
  },
  {
    name: 'a custom operation names no node',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: 'has no lowering`, call)\n  const unit',
        replace: 'has no lowering`)\n  const unit',
      },
    ],
    tests: [test],
  },
  {
    name: 'an opaque term names no node',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: 'the opaque term ${opaque.name}`, opaque)',
        replace: 'the opaque term ${opaque.name}`)',
      },
    ],
    tests: [test],
  },
  {
    name: 'a keyed-list operand names no node',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: 'return refuse(scope, `${op.id} of a keyed list`, call)',
        replace: 'return refuse(scope, `${op.id} of a keyed list`)',
      },
    ],
    tests: [test],
  },
  {
    name: 'a fold over related rows names no node',
    edits: [
      {
        file: '../src/compileRows.ts',
        find: "Related: () => refuse(scope, 'a fold over related rows', rows),",
        replace: "Related: () => refuse(scope, 'a fold over related rows'),",
      },
    ],
    tests: [test],
  },
  {
    name: 'a write to a declared set names no node',
    edits: [
      {
        file: '../src/compileLower.ts',
        find: "if (at.setDeclared) refuse(atScope, 'a write to a declared set', write.value.node)",
        replace: "if (at.setDeclared) refuse(atScope, 'a write to a declared set')",
      },
      {
        file: '../src/compileLower.ts',
        find: 'held.write(write, refuser(atScope, write.value.node))',
        replace: 'held.write(write, refuser(atScope))',
      },
    ],
    tests: [test],
  },
  {
    name: 'a refusal about a check invents a node',
    edits: [
      {
        file: '../src/compileLower.ts',
        find: "onNone: () => refuse(scope(at), 'a check that has no plain form'),",
        replace:
          "onNone: () => refuse(scope(at), 'a check that has no plain form', transition.when.node),",
      },
    ],
    tests: [test],
  },
]
