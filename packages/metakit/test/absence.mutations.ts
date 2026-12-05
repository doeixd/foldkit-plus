/**
 * Mutations for the kernel `absenceOf` module and `Path` nested/nullable Option refusals:
 * `pnpm mutate packages/metakit/test/absence.mutations.ts`
 */
const tests = ['packages/metakit/test/absence.test.ts']

export default [
  {
    name: 'optionInner fails to recognise Option declarations',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: "  current.annotations.representation['id'] === 'effect/schema/Option' &&",
        replace: "  current.annotations.representation['id'] === 'effect/schema/NotOption' &&",
      },
    ],
    tests,
  },
  {
    name: 'absenceOf ignores optionalKey (omitted)',
    edits: [
      {
        file: '../src/absence.ts',
        find: '  const omitted = SchemaAST.isOptional(ast)',
        replace: '  const omitted = false',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf ignores Null in unions',
    edits: [
      {
        file: '../src/absence.ts',
        find: '  const admitsNull = outerMembers.some(SchemaAST.isNull)',
        replace: '  const admitsNull = false',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf ignores Undefined in unions',
    edits: [
      {
        file: '../src/absence.ts',
        find: '  const admitsUndefined = outerMembers.some(SchemaAST.isUndefined)',
        replace: '  const admitsUndefined = false',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf treats optional(T) as whereAbsent instead of refused',
    edits: [
      {
        file: '../src/absence.ts',
        find: '      : forms.omitted && !forms.undefined',
        replace: '      : forms.omitted',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf treats optionalKey(T) as refused instead of whereAbsent',
    edits: [
      {
        file: '../src/absence.ts',
        find: "        ? 'whereAbsent'",
        replace: "        ? 'refused'",
      },
    ],
    tests,
  },
  {
    name: 'absenceOf drops none from nullWrite fits',
    edits: [
      {
        file: '../src/absence.ts',
        find: '    forms.null || (isOption && !forms.undefined && !isNestedOption)',
        replace: '    forms.null',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf drops isNullableOption detection',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: '      if (admitsNullOrUndefined(opt.value)) isNullableOption = true',
        replace: '      // dropped',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf drops isNestedOption detection',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: '      if (containsOption(opt.value)) isNestedOption = true',
        replace: '      // dropped',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf does not strip Null from multi-member union inner',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: '  if (present.length > 1 && present.length < members.length) return new SchemaAST.Union(present)',
        replace: '  // dropped',
      },
    ],
    tests,
  },
  {
    name: 'readAbsent does not normalize undefined to null',
    edits: [
      {
        file: '../src/absence.ts',
        find: '  return unwrapped === undefined ? null : unwrapped',
        replace: '  return unwrapped',
      },
    ],
    tests,
  },
  {
    name: 'readAbsent does not unwrap Option values',
    edits: [
      {
        file: '../src/absence.ts',
        find: '  const unwrapped = Option.isOption(value) ? Option.getOrNull(value) : value',
        replace: '  const unwrapped = value',
      },
    ],
    tests,
  },
  {
    name: 'Path.forSchema stops refusing nested Option',
    edits: [
      {
        file: '../src/path.ts',
        find: '    if (schema.value.nestedOption) {',
        replace: '    if (false && schema.value.nestedOption) {',
      },
    ],
    tests,
  },
  {
    name: 'Path.forSchema stops refusing nullable Option',
    edits: [
      {
        file: '../src/path.ts',
        find: '    if (schema.value.nullableOption) {',
        replace: '    if (false && schema.value.nullableOption) {',
      },
    ],
    tests,
  },
]
