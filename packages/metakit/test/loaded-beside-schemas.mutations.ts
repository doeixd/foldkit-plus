/** Mutations for `loaded-beside-schemas.test.ts`: `pnpm mutate packages/metakit/test/loaded-beside-schemas.mutations.ts`. */

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/loaded-beside-schemas.test.ts'],
})

export default [
  {
    name: 'a resumed page is not asked for a field a loaded check differs in',
    edits: [
      {
        file: '../src/transitionReassemble.ts',
        find: '        !sameOwnerChecks(live.keeps.owners, owners) ||\n',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/resume-projection.test.ts'],
  },
  each(
    'a recorded part is kept beside its own Schemas',
    'transitionReassemble',
    '  const recorded = beyondLive(\n    carried,\n    live,\n    duties.map((each, at) => [live.writes[at]!, each] as const),\n  )\n',
    '  const recorded = carried\n',
  ),
  each(
    'a recorded value is left out beside any live Schema',
    'transitionReassemble',
    'Option.isNone(live.keeps[part]) || !sameChecks(live.accepts[part], entry.accepts)',
    'Option.isNone(live.keeps[part])',
  ),
  each(
    'a recorded value is left out where there is no live Schema',
    'transitionReassemble',
    'Option.isNone(live.keeps[part]) || !sameChecks(live.accepts[part], entry.accepts)',
    '!sameChecks(live.accepts[part], entry.accepts) && Option.isSome(live.keeps[part])',
  ),
  each(
    'a recorded state is left out beside any live Schema',
    'transitionReassemble',
    '        !sameOwnerChecks(live.keeps.owners, owners) ||\n',
    '',
  ),
  each(
    'a recorded state is left out where a write owes something else',
    'transitionReassemble',
    'sameVariantResult(own.variant, duties.variant) &&',
    '',
  ),
  each(
    'a rule of another bound counts as the same',
    'sameDuties',
    "      Rule.$is('Min')(b) && Object.is(bound, b.bound) && exclusive === b.exclusive,",
    "      Rule.$is('Min')(b),",
  ),
  each(
    'a list of more rules counts as the same',
    'sameDuties',
    '  a.length === b.length && a.every((r, i) => sameRule(r, b[i]!))',
    '  b.every((r, i) => a[i] !== undefined && sameRule(r, a[i]))',
  ),
  each(
    'an owed state is not told to who asks',
    'transitionOwed',
    'Option.isSome<unknown>(transition.keeps.recorded[part])',
    'false',
  ),
  each(
    'SQL writes what a loaded definition refuses',
    'sqlStatements',
    '  if (Option.isSome(owed)) return Result.fail(unsupportedError(owedReason(owed.value)))\n',
    '',
  ),
  each(
    'the abstract check answers from the live Schema alone',
    'abstract/stepCheck',
    "onSome: part => state.gap(owedReason(part), 'recorded admission'),",
    "onSome: () => proved('zone'),",
  ),
  each(
    'a hold that stores a null another way counts as the same',
    'transitionReassemble',
    'recorded !== undefined && Option.exists(state, ({ ast }) => storesNullAs(ast, target, recorded))',
    'recorded !== undefined',
  ),
  each(
    'a loaded step asks the live Schema of an input alone',
    'transitionReassemble',
    'input: [...live.accepts.input, ...recordedChecks(recorded.input)],',
    'input: live.accepts.input,',
  ),
  {
    name: 'a loaded step asks its own Schema of an input alone',
    edits: [
      {
        file: '../src/transitionReassemble.ts',
        find: 'input: [...live.accepts.input, ...recordedChecks(recorded.input)],',
        replace: 'input: recordedChecks(recorded.input),',
      },
      {
        file: '../src/transitionReassemble.ts',
        find: 'input: copiedBy(live.keeps.input, recorded.input),',
        replace: 'input: copiedBy(Option.none(), recorded.input),',
      },
    ],
    tests: ['packages/metakit/test/loaded-beside-schemas.test.ts'],
  },
  each(
    'a read of a loaded definition is given no Schema',
    'readBy',
    'onSome: declared => Node.Path({ ...path, ast: Option.some(readOf(declared).ast) })',
    'onSome: () => path',
  ),
  each(
    'a read in a case is given the Schema of the whole union',
    'readBy',
    'const narrowing = narrowings?.get(tag)',
    'const narrowing = undefined as Narrowing | undefined',
  ),
]
