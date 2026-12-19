/**
 * Mutations of a `choose` whose alternatives stay and leave: the stay is
 * written whole, its own writes folded in and the rest read back.
 *   `pnpm mutate packages/metakit/test/machine-states-choose-mixed.mutations.ts`
 */
const tests = ['packages/metakit/test/machine-states-choose-mixed.test.ts']
const phases = '../src/machinePhases.ts'
const carry = '../src/machinePhaseCarry.ts'
const make = '../src/machineMakeStates.ts'

export default [
  {
    name: 'a stay beside a leave keeps its field writes, which overlap the whole write',
    edits: [
      {
        file: phases,
        find: '      if (!someEnters || inside.length === 0) return own',
        replace: '      return own',
      },
    ],
    tests,
  },
  {
    name: 'a stay drops its writes outside the field',
    edits: [
      {
        file: phases,
        find: '      return [...kept, ...own.filter(write => !Path.isPrefix(field, write.target))]',
        replace: '      return kept',
      },
    ],
    tests,
  },
  {
    name: 'a stay drops an optional key it does not write',
    edits: [
      {
        file: carry,
        find: '      if (below.length === 0) return [[name, field]]',
        replace:
          '      if (below.length === 0) return SchemaAST.isOptional(type) ? [] : [[name, field]]',
      },
    ],
    tests,
  },
  {
    name: 'a stay resets a child it holds instead of reading it back',
    edits: [
      {
        file: carry,
        find: '      if (below.length === 0) return [[name, field]]',
        replace: "      if (below.length === 0) return [[name, name === 'lines' ? [] : field]]",
      },
    ],
    tests,
  },
  {
    name: 'a stay reads back the field it writes',
    edits: [
      {
        file: carry,
        find: '      if (exact !== undefined) return [[name, wrap(exact.value)]]',
        replace: '      if (exact !== undefined) return [[name, field]]',
      },
    ],
    tests,
  },
  {
    name: 'a write inside a struct field is read back instead of folded',
    edits: [
      {
        file: carry,
        find: '      return [[name, wrap(carried(field, here, type, below, staying))]]',
        replace: '      return [[name, field]]',
      },
    ],
    tests,
  },
  {
    name: 'a write inside a field that is not a struct is folded as one',
    edits: [
      {
        file: carry,
        find: '      if (!SchemaAST.isObjects(type)) {',
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a field and a write inside it pass, the inner one dropped',
    edits: [
      {
        file: carry,
        find: '      if (exact !== undefined && below.length > 1) {',
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a declared state that stays is entered as if it left',
    edits: [
      { file: make, find: '                stays || empty\n', replace: '                empty\n' },
    ],
    tests,
  },
]
