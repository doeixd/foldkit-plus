const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/edit-front.test.ts'],
})

const front = 'passes/frontDefinition.ts'
const evaluate = 'ops/eval.ts'

export default [
  edit(
    'specialize the entire removal',
    front,
    "if (node._tag !== 'If') return afterSource(node)",
    "if (node._tag === 'Rows') return visit(node)\n    if (node._tag !== 'If') return afterSource(node)",
  ),
  edit(
    'rewrite the no-op arm as a whole read',
    front,
    'if (at === 1) return part',
    'if (at === 1) return visit(part)',
  ),
  edit(
    'skip the insertion condition in a front pass',
    front,
    'if (at === 0) return visit(part)',
    'if (at === 0) return part',
  ),
  edit('omit write operands from the law witness', front, 'terms.push(node)', 'void node'),
  edit(
    'allow a front to turn a term into a storage edit',
    front,
    'changed !== node && listEdit(target, changed, binder)',
    'false',
  ),
  edit(
    'permit a stored opaque callback inside a conditional',
    evaluate,
    'evalRead(taken.arm, env, foreign, reads, opaque, edit)',
    "evalAs('state', taken.arm, env, foreign, reads)",
  ),
  edit(
    'let Match choose a stored list operand in the interpreter',
    evaluate,
    'evalRead(taken.arm, env, foreign, reads, opaque) : taken.value',
    'evalRead(taken.arm, env, foreign, reads, opaque, true) : taken.value',
  ),
  edit(
    'let Match choose a stored list operand on the page',
    'compileNode.ts',
    '            lower(scope, arm, undefined, into),\n            rest,',
    `            lower(scope, arm, 'edit', into),
            rest,`,
  ),
]
