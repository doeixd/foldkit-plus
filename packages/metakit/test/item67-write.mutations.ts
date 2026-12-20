/**
 * Mutations proving W12 item 67 phase 1, the write half of the hold plan,
 * can fail: each restores one fault the phase removed (a null stored
 * verbatim, a record built beneath an absent ancestor, a side of a merge
 * chosen by what a constructor lists), and the write tests or the laws go red.
 *
 * Run: `pnpm mutate packages/metakit/test/item67-write.mutations.ts`
 */
const tests = [
  'packages/metakit/test/item67-write.test.ts',
  'packages/metakit/test/absent-ancestor-write.test.ts',
  'packages/metakit/test/item67-law.test.ts',
]

export default [
  {
    name: 'a null is stored verbatim where the place holds absence as undefined (#814, #818)',
    edits: [
      {
        file: '../src/absenceWrite.ts',
        find: "    case 'undefined':\n      return undefined\n",
        replace: "    case 'undefined':\n      return null\n",
      },
    ],
    tests,
  },
  {
    name: 'a null written where the key may be left out is stored as null (#814)',
    edits: [
      {
        file: '../src/absenceWrite.ts',
        find: "    case 'omit':\n      return leftOut\n",
        replace: "    case 'omit':\n      return null\n",
      },
    ],
    tests,
  },
  {
    name: 'a scalar null is stored verbatim (#813)',
    edits: [
      {
        file: '../src/absenceWrite.ts',
        find: "    case 'refused':\n      return nullRefused(",
        replace: "    case 'refused':\n      return null\n      return nullRefused(",
      },
    ],
    tests,
  },
  {
    name: 'a no-op null write does not keep the absence the place holds (round trip)',
    edits: [
      {
        file: '../src/absenceWrite.ts',
        find: '    if (forms.undefined) return previous\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'absentWriteOf prefers undefined to leaving the key out',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: "  if (forms.omitted) return 'omit'\n  if (forms.undefined) return 'undefined'\n",
        replace: "  if (forms.undefined) return 'undefined'\n  if (forms.omitted) return 'omit'\n",
      },
    ],
    tests,
  },
  {
    name: 'a null inside a written record is not held by its field (the #792 shape through Arr.with)',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: '    if (kept === leftOut) Reflect.deleteProperty(next, field)\n    else setOwn(next, field, kept)',
        replace: '    setOwn(next, field, kept)',
      },
    ],
    tests,
  },
  {
    name: 'Path.set builds the record beneath an absent ancestor (#815)',
    edits: [
      {
        file: '../src/path.ts',
        find: '      if (Option.isNone(next) || readable(next.value) === null || next.value === undefined) {',
        replace: '      if (Option.isNone(next)) break\n      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Path.set refuses the null read beneath an absent ancestor instead of keeping the state',
    edits: [
      {
        file: '../src/path.ts',
        find: '        if (value === null) return env\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Arr.with stores a null element verbatim (#818)',
    edits: [
      {
        file: '../src/ops/arrIndex.ts',
        find: '    const held = Option.isSome(plan) ? plan.value.writeHolds.hold(value, prev) : value',
        replace:
          '    const held = value === null ? value : Option.isSome(plan) ? plan.value.writeHolds.hold(value, prev) : value',
      },
    ],
    tests,
  },
  {
    name: "Rec.merge takes a side by the constructor's listed fields (#790)",
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: '          fromRight.has(name) ? right.fields.get(name) : left.fields.get(name),',
        replace:
          '          right.fields.has(name) ? right.fields.get(name) : left.fields.get(name),',
      },
    ],
    tests,
  },
  {
    name: 'Rec.pick reads absence at the leaf only (#791)',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: '        if (absenceOf(at.rawAst ?? at.ast).mayBeAbsent) return true\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the hold plan takes no absence step, so a plan-driven write stores null verbatim (#792)',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: '    : Option.some(HoldPlan.Absence({ write, forms, inner: body }))',
        replace: '    : body',
      },
    ],
    tests: [
      'packages/metakit/test/item67-write.test.ts',
      'packages/metakit/test/hold-absence.test.ts',
    ],
  },
  {
    name: "the plan's absence step stores null whatever the place holds (#792)",
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: '          : heldAbsence(forms, write, previous, !absent)',
        replace: '          : null',
      },
    ],
    tests: [
      'packages/metakit/test/item67-write.test.ts',
      'packages/metakit/test/hold-absence.test.ts',
    ],
  },
]
