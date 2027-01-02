/** Mutations of a declared result's place (`src/fnRun.ts`): `pnpm mutate packages/metakit/test/fn-result-place.mutations.ts`. */
const tests = ['packages/metakit/test/fn-result-place.test.ts']

export default [
  {
    name: 'a declared result is checked as a term reads it',
    edits: [
      {
        file: '../src/fnRun.ts',
        find: 'const held = holdWrite(given, NothingStood, undefined, Option.getOrUndefined(plan))',
        replace: 'const held = holdWrite(given, NothingStood, undefined, undefined)',
      },
    ],
    tests,
  },
  {
    name: 'a declared result is made again from what a term reads',
    edits: [
      {
        file: '../src/fnRun.ts',
        find: 'Option.flatMap(plan, each => each.place)',
        replace: 'Option.filter(Option.flatMap(plan, each => each.place), () => false)',
      },
    ],
    tests,
  },
  {
    name: 'what one function gives another is not placed',
    edits: [
      {
        file: '../src/fnRun.ts',
        find: 'take: taken(ob.expr, ob.schema)',
        replace: 'take: taken(ob.expr, Option.none())',
      },
    ],
    tests,
  },
  {
    name: 'a result with no Schema is taken for a declared one',
    edits: [
      {
        file: '../src/fnRun.ts',
        find: 'taken(parts.body, parts.returnSchema)',
        replace:
          'taken(parts.body, Option.orElse(parts.returnSchema, () => Option.some(parts.paramsSchema.fields[Object.keys(parts.params)[0]!]!)))',
      },
    ],
    tests,
  },
  {
    name: 'a result is given to a Schema that loses which way it held nothing',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: 'if (Option.isSome(schema)) refusePassedApart(',
        replace: 'if (false && Option.isSome(schema)) refusePassedApart(',
      },
    ],
    tests,
  },
  {
    name: 'what one function gives another is not asked what its Schema loses',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: '...parts.obligations.map(ob => ({ ...ob, label: `Fn ${ob.label}` })),',
        replace: '',
      },
    ],
    tests,
  },
]
