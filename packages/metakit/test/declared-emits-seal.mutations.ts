const probe = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/declared-emits-seal.test.ts'],
})

export default [
  probe(
    'assembly inherits a declared record without its destination',
    'transitionAssemble',
    "if (!hasOwn(entry, 'tag') || !hasOwn(entry, 'fields') || !hasOwn(entry, 'when'))",
    'if (false)',
  ),
  {
    name: 'a declared emit loses the hold of a made record under an unknown field',
    edits: [
      {
        file: '../src/transitionDestination.ts',
        find: 'refuseStoredApart(schema.ast, record, record, `Transition.emit("${tag}")`)',
        replace: 'void record',
      },
    ],
    tests: ['packages/metakit/test/who-stores-a-term.test.ts'],
  },
  probe(
    'assembly accepts an inherited destination',
    'transitionEmit',
    "hasOwn(entry, 'destination') ? entry.destination : undefined",
    'entry.destination',
  ),
  probe(
    'assembly consults a destination getter twice',
    'transitionAssemble',
    'destination: destinationOf(entry)',
    'destination: destinationOf(entry) && destinationOf(entry)',
  ),
  probe(
    'the seal trusts a proxy for a destination',
    'transitionRecorded',
    "if (!isAuthentic('emit-destination', destination))",
    'if (false)',
  ),
  probe(
    'a changed field keeps the old record term',
    'transitionRecorded',
    'destination: bindDestination(destination, emit)',
    'destination',
  ),
  probe(
    'same-tag drop mutants collapse across destinations',
    'mutantEmit',
    'destination === undefined ? null : identityOf(destination.schema.ast)',
    'null',
  ),
  probe(
    'state-only equivalence overlooks a refused declaration',
    'mutantEmit',
    'const placed = (emit: EmitSpec): boolean => destinationOf(emit) !== undefined',
    'const placed = (emit: EmitSpec): boolean => false',
  ),
  probe(
    'a Machine.each write refusal hides the emit check',
    'machineEachFold',
    "placeEmit(emit.destination, run(packed[cursor++]!, rowEnv, 'term'))",
    "run(packed[cursor++]!, rowEnv, 'term')",
  ),
  probe(
    'the compiled step accepts a declared record that failed its whole check',
    'compileEmit',
    "J.when(J.not(J.member(J.name(result), 'ok')), [",
    'J.when(J.value(false), [',
  ),
]
