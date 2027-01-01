/**
 * Mutations proving `handed-over.test.ts` catches each way a caller's own
 * function could reach a value the caller or a step holds:
 *   `pnpm mutate packages/metakit/test/handed-over.mutations.ts`
 */
const tests = ['packages/metakit/test/handed-over.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

const handed = 'handedOver.ts'
const rebuilt = 'rebuiltAround.ts'

export default [
  one(
    'an Opaque hands its function what is held',
    handed,
    'handOver(env, copied => run(copied, foreign, evaluate))',
    'run(env, foreign, evaluate)',
  ),
  one(
    'an implementation is handed what is held',
    handed,
    '(every(values, settled) ? run(values) : handOver(values, run))',
    'run(values)',
  ),
  one(
    'the body of Transition.opaque is handed what is held',
    'transitionOpaque.ts',
    'handOver(step, ({ state, input, supplied }) => run(state, input, supplied))',
    'run(step.state, step.input, step.supplied)',
  ),
  one(
    'a built-in a copy made is handed as it is',
    'stateCopyBuiltins.ts',
    'state.apart !== true && ours.has(value)',
    'ours.has(value)',
  ),
  one(
    'a class instance a copy built is handed as it is',
    rebuilt,
    '  if (instance !== undefined) return instance\n',
    '  if (instance !== undefined) return value\n',
  ),
  one(
    'a class instance is rebuilt once and then not again',
    'stateCopyMarks.ts',
    '    rebuiltBy(again, edit === undefined ? keys : ownKeys(fields), build)\n',
    '',
  ),
  one(
    'a keyed list is handed as it is',
    rebuilt,
    '  if (reader !== undefined)\n',
    '  if (reader !== undefined) return value\n  if (reader !== undefined)\n',
  ),
  one(
    'a Redacted is handed as it is',
    rebuilt,
    '    const { label } = value\n',
    '    if (value !== undefined) return value\n    const { label } = value\n',
  ),
  one(
    'an Option is handed as it is',
    rebuilt,
    'return freeze(Option.some(part(option.held)))',
    'return value',
  ),
  one(
    'a record or list is handed as it is',
    handed,
    '    if (!isPlain(original, proto)) {\n',
    '    if (isPlain(original, proto)) return original\n    if (!isPlain(original, proto)) {\n',
  ),
  one(
    'a part left as it was is given back as the copy',
    handed,
    'return unchanged(value, original, copies) ? original : value',
    'return value',
  ),
  one(
    'a part that changed is given back as the part held',
    handed,
    'return unchanged(value, original, copies) ? original : value',
    'return original',
  ),
  one(
    'a part a body built a record around is given back as the copy',
    handed,
    '    if (!changed) return value\n',
    '    if (value !== undefined) return value\n',
  ),
  one(
    'a record that stands at two places is given back at the first alone',
    handed,
    '    done.set(value, out)\n',
    '',
  ),
  one(
    'a prepared expression hands its function no view',
    'interpreterPrepare.ts',
    'return delegated(opaque)',
    'return (env: unknown) => opaque.run(env, foreign, () => null)',
  ),
  one(
    'two calls of one traversal share what each may change',
    'callerView.ts',
    'attempt(session, () => rebuiltAround(whole.value, proto, part, session.state))',
    'whole.value',
  ),
]
