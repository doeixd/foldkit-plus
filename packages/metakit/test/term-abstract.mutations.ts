const tests = ['packages/metakit/test/term-abstract.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'abstract presence ignores refusal on a mismatched path',
    '../src/abstract/support.ts',
    "(Node.$is('Path')(node) && Option.isSome(state.fieldOf(node)))",
    "Node.$is('Path')(node)",
  ),
  mutation(
    'abstract reflexivity ignores the read',
    '../src/abstract/opsDecide.ts',
    'Node.sameTerm(a, b)',
    'Node.key(a) === Node.key(b)',
  ),
  mutation(
    'abstract inequality rejects distinct projections',
    '../src/abstract/opsDecide.ts',
    'Node.sameTerm(args[0]!, args[1]!)',
    'Node.key(args[0]!) === Node.key(args[1]!)',
  ),
  mutation(
    'abstract record facts are facts of every projection',
    '../src/abstract/fields.ts',
    'key: scalar ? Node.key(node) : term',
    'key: field !== undefined ? Node.key(node) : term',
  ),
  mutation(
    'abstract scalar aliases lose the field bounds',
    '../src/abstract/fields.ts',
    'key: scalar ? Node.key(node) : term',
    'key: term',
  ),
  mutation(
    'abstract bounds ignore the read of a parent',
    '../src/abstract/fields.ts',
    'for (let i = path.segments.length; i >= 0; i--)',
    'for (let i = path.segments.length; i === path.segments.length; i--)',
  ),
  mutation(
    'abstract replay loses the whole record witness',
    '../src/abstract/replay.ts',
    'state.reads.projections(key)',
    '[]',
  ),
  mutation(
    'abstract count registration loses read forms',
    '../src/abstract/state.ts',
    'this.register(Node.termKey(node), isInt)',
    'this.register(Node.key(node), isInt)',
  ),
  mutation(
    'abstract insert recognizes another read as its base',
    '../src/abstract/lists.ts',
    'Node.sameTerm(otherwise.args[0]!, then)',
    'Node.key(otherwise.args[0]!) === Node.key(then)',
  ),
  mutation(
    'abstract append loses its written receipt',
    '../src/abstract/lists.ts',
    'written?.has(Node.termKey(list))',
    'written?.has(Node.key(list))',
  ),
]
