export default [
  {
    name: 'an intent ignores the host-supplied facts',
    edits: [
      {
        file: '../src/can.ts',
        find: 'can: partial => canWith(transition, partial, checked),',
        replace:
          'can: partial => canWith(transition, { state: partial.state, input: partial.input }, checked),',
      },
    ],
    tests: ['packages/metakit-drizzle/test/integrations.test.ts'],
  },
]
