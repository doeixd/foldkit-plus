/**
 * Which read of a place gives what the place's own read gives: a reader that
 * says less leaves a claim undecided, and one that says more is wrong.
 * `pnpm mutate packages/metakit/test/reads-place.mutations.ts`
 */
const mutation = (
  name: string,
  file: string,
  find: string,
  replace: string,
  ...tests: ReadonlyArray<string>
) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: tests.map(test => `packages/metakit/test/${test}.test.ts`),
})

export default [
  mutation(
    'a place a prover names is read by no Schema',
    'prove/placeRead',
    'Option.fromUndefinedOr(shape.paths.get(Path.format(segments))?.declared)',
    'Option.none()',
    'mutant-equivalence-stored',
  ),
  mutation(
    'a rule on what an Option holds is a read unlike the place',
    'readsPlace',
    'own === declared || openedText(own) === openedText(declared)',
    'own === declared',
    'absence-readers',
    'prove-hold-order',
  ),
  mutation(
    'any Schema reads as the place does',
    'readsPlace',
    'own === declared || openedText(own) === openedText(declared)',
    'true',
    'replaced-read',
    'converted-read',
  ),
  mutation(
    'nothing is asked of a value from outside',
    'readsPlace',
    '  opensOnce(declared) &&\n  (path.forms.terminal',
    '  false && (path.forms.terminal',
    'absence-readers',
    'prove-hold-order',
    'builder-claims',
  ),
  mutation(
    'a converted read is stored as the place holds it',
    'readsPlace',
    "path.forms.terminal === 'declared' || (opensOnce(declared) && heldAlike(declared))",
    'true',
    'converted-read',
    'replaced-read',
  ),
  mutation(
    'a value written to a place no one names is read in any form',
    'replaceReads',
    "terminal === 'logical' && !positions.slice(at).some(takesAsHeld)",
    '!takesAsHeld(positions[at]!)',
    'composition-sweep',
  ),
  mutation(
    'what a write stores is what it was given, whatever the read',
    'readsPlace',
    "given.value === 'unknown' || (given.value === 'changed' && !converts) || fillsIn(part)",
    "given.value === 'unknown'",
    'composition-sweep',
    'composition-parts',
  ),
  mutation(
    'the second of two Schemas is left out where it declares fewer fields',
    'readTwice',
    'first: sameParts && every(parts, part => part.first)',
    'first: every(parts, part => part.first)',
    'composition-parts',
    'composed-fields',
  ),
  mutation(
    'a field the first Schema left out is read by the second',
    'readTwice',
    'if (own === undefined) return NEITHER',
    'if (own === undefined) continue',
    'composition-parts',
    'composed-fields',
  ),
]
