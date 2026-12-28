const tests = ['packages/metakit/test/guard-option-field.test.ts']
const can = '../src/can.ts'

export default [
  {
    name: 'a stored None is treated as a missing fact',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: '=> readPartial(partial, path, reads)',
        replace: '=> Option.filter(readPartial(partial, path, reads), value => value !== null)',
      },
    ],
    tests,
  },
  {
    name: 'an intent forgets the state holding the Option',
    edits: [
      {
        file: can,
        find: 'can: partial => canWith(transition, partial, checked),',
        replace: 'can: partial => canWith(transition, {}, checked),',
      },
    ],
    tests,
  },
  {
    name: 'affordances leave a false guard pending',
    edits: [
      {
        file: can,
        find: 'False: () => disabled.push(tag),',
        replace: 'False: () => pending.push(tag),',
      },
    ],
    tests,
  },
]
