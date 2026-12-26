/**
 * Row 80's ceilings: the first mutations weaken what `declined` refuses (K35);
 * the next make a reader decline without naming why; the rest make a reader
 * decline what it decided, a sound weakening no soundness check can see, and a
 * generated test's count of goals the reference shows false and the reader
 * left `Unknown` must pass its ceiling.
 * `pnpm mutate packages/metakit/test/declined.mutations.ts`
 */
const test = (name: string) => 'packages/metakit/test/' + name + '.test.ts'

export default [
  // K35: what `against` refuses.
  {
    name: 'a decline of no named kind passes under its ceilings',
    edits: [
      {
        file: './support/declined.ts',
        find: 'return [...unnamed.slice(0, 5), ...over, ...under]',
        replace: 'return [...over, ...under]',
      },
    ],
    tests: [test('declined')],
  },
  {
    name: 'a count below its ceiling passes',
    edits: [
      {
        file: './support/declined.ts',
        find: 'return [...unnamed.slice(0, 5), ...over, ...under]',
        replace: 'return [...unnamed.slice(0, 5), ...over]',
      },
    ],
    tests: [test('declined')],
  },
  {
    name: "a count of a kind the solver's pick moves is held from below",
    edits: [
      {
        file: './support/declined.ts',
        find: '!pickedBySolver.has(kind) && most < ceiling',
        replace: 'most < ceiling',
      },
    ],
    tests: [test('declined')],
  },
  {
    name: 'an ask that ran out of time hides no decline',
    edits: [
      {
        file: './support/declined.ts',
        find: 'const most = countOf(kind) + outOfTime',
        replace: 'const most = countOf(kind)',
      },
    ],
    tests: [test('declined')],
  },
  {
    name: 'one ask that ran out of time hides every decline',
    edits: [
      {
        file: './support/declined.ts',
        find: '!pickedBySolver.has(kind) && most < ceiling',
        replace: 'outOfTime === 0 && !pickedBySolver.has(kind) && most < ceiling',
      },
    ],
    tests: [test('declined')],
  },
  {
    name: 'time spent counts against a ceiling',
    edits: [
      {
        file: './support/declined.ts',
        find: "if (kind === 'budget') {",
        replace: "if (kind === 'walk') {",
      },
    ],
    tests: [test('declined')],
  },
  // K35: each reader names why it declines, or its sweep fails.
  {
    name: 'the checker names no kind where intervals overlap',
    edits: [
      {
        file: '../src/abstract/interval.ts',
        find: "    Option.some({ kind: 'imprecise', detail: 'intervals overlap' }),",
        replace: '    Option.none(),',
      },
    ],
    tests: [test('goal-conformance')],
  },
  {
    name: 'the solver names no kind for a counterexample that does not replay',
    edits: [
      {
        file: '../src/prove/refute.ts',
        find: "  Option.some({ kind: 'unreplayed', detail: 'the solver assignment' }),",
        replace: '  Option.none(),',
      },
    ],
    tests: [test('transition-conformance')],
  },
  {
    name: 'the checker leaves a comparison it can refute Unknown',
    edits: [
      {
        file: '../src/abstract/interval.ts',
        find: '  if (a.lo >= b.hi) return Verdict.False()\n  return overlap()',
        replace: '  return overlap()',
      },
    ],
    tests: [test('goal-conformance')],
  },
  {
    name: "the prover gives up on a transition the checker refutes, where the checker's gap stands",
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: 'if (gap !== undefined && !Verdict.isFalse(tier3.verdict)) return synchronous(gap)',
        replace: 'if (gap !== undefined) return synchronous(gap)',
      },
    ],
    tests: [test('prove-rules-left-out')],
  },
  {
    name: 'the prover leaves a literal written into a checked list Unknown',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: '      return [lit(Schema.is(Schema.make<Schema.Top>(ast))(written))]',
        replace: '      throw undecided()',
      },
    ],
    tests: [test('transition-conformance'), test('machine-conformance')],
  },
  {
    name: 'Prove.fn leaves a function the solver refutes Unknown',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '    ({ verdict }) => (gap !== undefined && Verdict.isTrue(verdict) ? gap : verdict),',
        replace:
          "    ({ verdict }) => (Verdict.isFalse(verdict) ? Verdict.Unknown('declined', Option.none()) : verdict),",
      },
    ],
    tests: [test('transition-conformance')],
  },
]
