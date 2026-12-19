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
        file: '../src/absenceShape.ts',
        find: '      omitted: SchemaAST.isOptional(ast),',
        replace: '      omitted: false,',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf ignores Null in unions',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: '      null: anyOf(outerMembers, SchemaAST.isNull),',
        replace: '      null: false,',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf ignores Undefined in unions',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: '      undefined: anyOf(outerMembers, SchemaAST.isUndefined),',
        replace: '      undefined: false,',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf refuses a null written onto a key that may be left out',
    edits: [
      {
        file: '../src/absence.ts',
        find: '  const mayBeAbsent = forms.null || forms.undefined || forms.omitted || forms.none',
        replace: '  const mayBeAbsent = forms.null || forms.undefined || forms.none',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf lets a null fit where the field holds no absence',
    edits: [
      {
        file: '../src/absence.ts',
        find: "    nullWrite: mayBeAbsent ? 'fits' : 'refused',",
        replace: "    nullWrite: 'fits',",
      },
    ],
    tests,
  },
  {
    name: 'absenceOf drops none from nullWrite fits',
    edits: [
      {
        file: '../src/absence.ts',
        find: '  const mayBeAbsent = forms.null || forms.undefined || forms.omitted || forms.none',
        replace: '  const mayBeAbsent = forms.null || forms.undefined || forms.omitted',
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
