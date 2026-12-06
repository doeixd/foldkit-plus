/**
 * Mutations for H3 wire and authorization security:
 * - Machine.messages / Machine.answers filtering & answer propagation
 * - supplied refused on the wire & host supplied overriding message.supplied
 * - Transition.refusal stripping state/supplied places and values & preserving labels
 *
 * `pnpm mutate packages/metakit/test/wire-security.mutations.ts`.
 */
const tests = ['packages/metakit/test/wire-security.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'Machine.messages includes answer arms again',
    '../src/machineMessages.ts',
    'const entries = Object.entries(arms).filter(([, arm]) => !isAnswerArm(arm))',
    'const entries = Object.entries(arms)',
  ),
  edit(
    'Machine.answers includes client arms too',
    '../src/machineMessages.ts',
    'const entries = Object.entries(arms).filter(([, arm]) => isAnswerArm(arm))',
    'const entries = Object.entries(arms)',
  ),
  edit(
    'Machine.messages and Machine.answers accept supplied on the wire',
    '../src/machineMessages.ts',
    'supplied: Schema.optionalKey(forbidSupplied),',
    '',
  ),
  edit(
    'Machine.answers rebuilds its Schema on every call',
    '../src/machineMessages.ts',
    'if (known !== undefined) return known as Messages<AnswerTransitions<Transitions>>',
    '',
  ),
  edit(
    'preserveAnswer drops answer status when lifting child machines',
    '../src/machineTypes.ts',
    'onSome: states => asAnswer(to, states),',
    'onSome: () => to,',
  ),
  edit(
    'Machine.make accepts an answer transition that does not leave the declared state',
    '../src/machineMakeStates.ts',
    'if (!edges.every(edge => edge.from.includes(entry.state))) {',
    'if (false && !edges.every(edge => edge.from.includes(entry.state))) {',
  ),
  edit(
    'Machine.dispatch lets message.supplied override host options.supplied',
    '../src/machineRun.ts',
    "    options !== undefined && Object.hasOwn(options, 'supplied')\n      ? (options.supplied ?? {})\n      : 'supplied' in message && message.supplied !== undefined\n        ? message.supplied\n        : {}",
    "    'supplied' in message && message.supplied !== undefined\n      ? message.supplied\n      : options !== undefined && Object.hasOwn(options, 'supplied')\n        ? (options.supplied ?? {})\n        : {}",
  ),
  edit(
    'Transition.refusal leaks non-input (state/supplied) places into fields',
    '../src/guardExplain.ts',
    "if (reading.place[0] !== 'input') continue",
    "if (false && reading.place[0] !== 'input') continue",
  ),
  edit(
    'Transition.refusal skips input admission check',
    '../src/guardExplain.ts',
    'if (!admits(transition.accepts.input, partial.input)) {',
    'if (false && !admits(transition.accepts.input, partial.input)) {',
  ),
  edit(
    'Transition.refusal skips supplied admission check',
    '../src/guardExplain.ts',
    'if (!admits(transition.accepts.supplied, partial.supplied)) {',
    'if (false && !admits(transition.accepts.supplied, partial.supplied)) {',
  ),
  edit(
    'Transition.refusal drops author-declared public labels',
    '../src/guardExplain.ts',
    'const label = node.label !== undefined ? Option.some(node.label) : enclosing',
    'const label: Option.Option<string> = Option.none()',
  ),
  edit(
    'Transition.label accepts empty or whitespace-only text',
    '../src/transitionMake.ts',
    'if (text.trim().length === 0) {',
    'if (false && text.trim().length === 0) {',
  ),
  edit(
    'nodePaths rewriteReads drops labels when lifting',
    '../src/nodePaths.ts',
    'current.label === undefined || rewritten.label === current.label',
    'true',
  ),
  edit(
    'machineEach stateToEach drops labels when lifting over rows',
    '../src/machineEach.ts',
    'node.label === undefined || rewritten.label === node.label',
    'true',
  ),
]
