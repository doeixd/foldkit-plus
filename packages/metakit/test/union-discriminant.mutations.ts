/**
 * Mutations for the kernel `unionDiscriminant` module:
 * `pnpm mutate packages/metakit/test/union-discriminant.mutations.ts`
 */
const tests = ['packages/metakit/test/union-discriminant.test.ts']

export default [
  {
    name: 'discriminantOf does not unwrap absence (Option/Null/Undefined)',
    edits: [
      {
        file: '../src/unionDiscriminant.ts',
        find: '  const [inner, seen] = unwrapSuspend(absenceOf(ast).inner)',
        replace: '  const [inner, seen] = unwrapSuspend(ast)',
      },
    ],
    tests,
  },
  {
    name: 'unwrapSuspend does not unwrap Suspend nodes',
    edits: [
      {
        file: '../src/unionDiscriminant.ts',
        find: '  while (SchemaAST.isSuspend(current)) {',
        replace: '  while (false && SchemaAST.isSuspend(current)) {',
      },
    ],
    tests,
  },
  {
    name: 'flatUnion does not flatten nested unions',
    edits: [
      {
        file: '../src/unionDiscriminant.ts',
        find: '  return SchemaAST.isUnion(current)\n    ? current.types.flatMap(member => flatUnion(member, nextSeen))\n    : [current]',
        replace: '  return SchemaAST.isUnion(current) ? current.types : [current]',
      },
    ],
    tests,
  },
  {
    name: 'discriminantOf does not guard empty unions',
    edits: [
      {
        file: '../src/unionDiscriminant.ts',
        find: '  if (members.length < 2) return Option.none()',
        replace: '  if (members.length === 1) return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'discriminantOf ignores index signatures on struct members',
    edits: [
      {
        file: '../src/unionDiscriminant.ts',
        find: '    if (!SchemaAST.isObjects(member) || member.indexSignatures.length > 0) return Option.none()',
        replace: '    if (!SchemaAST.isObjects(member)) return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'stringLiteralOf accepts optional discriminant properties',
    edits: [
      {
        file: '../src/unionDiscriminant.ts',
        find: "  !SchemaAST.isOptional(ast) && SchemaAST.isLiteral(ast) && typeof ast.literal === 'string'",
        replace: "  SchemaAST.isLiteral(ast) && typeof ast.literal === 'string'",
      },
    ],
    tests,
  },
  {
    name: 'stringLiteralOf accepts non-string literal discriminants',
    edits: [
      {
        file: '../src/unionDiscriminant.ts',
        find: "  !SchemaAST.isOptional(ast) && SchemaAST.isLiteral(ast) && typeof ast.literal === 'string'",
        replace: '  !SchemaAST.isOptional(ast) && SchemaAST.isLiteral(ast)',
      },
    ],
    tests,
  },
  {
    name: 'variantsForKey allows duplicate tag values across members',
    edits: [
      {
        file: '../src/unionDiscriminant.ts',
        find: '    if (Option.isNone(literal) || seenTags.has(literal.value)) return Option.none()',
        replace: '    if (Option.isNone(literal)) return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'discriminantOf does not prefer _tag when another unique literal field exists',
    edits: [
      {
        file: '../src/unionDiscriminant.ts',
        find: "      if (key === '_tag') return Option.some({ discriminant: '_tag', variants: variants.value })",
        replace: '      // dropped _tag preference',
      },
    ],
    tests,
  },
  {
    name: 'discriminantOf picks first match when multiple non-_tag discriminants exist',
    edits: [
      {
        file: '../src/unionDiscriminant.ts',
        find: '  return matches.length === 1 ? Option.some(matches[0]!) : Option.none()',
        replace: '  return matches.length >= 1 ? Option.some(matches[0]!) : Option.none()',
      },
    ],
    tests,
  },
]
