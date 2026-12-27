/** Mutations of a key given nothing (`src/recordFields.ts`, `leavesOut`): `pnpm mutate packages/metakit/test/left-out-key.mutations.ts`. */
const tests = ['packages/metakit/test/left-out-key.test.ts']

export default [
  {
    name: 'a step stores null for a key given nothing',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'if (names.length === values.length) return undefined',
        replace: 'if (names.length >= values.length) return undefined',
      },
    ],
    tests,
  },
  {
    name: 'a page stores null for a key given nothing',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: 'isRead || !leavesOut(placeInto(into), given, name)',
        replace: 'isRead || name !== undefined',
      },
    ],
    tests,
  },
  {
    name: 'a page writes a key given nothing where no Schema says the place',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: "into !== 'unsaid' && (into === 'presence' || Option.isNone(into))",
        replace: "into === 'unsaid' || into === 'presence' || Option.isNone(into)",
      },
    ],
    tests,
  },
  {
    name: 'a place that needs the key is stored without it',
    edits: [
      {
        file: '../src/placeParts.ts',
        find: '  return !needed\n',
        replace: '  return !needed || needed\n',
      },
    ],
    tests,
  },
  {
    name: 'every member of a union says whether the key may be left out, whatever the tag',
    edits: [
      {
        file: '../src/placeParts.ts',
        find: 'inOption(Option.getOrElse(placeOfFields(place, given), () => place.value))',
        replace: 'inOption(place.value)',
      },
    ],
    tests,
  },
  {
    name: 'Rec.make gives null to a field its author did not',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: 'else leftOut.push(name)',
        replace: 'else entries.push([name, nullLit])',
      },
    ],
    tests,
  },
  {
    name: 'Rec.with, pick, omit and merge give null to a field left out',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: 'const extracted = givenFields(innerNode)',
        replace: 'const extracted = recordFields(innerNode)',
      },
    ],
    tests,
  },
  {
    name: 'Transition.replace gives null to a field its author did not',
    edits: [
      {
        file: '../src/transitionReplace.ts',
        find: 'else leftOut.push(name)',
        replace: 'else entries.push([name, Node.Lit({ value: null })])',
      },
    ],
    tests,
  },
  {
    name: 'an appended element holds null for a field its author did not give',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'names.slice(given.length - 1).filter(name => !left.has(name))',
        replace: 'names.slice(given.length - 1)',
      },
    ],
    tests,
  },
  {
    name: 'a field given as undefined is given a value',
    edits: [
      {
        file: '../src/recordFields.ts',
        find: '(fields[name] !== undefined || !SchemaAST.isOptional(type))',
        replace: '(fields[name] !== undefined || type !== undefined)',
      },
    ],
    tests,
  },
  {
    name: 'an element with a field given as undefined is given a value',
    edits: [
      {
        file: '../src/transitionElement.ts',
        find: '      value !== undefined ||\n',
        replace: '      value !== name ||\n',
      },
    ],
    tests,
  },
  {
    name: 'what is left of a term forgets that a field was given nothing',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: 'if (Option.isSome(known) && !makesShort(op, nextArgs))',
        replace: 'if (Option.isSome(known))',
      },
    ],
    tests,
  },
] satisfies ReadonlyArray<{
  readonly name: string
  readonly edits: ReadonlyArray<{
    readonly file: string
    readonly find: string
    readonly replace: string
  }>
  readonly tests: ReadonlyArray<string>
}>
