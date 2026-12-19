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
        find: 'return readAt(path.segments, current, Option.isSome(path.ast)) as Option.Option<A>',
        replace: 'return readAt(path.segments, current, false) as Option.Option<A>',
      },
    ],
    tests,
  },
  {
    name: 'a write to an Option field stores the bare value',
    edits: [
      {
        file: '../src/path.ts',
        find: '  const stored = option ? (value === null ? Option.none() : Option.some(value)) : value',
        replace: '  const stored = value',
      },
    ],
    tests,
  },
  {
    name: 'a path forgets that its Schema declares an Option',
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: '    option: absence.isOption,',
        replace: '    option: false,',
      },
    ],
    tests,
  },
  {
    name: 'a composed path forgets that its inner Schema declares an Option',
    edits: [
      {
        file: '../src/path.ts',
        find: `      Option.map(inner.ast, ast => ({
        ast,
        rawAst: Option.getOrUndefined(rawAstOf(inner)),
        option: holdsOption(inner),
        form: forms.at(-1)!,
      })),`,
        replace: `      Option.map(inner.ast, ast => ({
        ast,
        option: false,
        form: forms.at(-1)!,
      })),`,
      },
      {
        file: '../src/path.ts',
        find: '      outer.node.bound,\n      forms,\n',
        replace: "      outer.node.bound,\n      forms.map(() => 'exact' as const),\n",
      },
    ],
    tests,
  },
  {
    name: "an accessor's path forgets that its Schema declares an Option",
    edits: [
      {
        file: '../src/path.ts',
        find: '      [HoldsOption]: holdsOption(base),\n',
        replace: '',
      },
    ],
    tests,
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
        find: `  const existing = get(path, env)
  if (Option.isSome(existing) && Object.is(existing.value, value)) {
    return env
  }
`,
        replace: '',
      },
    ],
    tests,
  },
]
