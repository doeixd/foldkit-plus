export default [
  {
    name: 'an intent ignores the host-supplied facts',
    edits: [
      {
        file: '../src/can.ts',
        find: 'can: partial => can(transition, partial, options),',
        replace:
          'can: partial => can(transition, { state: partial.state, input: partial.input }, options),',
      },
    ],
    tests: ['packages/metakit/test/integrations.test.ts'],
  },
]
