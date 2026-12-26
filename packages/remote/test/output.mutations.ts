/**
 * What a made mutation answered, broken in turn:
 * `pnpm mutate packages/remote/test/output.mutations.ts` checks that a test
 * fails for every one.
 */
const tests = ['packages/remote/test/output.test.ts']

export default [
  {
    name: 'an Output that has to wait throws in the update',
    edits: [
      {
        file: '../src/client.ts',
        find: 'Exit.match(Schema.decodeUnknownExit(mutation.Output)(output), {',
        replace: 'Exit.match(Exit.succeed(Schema.decodeUnknownSync(mutation.Output)(output)), {',
      },
    ],
    tests,
  },
  {
    name: 'a refusal that has to wait throws where it is read',
    edits: [
      {
        file: '../src/domain.ts',
        find: 'Exit.getSuccess(Schema.decodeUnknownExit(mutation.Refusal)(error.refusal))',
        replace: 'Schema.decodeUnknownOption(mutation.Refusal)(error.refusal)',
      },
    ],
    tests,
  },
  {
    name: 'an output is asked for a mutation of another domain',
    edits: [
      {
        file: '../src/remote.ts',
        find: "output: (model, requestId, mutation) => {\n      assertRegistered(bound, 'Mutation', definition.registry.mutations, mutation.name)",
        replace: 'output: (model, requestId, mutation) => {',
      },
    ],
    tests,
  },
  {
    name: 'the last answer of a request stands, not the first',
    edits: [
      {
        file: '../src/remote.ts',
        find: 'if (Option.isNone(mutation) || before.mutations.applied.has(requestId)) return after',
        replace: 'if (Option.isNone(mutation)) return after',
      },
      {
        file: '../src/ledger.ts',
        find: 'before.applied.has(requestId) || !state.applied.has(requestId)',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'an output is given for whatever mutation asks',
    edits: [
      {
        file: '../src/remote.ts',
        find: 'answered?.mutation === mutation.name',
        replace: 'answered !== undefined',
      },
    ],
    tests,
  },
  {
    name: 'an output is given while its request is sent again',
    edits: [
      {
        file: '../src/remote.ts',
        find: 'pending.has(requestId) ? undefined : outputs.get(requestId)',
        replace: 'outputs.get(requestId)',
      },
    ],
    tests,
  },
  {
    name: 'an answer its Output does not read is dropped with no word',
    edits: [
      {
        file: '../src/remote.ts',
        find: 'outputUnreadable({ requestId, mutation: Option.some(name), reason }),',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the reason quotes an Output that holds a secret',
    edits: [
      {
        file: '../src/client.ts',
        find: 'redactedFields(mutation.Output).length > 0',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'an output outlives the id of its request',
    edits: [
      {
        file: '../src/ledger.ts',
        find: '[...state.outputs.keys()].every(id => applied.has(id))',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'a mutation that answers nothing is given an entry',
    edits: [
      {
        file: '../src/remote.ts',
        find: 'if (answer.output === undefined) return after',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'an encoded Model holds the outputs',
    edits: [
      {
        file: '../src/model.ts',
        find: '    mutations: ledgerSchema,',
        replace: '    mutations: runtimeSchema,',
      },
    ],
    tests,
  },
  {
    name: 'a direct write leaves out what it answered',
    edits: [
      {
        file: '../src/writes.ts',
        find: '...(outcome.output === undefined ? {} : { output: outcome.output }),',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the outbox leaves out what a durable write answered',
    edits: [
      {
        file: '../src/outbox.ts',
        find: '...(outcome.output === undefined ? {} : { output: outcome.output }),',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'an answer another tab announced loses its output',
    edits: [
      {
        file: '../src/model.ts',
        find: '    output: Schema.optional(Schema.Unknown),\n    read:',
        replace: '    read:',
      },
    ],
    tests,
  },
  {
    name: 'Remote.mutateInto keeps nothing of the answer',
    edits: [
      {
        file: '../src/remote.ts',
        find: 'keepOutput(started.mutations, reconciled.mutations,',
        replace:
          '((_: unknown, kept: typeof reconciled.mutations, ..._rest: Array<unknown>) => kept)(started.mutations, reconciled.mutations,',
      },
    ],
    tests,
  },
]
