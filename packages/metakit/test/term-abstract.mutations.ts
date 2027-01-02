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
    "(Node.$is('Path')(node) && state.reads.of(node).declared)",
    "Node.$is('Path')(node)",
  ),
  mutation(
    'abstract reflexivity ignores the read',
    '../src/abstract/opsDecide.ts',
    'state.sameRead(a, b)',
    'Node.key(a) === Node.key(b)',
  ),
  mutation(
    'abstract inequality rejects distinct projections',
    '../src/abstract/opsDecide.ts',
    'state.sameRead(args[0]!, args[1]!)',
    'Node.key(args[0]!) === Node.key(args[1]!)',
  ),
  {
    // Either guard alone keeps the two reads apart: a field is one a read gives as declared, and a record's facts are its read's.
    name: 'abstract record facts are facts of every projection',
    edits: [
      {
        file: '../src/abstract/fields.ts',
        find: 'Option.exists(declaredAstAt(fields, path.segments), ast => endsAsPlace(path, ast))',
        replace: 'true',
      },
      {
        file: '../src/abstract/fields.ts',
        find: 'key: scalar ? Node.key(node) : term',
        replace: 'key: field !== undefined ? Node.key(node) : term',
      },
    ],
    tests: ['packages/metakit/test/term-abstract.test.ts'],
  },
  mutation(
    'abstract scalar aliases lose the field bounds',
    '../src/abstract/fields.ts',
    'key: scalar ? Node.key(node) : term',
    'key: term',
  ),
  mutation(
    'abstract bounds ignore the read of a parent',
    '../src/abstract/fields.ts',
    'for (let at = path.segments.length; at >= 0; at--)',
    'for (let at = path.segments.length; at === path.segments.length; at--)',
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
    'this.register(this.factKey(node), isInt)',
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
  mutation(
    'abstract reads end at the field table',
    '../src/abstract/fields.ts',
    "return place.kind === 'described' ? Option.some(place.raw) : Option.none()",
    'return Option.none()',
  ),
  mutation(
    'abstract reads of no Schema take every value',
    '../src/abstract/fields.ts',
    '!Option.exists(declaredAstAt(fields, path.segments), readsLogically)',
    'Option.isNone(declaredAstAt(fields, path.segments))',
  ),
  mutation(
    'a Schema-free read is thought to take a bigint literal',
    '../src/logicalSchema.ts',
    "SchemaAST.isLiteral(ast) && typeof ast.literal !== 'bigint'",
    'SchemaAST.isLiteral(ast)',
  ),
  mutation(
    'a Schema-free read is thought to take whatever a list holds',
    '../src/logicalSchema.ts',
    'kept(concat(ast.elements, ast.rest))',
    'kept(NONE)',
  ),
]
