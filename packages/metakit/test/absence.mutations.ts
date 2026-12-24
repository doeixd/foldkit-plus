/**
 * Mutations for the kernel `absenceOf` module and `Path` nested/nullable Option refusals:
 * `pnpm mutate packages/metakit/test/absence.mutations.ts`
 */
const tests = ['packages/metakit/test/absence.test.ts']

export default [
  {
    // #892: the readers that build a record now ask `absentWriteOf`, so its rank reaches them.
    name: 'absentWriteOf ranks the key left out before a none',
    edits: [
      {
        file: '../src/absenceWrite.ts',
        find: "  if (taken.none) return 'none'\n  if (taken.null) return 'null'\n  if (taken.omitted) return 'omit'\n",
        replace:
          "  if (taken.omitted) return 'omit'\n  if (taken.none) return 'none'\n  if (taken.null) return 'null'\n",
      },
    ],
    tests: ['packages/metakit/test/absence-readers.test.ts'],
  },
  {
    name: 'Rec.make summarises a null left out by its own rule again (#892)',
    edits: [
      {
        file: '../src/ops/recSchema.ts',
        find: "  const omitNull = mayHold(type).absentWrite === 'omit'",
        replace:
          '  const omitNull = absenceOf(type).forms.omitted && !absenceOf(type).isOption && !absenceOf(type).declaresNull',
      },
    ],
    tests: ['packages/metakit/test/absence-readers.test.ts'],
  },
  {
    name: 'Transition.replace summarises a null left out by its own rule again (#892)',
    edits: [
      {
        file: '../src/transitionReplace.ts',
        find: "    const omitNull = mayHold(property.type).absentWrite === 'omit'",
        replace:
          '    const omitNull = absenceOf(property.type).forms.omitted && !absenceOf(property.type).isOption && !absenceOf(property.type).declaresNull',
      },
    ],
    tests: ['packages/metakit/test/absence-readers.test.ts'],
  },
  {
    name: 'Machine.each summarises a null left out by its own rule again (#892)',
    edits: [
      {
        file: '../src/machineEachSubstitute.ts',
        find: "          if (mayHold(property.type).absentWrite !== 'omit') return [property.name, lifted] as const\n",
        replace:
          '          if (!(absenceOf(property.type).forms.omitted && !absenceOf(property.type).isOption && !absenceOf(property.type).declaresNull)) return [property.name, lifted] as const\n',
      },
    ],
    tests: ['packages/metakit/test/absence-readers.test.ts'],
  },
  {
    name: 'optionInner fails to recognise Option declarations',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: "  ownValue(ownValue(current.annotations, 'representation'), 'id') === 'effect/schema/Option' &&",
        replace:
          "  ownValue(ownValue(current.annotations, 'representation'), 'id') === 'effect/schema/NotOption' &&",
      },
    ],
    tests,
  },
  {
    name: 'absenceOf ignores optionalKey (omitted)',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: '      omitted: keyOmitted(ast),',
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
        find: '      null: some(outerMembers, SchemaAST.isNull),',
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
        find: '      undefined: some(outerMembers, SchemaAST.isUndefined),',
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
        find: '    declaresAbsence: declaresNull || declaresUndefined || omitted || none,',
        replace: '    declaresAbsence: declaresNull || declaresUndefined || none,',
      },
    ],
    tests,
  },
  {
    name: 'nullWriteOf lets a null fit where the field holds no absence',
    edits: [
      {
        file: '../src/mayHold.ts',
        find: "if (!noValue || absentWrite === 'refused') return 'refused'",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf drops none from the ways a Schema declares',
    edits: [
      {
        file: '../src/absence.ts',
        find: '    declaresAbsence: declaresNull || declaresUndefined || omitted || none,',
        replace: '    declaresAbsence: declaresNull || declaresUndefined || omitted,',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf drops isNullableOption detection',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: '    if (admitsNullOrUndefined(opt.value)) isNullableOption = true',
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
        find: '    if (containsOption(opt.value)) isNestedOption = true',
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
        find: '  const unwrapped = isEffectOption(value) ? Option.getOrNull(value) : value',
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
