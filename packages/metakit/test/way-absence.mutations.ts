/**
 * Whether a read may find nothing on the way, answered wrong in turn:
 * `pnpm mutate packages/metakit/test/way-absence.mutations.ts`.
 */
const tests = ['packages/metakit/test/way-absence.test.ts']
const schema = '../src/pathSchema.ts'
const all = 'forms.null || forms.undefined || forms.omitted || forms.none'

export default [
  ...(['null', 'undefined', 'omitted', 'none'] as const).map(form => ({
    name: `a way through a place that may hold ${form} finds a value`,
    edits: [
      { file: schema, find: all, replace: all.replace(`forms.${form}`, 'false') },
      ...(form === 'omitted'
        ? [{ file: schema, find: 'mayMiss ||= keyOmitted(raw)', replace: '' }]
        : []),
    ],
    tests,
  })),
  {
    name: 'a way through a variant that lacks the field finds one',
    edits: [
      {
        file: schema,
        find: 'explicit = false\n      mayMiss = true',
        replace: 'explicit = false',
      },
    ],
    tests,
  },
  {
    name: 'the body of a Suspend says whether the key may be left out',
    edits: [
      {
        file: schema,
        find: 'if (optional) context = declared.context',
        replace: 'if (type.context?.isOptional) context = type.context',
      },
    ],
    tests,
  },
  {
    name: 'the way is asked of its first place alone',
    edits: [
      {
        file: schema,
        find: 'const place = resolvePlace(ast, segments)',
        replace: 'const place = resolvePlace(ast, segments.slice(0, 1))',
      },
    ],
    tests,
  },
  {
    name: "a record of a fold's row is not asked for the way to it",
    edits: [
      {
        file: '../src/path.ts',
        find: 'element === undefined ? undefined : start',
        replace: 'undefined',
      },
    ],
    tests,
  },
  {
    name: 'a record read from a slot is not asked for the way to it',
    edits: [
      {
        file: '../src/pathRoot.ts',
        find: 'onNone: () => Option.fromUndefinedOr(nodeOf(path).root)',
        replace: 'onNone: () => Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a record in a case is asked for the way to the union',
    edits: [
      {
        file: '../src/path.ts',
        find: 'end.value !== Option.getOrUndefined(astOf(path))\n      ? { at: segments, ast: end.value }',
        replace:
          'end.value !== Option.getOrUndefined(astOf(path))\n      ? Option.getOrUndefined(startOf(path))',
      },
    ],
    tests,
  },
  {
    name: 'a slot is null only where its own field may be',
    edits: [
      {
        file: '../src/bundleSlots.ts',
        find: 'mayHold(ast).noValue || wayMayMiss(root, segments)',
        replace: 'mayHold(ast).noValue',
      },
    ],
    tests,
  },
  {
    name: "a record's Schema admits null only where the field's own does",
    edits: [
      {
        file: '../src/machineRecords.ts',
        find: 'readReach(reads.narrowed, undefined, segments, reads.declaredAt)',
        replace: "'required'",
      },
    ],
    tests,
  },
  {
    name: "a record's Schema forgets what the step's guard says",
    edits: [
      {
        file: '../src/machineRecords.ts',
        find: 'narrowed: [...checked, ...saidBy(nodeOf(when), reads)]',
        replace: 'narrowed: checked',
      },
    ],
    tests,
  },
  {
    name: "a record's Schema forgets what a lifted step carries",
    edits: [
      {
        file: '../src/machineRecords.ts',
        find: 'const checked = carried.map(',
        replace: 'const checked = carried.slice(0, 0).map(',
      },
    ],
    tests,
  },
  {
    name: 'a read no Schema is known above is said to find a value',
    edits: [
      {
        file: '../src/caseNarrowing.ts',
        find: 'return segments.length > 0',
        replace: 'return false',
      },
    ],
    tests,
  },
  {
    name: 'a guard that may hold in another way is taken to say a tag',
    edits: [
      {
        file: '../src/machineRecords.ts',
        find: 'Option.all(args.map(tagsTested))',
        replace: 'Option.some(args.flatMap(arg => Option.toArray(tagsTested(arg))))',
      },
    ],
    tests,
  },
  {
    name: "a record's Schema treats an unknown otherwise result as null",
    edits: [
      {
        file: '../src/machineRecords.ts',
        find: 'Option.all([...arms, ...Option.toArray(otherwise).map(schemaOf)])',
        replace:
          'Option.all([...arms, ...Option.toArray(otherwise).map(node => Option.orElse(schemaOf(node), () => Option.some(Schema.Null)))])',
      },
    ],
    tests,
  },
  {
    name: "a record's Schema forgets what a case says of its variant",
    edits: [
      {
        file: '../src/machineRecords.ts',
        find: 'narrowed: [...reads.narrowed, narrowing]',
        replace: 'narrowed: reads.narrowed',
      },
    ],
    tests,
  },
]
