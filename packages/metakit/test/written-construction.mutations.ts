/** Row 242: mutations of the no-op rule, of how a copy is built and of where a BigDecimal's prototype is learned, each killed by a case of the eighth soundness review or the opaque law. */
const cases = [
  'packages/metakit/test/written-construction.test.ts',
  'packages/metakit/test/written-incremental.test.ts',
  'packages/metakit/test/written-provenance.test.ts',
]
const forms = '../src/stateCopyForms.ts'
const decimal = '../src/stateCopyDecimal.ts'

export default [
  {
    name: 'hand back unchecked any state a copy made that no write changed',
    edits: [
      {
        file: '../src/stateCopyMarks.ts',
        find: '  !isObject(state) || made.has(state) || !ours.has(state)\n',
        replace: '  !isObject(state) || made.has(state) || true\n',
      },
    ],
    tests: cases,
  },
  {
    name: 'Transition.step hands back unchecked any state no write changed',
    edits: [
      {
        file: '../src/writtenStage.ts',
        find: 'same(candidate, before) && standsAsGiven(given)',
        replace: 'same(candidate, before)',
      },
    ],
    tests: cases,
  },
  {
    name: 'the lowered check hands back unchecked any state no write changed',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: 'same(state, before) && standsAsGiven(given))',
        replace: 'same(state, before))',
      },
    ],
    tests: cases,
  },
  {
    name: 'put a part by plain assignment, which runs an inherited setter',
    edits: [
      {
        file: '../src/platform.ts',
        find: '  define(out, key, slot)\n',
        replace: '  Reflect.set(out, key, value)\n',
      },
    ],
    tests: cases,
  },
  {
    name: "build a list's copy with Array.prototype.push as it is now",
    edits: [
      {
        file: '../src/copyWalk.ts',
        find: '      append(out, part)\n',
        replace: '      out.push(part)\n',
      },
    ],
    tests: cases,
  },
  {
    name: "build an Option's copy with Option.some",
    edits: [
      {
        file: forms,
        find: 'keep(someOf(part), settled(part), state)',
        replace: 'keep(Option.some(part), settled(part), state)',
      },
    ],
    tests: cases,
  },
  {
    name: 'copy a BigDecimal on a prototype any declaration of its place taught',
    edits: [
      {
        file: decimal,
        find: "each.kind === 'decimal' && each.proto === proto",
        replace: "each.kind === 'decimal'",
      },
    ],
    tests: cases,
  },
  {
    name: 'learn a prototype that answers for a decimal’s normalized form',
    edits: [
      {
        file: decimal,
        find: '!isObject(proto) || some(keys, key => key in proto)',
        replace: '!isObject(proto)',
      },
    ],
    tests: cases,
  },
  {
    name: 'name no reason a declaration teaches no prototype',
    edits: [
      {
        file: decimal,
        find: "each.kind === 'decimal')\n  if (untaught !== undefined && Taught.$is('Untaught')(untaught))\n    return new Stop<Segment>([], untaught.why)\n",
        replace: "each.kind === 'decimal')\n",
      },
    ],
    tests: cases,
  },
  {
    name: "hold a decimal's copy as its own normalized form, whatever trailing zeros it has",
    edits: [
      {
        file: decimal,
        find: "  put(out, 'normalized', normal ?? out)\n",
        replace: "  put(out, 'normalized', out)\n",
      },
    ],
    tests: cases,
  },
  {
    name: 'never give back a BigDecimal a check made',
    edits: [
      {
        file: decimal,
        find: '  if (decimals.has(value)) {\n',
        replace: '  if (false) {\n',
      },
    ],
    tests: cases,
  },
]
