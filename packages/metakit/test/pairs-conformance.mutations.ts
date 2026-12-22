/**
 * Holes in the pair readers the generated sweep must find, not only a
 * hand-written case: `pnpm mutate packages/metakit/test/pairs-conformance.mutations.ts`
 */
const tests = [
  'packages/metakit/test/pairs-conformance.test.ts',
  ...[1, 2, 3, 4].map(part => `packages/metakit/test/pairs-conformance-lists-${part}.test.ts`),
]
const commutes = '../src/transitionCommutes.ts'
const writes = '../src/transitionWrites.ts'
const ways = '../src/ops/ways.ts'

export default [
  {
    name: 'walkPair: the records emitted are compared as a set',
    edits: [
      {
        file: '../src/storedSame.ts',
        find: '  if (x.length !== y.length) return false\n  const remaining = [...y]\n  return x.every(value => {\n    const at = remaining.findIndex(other => sameStored(value, other))\n    if (at < 0) return false\n    remaining.splice(at, 1)\n    return true\n  })',
        replace:
          '  return x.every(value => y.some(other => sameStored(value, other))) &&\n    y.every(value => x.some(other => sameStored(value, other)))',
      },
    ],
    tests,
  },
  {
    name: 'walkPair: the records emitted are compared in order',
    edits: [
      {
        file: '../src/storedSame.ts',
        find: '    const at = remaining.findIndex(other => sameStored(value, other))',
        replace: '    const at = sameStored(value, remaining[0]) ? 0 : -1',
      },
    ],
    tests,
  },
  {
    name: 'commutes: what an emitted record reads is not a read',
    edits: [
      {
        file: writes,
        find: '    ...readsOf(\n      transition.emits.flatMap(entry => [\n        ...Option.toArray(entry.when),\n        ...entry.fields.map(([, node]) => node),\n      ]),\n    ),\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'commutes: a write of one meeting a read of the other is no obstacle',
    edits: [
      {
        file: commutes,
        find: '    if (met !== undefined) return walk(`one writes',
        replace: '    if (false) return walk(`one writes',
      },
    ],
    tests,
  },
  {
    name: 'commutes: two sets of one path commute whatever they write',
    edits: [
      {
        file: writes,
        find: "    case 'same-literal':\n      return Option.exists(",
        replace: "    case 'same-literal':\n      return true || Option.exists(",
      },
    ],
    tests,
  },
  {
    name: 'commutes: two adds are listed as commuting steps',
    edits: [
      {
        file: '../src/ops/ways.ts',
        find: '? { commutes: {}, replays: true }',
        replace: "? { commutes: { add: 'always' }, replays: true }",
      },
    ],
    tests,
  },
  {
    name: 'idempotent: a step that reads what it writes is idempotent',
    edits: [
      {
        file: commutes,
        find: '  if (met !== undefined) return walk(`it writes',
        replace: '  if (false) return walk(`it writes',
      },
    ],
    tests,
  },
  {
    name: 'idempotent: an add twice is once',
    edits: [
      {
        file: commutes,
        find: '    if (condition === undefined) {\n      return walk(',
        replace: '    if (false) {\n      return walk(',
      },
    ],
    tests,
  },
  {
    name: 'commutes: two list writes of one list are left out of the write rules',
    edits: [
      {
        file: commutes,
        find: '      const whole = Path.meets(wa.target, wb.target)',
        replace:
          "      const whole = Path.meets(wa.target, wb.target) && ['set', 'add', 'combine'].includes(wa.way._tag)",
      },
    ],
    tests,
  },
  {
    name: 'commutes: two appends commute',
    edits: [
      {
        file: ways,
        find: '  append: { commutes: {} },',
        replace: "  append: { commutes: { append: 'always' } },",
      },
    ],
    tests,
  },
  {
    name: 'idempotent: an append twice is once',
    edits: [
      {
        file: ways,
        find: '  append: { commutes: {} },',
        replace: "  append: { commutes: {}, idempotent: 'always' },",
      },
    ],
    tests,
  },
  {
    name: 'commutes: two inserts commute',
    edits: [
      {
        file: ways,
        find: "  insert: { commutes: {}, idempotent: 'always' },",
        replace: "  insert: { commutes: { insert: 'always' }, idempotent: 'always' },",
      },
    ],
    tests,
  },
  {
    name: 'commutes: two moves commute',
    edits: [
      {
        file: ways,
        find: "  move: { commutes: {}, idempotent: 'always' },",
        replace: "  move: { commutes: { move: 'always' }, idempotent: 'always' },",
      },
    ],
    tests,
  },
  {
    name: 'commutes: an include and an exclude commute whatever they name',
    edits: [
      {
        file: ways,
        find: "    commutes: { include: 'one-kind', exclude: 'different-literals' },",
        replace: "    commutes: { include: 'one-kind', exclude: 'always' },",
      },
    ],
    tests,
  },
  {
    name: 'commutes: two includes commute whatever kinds they hold',
    edits: [
      {
        file: ways,
        find: "    commutes: { include: 'one-kind', exclude: 'different-literals' },",
        replace: "    commutes: { include: 'always', exclude: 'different-literals' },",
      },
    ],
    tests,
  },
  {
    name: 'commutes: two removals commute where one may refuse',
    edits: [
      { file: ways, find: "    removeWhere: 'steady',", replace: "    removeWhere: 'always'," },
    ],
    tests,
  },
  {
    name: 'commutes: two patches of one field commute',
    edits: [
      {
        file: writes,
        find: '        !touches(setA, setB) &&\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'commutes: a removal commutes with a patch of a field it reads',
    edits: [
      {
        file: writes,
        find: '      return steady(changed) && !touches(elementFieldsRead(removal), fieldsSet(changed))',
        replace: '      return steady(changed)',
      },
    ],
    tests,
  },
  {
    name: 'commutes: a keyed write is steady whatever the element keys hold',
    edits: [
      {
        file: writes,
        find: '    Facts.cannotRefuse(value) &&\n    Facts.cannotRefuse(\n',
        replace: '    Facts.cannotRefuse(value) ||\n    Facts.cannotRefuse(\n',
      },
    ],
    tests,
  },
  {
    name: 'commutes: two combines of different operations commute',
    edits: [
      {
        file: writes,
        find: "return opA === opB && claimed(opA, ['commutative', 'associative', 'total'], options)",
        replace: "return claimed(opA, ['commutative', 'associative', 'total'], options)",
      },
    ],
    tests,
  },
  {
    name: 'commutes: an operation claim applies without evidence',
    edits: [
      {
        file: writes,
        find: 'RewritePolicy.applies(options?.rewritePolicy, op, claim, options?.foreign))',
        replace: 'true)',
      },
    ],
    tests,
  },
  {
    name: 'idempotent: a combine twice is once without the idempotent claim',
    edits: [
      {
        file: commutes,
        find: "        !claimed(write.way.op, ['idempotent', 'associative'], options)",
        replace: "        !claimed(write.way.op, ['associative'], options)",
      },
    ],
    tests,
  },
  {
    name: 'idempotent: a patch that sets a field from itself is idempotent',
    edits: [
      {
        file: commutes,
        find: '      if (touches(setFieldsRead(write), fieldsSet(write))) {',
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'idempotent: a patch whose selection reads a field it sets is idempotent',
    edits: [
      {
        file: commutes,
        find: '      if (touches(elementFieldsRead(write), fieldsSet(write)) && !steady(write)) {',
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'the list sweep leaves out the machines of one part',
    edits: [
      {
        file: './support/pairListSweep.ts',
        find: 'index % parts.length === part - 1',
        replace: 'index % parts.length === part',
      },
    ],
    tests: ['packages/metakit/test/pairs-conformance-lists-4.test.ts'],
  },
]
