/** Mutations of what is said of a log that admitted a null a step refuses by name: `pnpm mutate packages/metakit/test/guessed-absence.mutations.ts`. */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/guessed-absence.test.ts'],
})

export default [
  mutation(
    'a history says it differs',
    'historyVerify',
    'Option.match(storedByGuess(place, why), {',
    'Option.match(Option.filter(storedByGuess(place, why), () => false), {',
  ),
  mutation(
    'a journal says it differs',
    'journalVerify',
    'return Option.isSome(guessed) ? spelled(guessed.value) : yield* anotherKind()',
    'return yield* anotherKind()',
  ),
  mutation(
    'every refusal of what was admitted is taken for such a null',
    'historySpelling',
    "if (why._tag !== 'Evaluation' || !why.at.startsWith(unsaidSite)) return",
    "if (why._tag === 'Input') return",
  ),
  mutation(
    'a step does not name the place',
    'transitionStep',
    'at: unsaidSiteAt(target)',
    'at: refusal.at',
  ),
  mutation(
    'a page does not name the place',
    'loweredHold',
    'unsaidSiteAt(target), unsaidAt(',
    'error.at, unsaidAt(',
  ),
]
