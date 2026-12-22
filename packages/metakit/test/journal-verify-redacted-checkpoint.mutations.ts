/**
 * What `Journal.verify` works out where a step holds a secret:
 * `pnpm mutate packages/metakit/test/journal-verify-redacted-checkpoint.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-verify-redacted-checkpoint.test.ts']

export default [
  {
    name: 'a step with a secret in its command is run',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: 'sameText(raw.command, text)',
        replace: '(void text, true)',
      },
    ],
    tests,
  },
  {
    name: 'no command is asked whether it held a secret',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: 'if (takesSecret(arm)) {',
        replace: 'if (!takesSecret(arm)) {',
      },
    ],
    tests,
  },
  {
    name: 'a checkpoint that starts from another state agrees',
    edits: [
      {
        file: '../src/journalCompact.ts',
        find: 'return parted.value.length === 0 ? Option.none()',
        replace: 'return true ? Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a state the check refuses is gone on from',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: '            Object.is(next, before)\n',
        replace: '            Object.is(next, next)\n',
      },
    ],
    tests,
  },
  {
    name: 'the writes of a secret step are not applied',
    edits: [
      {
        file: '../src/journalFold.ts',
        find: '    Admitted: ({ writes }) =>\n',
        replace:
          "    Admitted: ({ writes }) => JSON.stringify(segment.entries[at]!.command).includes('metakit/Redacted') ? Result.succeed(state) :\n",
      },
    ],
    tests,
  },
]
