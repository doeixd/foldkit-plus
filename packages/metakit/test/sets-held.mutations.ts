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
        find: '    const set = setInfoOf(ast)\n    return set === undefined ? ast : set.list',
        replace: '    const set = setInfoOf(ast)\n    return set === undefined ? ast : ast',
      },
    ],
    tests,
  },
  {
    name: 'setInfoOf does not refuse raw Schema.ReadonlySet or Schema.HashSet',
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: "  if (id === 'effect/schema/ReadonlySet' || id === 'effect/schema/HashSet') {\n    throw new Error(`[metakit] Schema.${id.slice(14)}: use Sets.of`)\n  }",
        replace:
          "  if (false && (id === 'effect/schema/ReadonlySet' || id === 'effect/schema/HashSet')) {\n    throw new Error(`[metakit] Schema.${id.slice(14)}: use Sets.of`)\n  }",
      },
    ],
    tests,
  },
  {
    name: 'canonicalizeSet returns insertion order instead of canonical ascending order',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  const sorted = [...items].sort(compareCanonical)',
        replace: '  const sorted = [...items]',
      },
    ],
    tests,
  },
  {
    name: 'Path.set does not rebuild a declared set from an array',
    edits: [
      {
        file: '../src/path.ts',
        find: "  if (path.node.set !== undefined) {\n    // cast: a write at a place copies `env`'s own shape with one value replaced\n    return path.node.set.write(path.segments, env, value, option) as Env\n  }",
        replace:
          '  if (false && path.node.set !== undefined) {\n    return path.node.set.write(path.segments, env, value, option) as Env\n  }',
      },
    ],
    tests,
  },
  {
    name: 'readHeld does not canonicalize a declared Set to an array',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (unwrapped instanceof Set) return canonicalSetFrom(unwrapped)',
        replace: '  if (false && unwrapped instanceof Set) return canonicalSetFrom(unwrapped)',
      },
    ],
    tests,
  },
  {
    name: 'writeSet keeps raw array instead of collapsing duplicates into a Set',
    edits: [
      {
        file: '../src/setHeld.ts',
        find: '  const built = Array.isArray(value) ? new Set(value) : value',
        replace: '  const built = value',
      },
    ],
    tests,
  },
  {
    name: 'holdSetWith does not rebuild a Set when Transition.step writes an array onto a declared or absent set',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: '    if (Array.isArray(value)) {\n      const next = set.fromArray(value)\n      return prev instanceof Set &&\n        next instanceof Set &&\n        Equal.equals(set.read(prev), set.read(next))\n        ? prev\n        : next\n    }',
        replace:
          '    if (false && Array.isArray(value)) {\n      const next = set.fromArray(value)\n      return prev instanceof Set &&\n        next instanceof Set &&\n        Equal.equals(set.read(prev), set.read(next))\n        ? prev\n        : next\n    }',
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
        find: '        current = set.value.list\n        distinct = true',
        replace: '        current = set.value.list\n        distinct = false',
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
        find: 'const presentReader = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>\n  present(ast).map(readerAst)',
        replace:
          'const presentReader = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>\n  present(ast)',
      },
    ],
    tests,
  },
]
