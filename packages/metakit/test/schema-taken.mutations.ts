/** Mutations for `schema-taken.test.ts`: `pnpm mutate packages/metakit/test/schema-taken.mutations.ts`. */

const each = (
  name: string,
  file: string,
  find: string,
  replace: string,
  test = 'schema-taken',
) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: [`packages/metakit/test/${test}.test.ts`],
})

const unchecked = (name: string, term: string) => {
  const file = '../src/readBy.ts'
  return {
    name,
    edits: [
      {
        file,
        find: "import { nodeOf } from './term.js'",
        replace: "import { NodeKey, nodeOf } from './term.js'",
      },
      { file, find: `bind(nodeOf(${term}))`, replace: `bind(${term}[NodeKey])` },
    ],
    tests: ['packages/metakit/test/schema-taken.test.ts'],
  }
}

export default [
  each(
    'a transformation is no part of a Schema',
    'schemaFreeze',
    '  Transformation.prototype,\n',
    '',
  ),
  each('a middleware is no part of a Schema', 'schemaFreeze', '  Middleware.prototype,\n', ''),
  each(
    'the annotations may be of any kind',
    'schemaFreeze',
    'if (as !== TERM) throw refused(where, isNode ? PART : as)',
    'if (as === PART) throw refused(where, as)',
  ),
  each(
    'a part of another copy of Effect is passed over',
    'schemaFreeze',
    'if (as !== TERM) throw refused(where, isNode ? PART : as)',
    '',
  ),
  each(
    'a getter in a part is passed over',
    'schemaFreeze',
    'else if (as !== TERM) throw refused(name, as)',
    'else if (as === NOTES) throw refused(name, as)',
  ),
  each(
    'a Schema refused once is taken the second time',
    'schemaFreeze',
    'whole.delete(walked[at]!)',
    '',
  ),
  each(
    'what a term holds is never asked for again',
    'schemaFreeze',
    'as === DATA ? plain : as === PART ? whole : loose',
    'as === DATA ? plain : whole',
  ),
  each(
    'the identity of a check may be of any kind',
    'schemaFreeze',
    'if (as === NOTES) return includes(READ, key) ? DATA : PROGRAMS',
    'if (as === NOTES) return PROGRAMS',
  ),

  each(
    'an annotation may be a getter',
    'schemaFreeze',
    'else if (as !== TERM) throw refused(name, as)',
    'else if (as === PART) throw refused(name, as)',
  ),
  each('what names a set may be of any kind', 'schemaFreeze', '  SET_ANNOTATION_KEY,\n', ''),
  each(
    'what a filter says of itself in `meta` is held to plain data',
    'schemaFreeze',
    "  '~sentinels',\n",
    "  '~sentinels',\n  'meta',\n",
  ),
  each(
    'data that cannot be fixed is said to be of another copy of Effect',
    'schemaFreeze',
    'isNode ? PART : as)',
    'PART)',
  ),
  each(
    'what a program puts in an annotation is refused',
    'schemaFreeze',
    "return key === 'annotations' && (isNode || includes(ANNOTATED, proto)) ? NOTES : PART",
    'return PART',
  ),
  each(
    'what a reader answers from holds annotations by the name of a key',
    'schemaFreeze',
    '? DATA : PROGRAMS',
    '? PART : PROGRAMS',
  ),
  each(
    'data taken as a part is not asked for as data',
    'schemaFreeze',
    '(as !== DATA && whole.has(value))',
    'whole.has(value)',
  ),
  each(
    'data refused once is taken the second time',
    'schemaFreeze',
    'plain.delete(walked[at]!)',
    '',
  ),
  each(
    'the annotations of a check are the parts of a Schema',
    'schemaFreeze',
    '  SchemaAST.Filter.prototype,\n  SchemaAST.FilterGroup.prototype,\n  SchemaAST.Context.prototype,\n]\n\n/** What the value',
    '  SchemaAST.FilterGroup.prototype,\n  SchemaAST.Context.prototype,\n]\n\n/** What the value',
  ),
  each(
    'assemble asks what is emitted for its own map',
    'transitionAssemble',
    'const emits = Array.from(parts.emits, entry => {',
    'const emits = parts.emits.map(entry => {',
  ),
  each(
    'assemble asks the fields of what is emitted for their own map',
    'transitionAssemble',
    'fields: Array.from(entry.fields, ([name, node]) => [name, node] as const)',
    'fields: entry.fields.map(([name, node]) => [name, node] as const)',
  ),
  each(
    'a copy of a node is built again as one made here',
    'readBy',
    'const node = ownNode(given)',
    'const node = given',
  ),
  unchecked('a copy of a guard is taken', 'terms.when'),
  unchecked('a copy of what is written is taken', 'write.value'),
  each(
    'a default a program gives is refused',
    'schemaFreeze',
    "if (key === 'constructorDefault' && proto === SchemaAST.Context.prototype) return PROGRAMS",
    '',
  ),
  each(
    'the Schema a transition holds may be changed',
    'schemaOwn',
    'owned.set(ast, freeze(own))',
    'owned.set(ast, own)',
  ),
  each(
    'the Schema a transition holds makes nothing',
    'schemaOwn',
    'void [own.make, own.makeEffect, own.makeOption]',
    '',
  ),
  each(
    'a builder asks for its state twice',
    'transitionEntries',
    'const state = ownSchema(config.state as',
    'void config.state\n  const state = ownSchema(config.state as',
  ),
  each(
    'a contract keeps the caller emit Schema',
    'transitionContract',
    'literal, schema: held })',
    'literal, schema })',
  ),
  each(
    'a contract asks again for its guard',
    'transitionContract',
    'closed(toNode(guard(env)),',
    'closed(toNode(config.when!(env)),',
  ),
  each(
    'opaque asks for its body at each step',
    'transitionOpaque',
    '=> run(state, input, supplied)',
    '=> config.run(state, input, supplied)',
  ),
  each(
    'lift reads segments before proving the path is genuine',
    'path',
    'assertPath(path)\n  return path[SegmentsKey]',
    'return path[SegmentsKey]',
  ),
  each(
    'lift asks its path for its segments twice',
    'transitionLift',
    'refuseOption(segments, ast,',
    'refuseOption(Path.segmentsOf(path), ast,',
  ),
  each(
    'lift asks its path for its Schema twice',
    'transitionLift',
    'refuseOption(segments, ast,',
    'refuseOption(segments, Path.astOf(path),',
  ),
  each(
    'assemble asks its write for its value again',
    'transitionReassemble',
    '      writes: taken,\n',
    '      writes: parts.writes,\n',
  ),
  each(
    'what the program put in an annotation is frozen',
    'schemaFreeze',
    ' || held === PROGRAMS',
    '',
  ),
  each(
    'a spread of an AST is taken',
    'schemaFreeze',
    'if (isNode ? node === undefined : !isPart(value)) {',
    'if (node === undefined && !isPart(value)) {',
  ),
  each(
    'what is no AST is taken',
    'schemaFreeze',
    "if (!claimsEffectAst(ast)) throw refused('ast', PART)",
    '',
  ),
  each(
    'the prototype of the Schema a transition holds may be changed',
    'schemaOwn',
    'freeze((own as unknown as { readonly prototype: object }).prototype)',
    '',
  ),
  each(
    'lift asks its path for its forms again',
    'transitionLift',
    'const outer = { segments, forms }',
    'const outer = { segments, forms: Path.nodeOf(path).forms }',
  ),
  each(
    'opaque asks a list for its own map of what is written',
    'transitionOpaque',
    'Array.from(config.writes(env)).map(',
    'config.writes(env).map(',
  ),
  each(
    'opaque asks a list for its own map of what is read',
    'transitionOpaque',
    'Array.from(config.reads(env), path => snapshotStrings(Path.segmentsOf(path)))',
    'config.reads(env).map(path => snapshotStrings(Path.segmentsOf(path)))',
  ),
  each(
    'opaque reads what is read by index alone',
    'transitionOpaque',
    'Array.from(config.reads(env), path',
    'Array.from(config.reads(env).slice?.() ?? [], path',
  ),
  each(
    'assemble reads what is emitted by index alone',
    'transitionAssemble',
    'Array.from(parts.emits, entry =>',
    'Array.from(parts.emits.slice?.() ?? [], entry =>',
  ),
  each(
    'assemble leaves out a part of a write that is inherited',
    'transitionReassemble',
    '    writes,\n    ({',
    '    Array.from(writes, write => ({ ...write })),\n    ({',
  ),
  each(
    'the AST of an operand of an operation is not frozen',
    'schemaOwn',
    '  frozen(schema)\n',
    '',
  ),
  each(
    'another AST may be put on an operand of an operation',
    'schemaOwn',
    "    define(schema, 'ast', {",
    "    void ((..._: ReadonlyArray<unknown>) => {})(schema, 'ast', {",
  ),
  each(
    'the arguments of an operation are read by their positions',
    'operationDefine',
    'isArray(given) ? listOf(given) : Array.from(given)',
    'listOf(given)',
  ),
]
