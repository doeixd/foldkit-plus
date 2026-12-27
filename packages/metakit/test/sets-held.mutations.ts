/**
 * Mutations for declared sets (`Sets.of(Element)`) across readers:
 * `pnpm mutate packages/metakit/test/sets-held.mutations.ts`
 */
const tests = ['packages/metakit/test/sets-held.test.ts']

export default [
  {
    name: 'readerAst does not unwrap a declared set to its element list',
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: 'if (SchemaAST.isDeclaration(ast)) return readAsList(ast) ?? ast',
        replace: 'if (SchemaAST.isDeclaration(ast)) return ast',
      },
    ],
    tests,
  },
  {
    name: 'setInfoOf does not refuse raw Schema.ReadonlySet or Schema.HashSet',
    edits: [
      {
        file: '../src/pathSchemaLists.ts',
        find: "  if (id === 'effect/schema/ReadonlySet' || id === 'effect/schema/HashSet') {\n    throw new Error(\n",
        replace:
          "  if (false && (id === 'effect/schema/ReadonlySet' || id === 'effect/schema/HashSet')) {\n    throw new Error(\n",
      },
    ],
    tests,
  },
  {
    name: 'canonicalizeSet returns insertion order instead of canonical ascending order',
    edits: [
      {
        file: '../src/nodeOrder.ts',
        find: '  const sorted = sort(listOf(items), compareCanonical)',
        replace: '  const sorted = [...items]',
      },
    ],
    tests,
  },
  {
    name: 'readHeld does not canonicalize a declared Set to an array',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (value instanceof Set) return canonicalSetFrom(value)',
        replace: '  if (false && value instanceof Set) return canonicalSetFrom(value)',
      },
    ],
    tests,
  },
  {
    name: "a declared set's hold does not rebuild a Set when Transition.step writes an array onto a declared or absent set",
    edits: [
      {
        file: '../src/setHeld.ts',
        find: '    const next = Array.isArray(value) ? setFromRows(value) : value',
        replace: '    const next = value',
      },
    ],
    tests,
  },
  {
    name: 'planAt does not unwrap Option around a declared set at the write target',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: '  const opt = optionTargetInner(current)\n  if (Option.isSome(opt)) {\n    return Option.some(HoldPlan.Option({ inner: planAt(opt.value, nextAncestors) }))\n  }',
        replace:
          '  const opt = optionTargetInner(current)\n  if (false && Option.isSome(opt)) {\n    return Option.some(HoldPlan.Option({ inner: planAt(opt.value, nextAncestors) }))\n  }',
      },
    ],
    tests,
  },
  {
    name: 'abstract/fits does not accept a literal array written to a declared set',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "      if (setWrite(info.ast, literal)) return proved('concrete')",
        replace: "      if (false && setWrite(info.ast, literal)) return proved('concrete')",
      },
    ],
    tests,
  },
  {
    name: 'prove/shape does not mark declared set elements distinct',
    edits: [
      {
        file: '../src/prove/shape.ts',
        find: '        current = setListWithChecks(current, set.value.list)\n        distinct = true',
        replace:
          '        current = setListWithChecks(current, set.value.list)\n        distinct = false',
      },
    ],
    tests,
  },
  {
    name: 'prove/witness does not rebuild and decode a set witness through its Schema',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: '        Option.match(Path.setListOf(held), {',
        replace: '        Option.match(Option.none<Path.SetListInfo>(), {',
      },
    ],
    tests,
  },
  {
    name: 'sqlShapes does not unwrap declared sets inside Option via readerAst',
    edits: [
      {
        file: '../src/passes/shape.ts',
        find: 'const presentReader = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>\n  membersDroppingChecks(ast).map(readerAst)',
        replace:
          'const presentReader = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>\n  membersDroppingChecks(ast)',
      },
    ],
    tests,
  },
  {
    name: "a path to a raw set of Effect's is not refused",
    edits: [
      {
        file: '../src/pathReadOf.ts',
        find: 'at < present.length; at++) setInfoOf(readableNames(present[at]!))',
        replace: 'at < 0; at++) setInfoOf(readableNames(present[at]!))',
      },
    ],
    tests,
  },
]
