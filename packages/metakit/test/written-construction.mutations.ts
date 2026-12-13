/** Row 242: mutations of the no-op rule, of how a copy is built and of where a BigDecimal's prototype is learned, each killed by a case of the eighth soundness review or the opaque law. */
const cases = [
  'packages/metakit/test/written-construction.test.ts',
  'packages/metakit/test/written-incremental.test.ts',
  'packages/metakit/test/written-provenance.test.ts',
]
const forms = '../src/stateCopyForms.ts'

export default [
  {
    name: 'hand back unchecked any state a copy made that no write changed',
    edits: [
      {
        file: '../src/stateCopy.ts',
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
        find: 'Object.is(candidate, before) && standsAsGiven(candidate)',
        replace: 'Object.is(candidate, before)',
      },
    ],
    tests: cases,
  },
  {
    name: 'the lowered check hands back unchecked any state no write changed',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: 'Object.is(state, before) && standsAsGiven(state))',
        replace: 'Object.is(state, before))',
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
        file: '../src/stateCopy.ts',
        find: '    append(out, part)\n',
        replace: '    out.push(part)\n',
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
        file: forms,
        find: "Taught.$is('Proto')(each) && each.proto === proto",
        replace: "Taught.$is('Proto')(each)",
      },
    ],
    tests: cases,
  },
  {
    name: 'learn a prototype that answers for a decimal’s normalized form',
    edits: [
      {
        file: forms,
        find: '!isObject(proto) || decimalKeys.some(key => key in proto)',
        replace: '!isObject(proto)',
      },
    ],
    tests: cases,
  },
  {
    name: 'name no reason a declaration teaches no prototype',
    edits: [
      {
        file: forms,
        find: '  if (untaught !== undefined) return new Stop<Segment>([], untaught.why)\n',
        replace: '',
      },
    ],
    tests: cases,
  },
  {
    name: 'give back a BigDecimal a copy made whatever normalized form it caches',
    edits: [
      {
        file: forms,
        find: "  const cached = dataAt(value, 'normalized')\n",
        replace:
          "  const cached = dataAt(value, 'normalized')\n  if (cached !== undefined) return true\n",
      },
    ],
    tests: cases,
  },
  {
    name: 'never give back a BigDecimal a copy made',
    edits: [
      {
        file: forms,
        find: '  if (ours.has(value) && cachesRightly(value, parts.digits, parts.scale, proto)) {\n',
        replace: '  if (false) {\n',
      },
    ],
    tests: cases,
  },
]
