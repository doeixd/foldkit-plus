/**
 * Review of #610: `Path.get` and `Path.set` read and write the logical value of
 * a schema-backed Option field (#630).
 * `pnpm mutate packages/metakit/test/path-option.mutations.ts`.
 */
const tests = ['packages/metakit/test/option-paths.test.ts']

export default [
  {
    name: 'a schema-backed path reads storage, an Option included',
    edits: [
      {
        file: '../src/path.ts',
        find: 'if (Option.isNone(astOf(path)) && Option.isNone(rootOf(path)))',
        replace: 'if (true)',
      },
    ],
    tests,
  },
  {
    name: 'a write to an Option field stores the bare value',
    edits: [
      {
        file: '../src/path.ts',
        find: 'plan.value.writeHolds.hold(value, beforeOf(prevOpt), env)',
        replace: 'option ? value : plan.value.writeHolds.hold(value, beforeOf(prevOpt), env)',
      },
    ],
    tests,
  },
  {
    name: 'a path forgets that its Schema declares an Option',
    edits: [
      {
        file: '../src/pathReadOf.ts',
        find: '    option: absence.isOption,',
        replace: '    option: false,',
      },
    ],
    tests: ['packages/metakit/test/k14-tree-rewrites.test.ts'],
  },
  {
    name: 'a composed path forgets that its inner Schema declares an Option',
    edits: [
      {
        file: '../src/path.ts',
        find: `          rawAst: Option.getOrUndefined(rawAstOf(end)),
          option: holdsOption(end),`,
        replace: `          option: false,`,
      },
      {
        file: '../src/path.ts',
        find: '        from.bound,\n        forms,\n',
        replace: "        from.bound,\n        forms.map(() => 'exact' as const),\n",
      },
    ],
    tests,
  },
  {
    name: 'the path carrier forgets that its Schema declares an Option',
    edits: [
      {
        file: '../src/path.ts',
        find: '    [HoldsOption]: Option.exists(read, ({ option }) => option),\n',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/k14-tree-rewrites.test.ts'],
  },
  {
    name: 'a write inside an Option is accepted',
    edits: [
      {
        file: '../src/path.ts',
        find: '  if (logical) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a write that changes nothing rebuilds the spine',
    edits: [
      {
        file: '../src/path.ts',
        find: '  if (Option.isSome(previous) && Object.is(previous.value, held)) return env',
        replace: '',
      },
    ],
    tests,
  },
]
