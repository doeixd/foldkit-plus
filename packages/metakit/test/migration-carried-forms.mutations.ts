/**
 * `pnpm mutate packages/metakit/test/migration-carried-forms.mutations.ts`:
 * each place that keeps the form of absence a migration carries (#932),
 * broken once, and killed by the table of forms by ways to carry one.
 */
const tests = ['packages/metakit/test/migration-carried-forms.test.ts']

const marks = '../src/migrationCarried.ts'
const walk = '../src/loweredForms.ts'
const store = '../src/migrationStore.ts'
const page = '../src/loweredCarry.ts'
const compile = '../src/compileMigration.ts'
const machine = '../src/migrationMachine.ts'

export default [
  {
    name: 'a carried field ignores its overlapping index signature',
    edits: [
      {
        file: marks,
        find: 'if (declared.length === 1) return marked(node, first.type)',
        replace: 'if (declared.length <= 2) return marked(node, first.type)',
      },
    ],
    tests,
  },
  {
    name: 'a field that is a read of the source is not marked',
    edits: [
      {
        file: marks,
        find: 'return node.bound === undefined && node.segments.length > 0',
        replace: 'return node.segments.length > 99',
      },
    ],
    tests,
  },
  {
    name: 'a term under a condition is not marked',
    edits: [
      {
        file: marks,
        find: "if (Node.$is('If')(node)) {",
        replace: "if (Node.$is('If')(node) && places.length > 99) {",
      },
    ],
    tests,
  },
  {
    name: "an upcast's input carries nothing",
    edits: [
      {
        file: machine,
        find: 'inputCarried: goesTo(Option.some(input), toArm.inputSchema)',
        replace: 'inputCarried: Option.none()',
      },
    ],
    tests,
  },
  {
    name: "an upcast's supplied values carry nothing",
    edits: [
      {
        file: machine,
        find: 'suppliedCarried: goesTo(supplied, toArm.suppliedSchema)',
        replace: 'suppliedCarried: Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a compiled migration marks nothing',
    edits: [
      {
        file: compile,
        find: 'Option.map(m.keeps.carried, ({',
        replace: 'Option.map(Option.filter(m.keeps.carried, () => false), ({',
      },
    ],
    tests,
  },
  {
    name: 'a compiled migration keeps a whole null its term wrote',
    edits: [
      {
        file: compile,
        find: "HoldPlan.$is('Absence')(compiled.plan)",
        replace: 'temps.length < 0',
      },
    ],
    tests,
  },
  {
    name: 'a key the target leaves out is put there',
    edits: [
      {
        file: walk,
        find: 'if (kept === holding.leftOut) deleteOwn(next, name)',
        replace: 'if (kept === holding.leftOut) put(next, name, null)',
      },
    ],
    tests,
  },
  {
    name: 'a record an Option holds is given back out of it',
    edits: [
      {
        file: '../src/loweredForms.ts',
        find: 'record === built || isTable(built) ? next : holding.inOption(next)',
        replace: 'next',
      },
    ],
    tests,
  },
  {
    name: 'a whole read is held as a value built anew',
    edits: [
      {
        file: walk,
        find: 'const kept = withCarried(stored, built, mark, places, env, holding)',
        replace:
          'const kept = mark !== null && isPlace(mark) ? stored : withCarried(stored, built, mark, places, env, holding)',
      },
    ],
    tests,
  },
  {
    name: 'a whole null a term wrote keeps its form',
    edits: [
      {
        file: '../src/migrationStore.ts',
        find: 'orRefuse(storeBuilt(value, plan, NothingStood))',
        replace: 'orRefuse(storeBuilt(value, plan, heldBefore(value)))',
      },
      {
        file: '../src/migrationStore.ts',
        find: 'return storeBuilt(built, plan, NothingStood)',
        replace: 'return storeBuilt(built, plan, heldBefore(built))',
      },
    ],
    tests,
  },
  {
    name: "a value's own forms are not kept when it is moved whole",
    edits: [
      {
        file: '../src/migrationStore.ts',
        find: 'again: value => orRefuse(storeBuilt(value, plan, heldBefore(value)))',
        replace: 'again: value => orRefuse(storeBuilt(value, plan, NothingStood))',
      },
    ],
    tests,
  },
  {
    name: 'a source key left out is read as a held undefined',
    edits: [
      {
        file: '../src/migrationStore.ts',
        find: 'fieldBefore(source, key)',
        replace: 'heldBefore(source[key])',
      },
    ],
    tests,
  },
  {
    name: 'a source record an Option holds is not opened',
    edits: [{ file: store, find: 'const held = readable(value)', replace: 'const held = value' }],
    tests,
  },
  {
    name: 'a page does not open a source record an Option holds',
    edits: [
      {
        file: page,
        find: "const held = option === undefined ? value : option.read === 'some' ? option.held : null",
        replace: 'const held = option === undefined ? value : value',
      },
    ],
    tests,
  },
]
