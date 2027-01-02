/**
 * `pnpm mutate packages/metakit/test/type-admits.mutations.ts`: each breaks
 * one way `typeAdmits` reads a node as Effect's parser does.
 */
const tests = ['packages/metakit/test/type-admits.test.ts']
const file = '../src/typeAdmits.ts'

export default [
  {
    name: 'a Void takes only an undefined',
    edits: [
      {
        file,
        find: "    case 'Void':\n      return true",
        replace: "    case 'Void':\n      return false",
      },
    ],
    tests,
  },
  {
    name: 'a union asks a member after the one that settles it',
    edits: [{ file, find: "mode === 'oneOf' ? 2 : 1", replace: "mode === 'oneOf' ? 2 : 0" }],
    tests,
  },
  {
    name: 'a filter is not run',
    edits: [
      {
        file,
        find: '  nodeAdmits(ast, value, other) && (ast.checks === undefined || checksPass(ast.checks, ast, value))',
        replace: '  nodeAdmits(ast, value, other)',
      },
    ],
    tests,
  },
  {
    name: "a filter group's checks are not run",
    edits: [
      {
        file,
        find: '        return !checksPass(check.checks, ast, value)',
        replace: '        return false',
      },
    ],
    tests,
  },
  {
    name: 'a declaration admits whatever its parse answers',
    edits: [
      {
        file,
        find: 'return Exit.isSuccess(result)',
        replace: 'return true',
      },
    ],
    tests,
  },
  {
    name: 'an absent optional field refuses',
    edits: [
      {
        file,
        find: '      : !SchemaAST.isOptional(property.type),',
        replace: '      : true,',
      },
    ],
    tests,
  },
  {
    name: 'a field named on Object.prototype is read where it is inherited',
    edits: [
      {
        file,
        find: '(inChain(record, name) && !includes(inherited,',
        replace: '(inChain(record, name) && !includes([],',
      },
    ],
    tests,
  },
  {
    name: 'a struct admits a list',
    edits: [
      {
        file,
        find: "  if (typeof value !== 'object' || value === null || isArray(value)) return false",
        replace: "  if (typeof value !== 'object' || value === null) return false",
      },
    ],
    tests,
  },
  {
    name: 'a list longer than its elements is admitted where it has no rest',
    edits: [
      {
        file,
        find: '  if (ast.rest.length === 0 && length > leading) return false\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the tail after a rest is read by the rest',
    edits: [
      {
        file,
        find: '    if (at >= tailFrom) return ast.rest[at - tailFrom + 1]!\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a oneOf union admits a value two members admit',
    edits: [
      {
        file,
        find: '      return admitted === 1\n',
        replace: '      return admitted > 0\n',
      },
    ],
    tests,
  },
  {
    name: 'a template literal is not refused where the test is made',
    edits: [
      {
        file,
        find: "  if (SchemaAST.isTemplateLiteral(ast)) return unread('a template literal')\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'an index signature is not refused where the test is made',
    edits: [
      {
        file,
        find: "  if (ast.indexSignatures.length > 0) unread('an index signature')\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a parse that has not answered is a no',
    edits: [
      {
        file,
        find: ' && unanswered.has(thrown)) throw thrown',
        replace: ' && false) throw thrown',
      },
    ],
    tests,
  },
  {
    name: 'a keyed list answers later',
    edits: [
      {
        file: '../src/keyedParse.ts',
        find: 'Effect.flatMapEager(decodeRows',
        replace: 'Effect.flatMap(decodeRows',
      },
    ],
    tests,
  },
  {
    name: 'any text is a template literal',
    edits: [{ file, find: '&& indexKeys({ [value]: true }, ast).length === 1', replace: '' }],
    tests,
  },
  {
    name: 'the values of a dictionary are not asked',
    edits: [{ file, find: 'key => !admits(type,', replace: 'key => false && !admits(type,' }],
    tests,
  },
  {
    name: 'a member is read on its encoded side',
    edits: [{ file, find: '  const type = SchemaAST.toType(ast)', replace: '  const type = ast' }],
    tests,
    survives:
      "every node a Schema builds is read on its type side already; `toType`, which `Schema.is` runs first, only drops the encoding chain this reader never follows, and the corpus's flipped codec and encoded union read the same either way. It stays so the reader asks of the AST Effect's parser asks of.",
  },
]
