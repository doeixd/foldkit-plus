/** Mutations for `published-takers.test.ts`: `pnpm mutate packages/metakit/test/published-takers.mutations.ts`. Each drops the one question a function asks; one a deeper reader asks again is not here. */

const each = (name: string, file: string, find: string, replace: string) => ({
  name: `${name} asks nothing`,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/published-takers.test.ts'],
})
const given = '  const transition = ownTransition(given)\n'
const kept = '  const transition = given\n'
const own = '  const own = ownTransition(transition)\n'
const same = '  const own = transition\n'

export default [
  {
    // What each taker rests on, also one whose first reader asks and which asks nothing itself.
    ...each('', 'made', 'if (!isAuthentic(kind, value)) throw new Error(refused)', ''),
    name: 'the seal refuses nothing',
  },
  {
    ...each(
      '',
      'transitionMade',
      'const own = ownTransition<{ readonly [K in Part]?: unknown }>(transition)',
      'const own = transition as { readonly [K in Part]?: unknown }',
    ),
    name: 'a note is put on a copy of a transition',
  },
  each('can', 'can', 'canWith(ownTransition(transition), partial', 'canWith(transition, partial'),
  each(
    'explain',
    'transitionExplain',
    'explainGuard(ownTransition(transition),',
    'explainGuard(transition,',
  ),
  each(
    'refusal',
    'transitionExplain',
    'refusalGuard(ownTransition(transition),',
    'refusalGuard(transition,',
  ),
  each('Abstract.checkGoal', 'abstract/check', `${own}  const asked`, `${same}  const asked`),
  each(
    'Abstract.checkTransition',
    'abstract/check',
    `${own}  const { verdict`,
    `${same}  const { verdict`,
  ),
  each('encodeTransitionBundle', 'bundle', given, kept),
  each('Change.plans', 'change', 'given => ownTransition(given)', 'given => given'),
  each(
    'Conformance.lawObligations',
    'operationChecksObligations',
    'const t = ownTransition(given)',
    'const t = given',
  ),
  each(
    'admission of ./build',
    'transitionStep',
    'admission(ownTransition(transition), stage, value)',
    '((each: any) => admission(each, stage, value))(transition)',
  ),
  each('Machine.records', 'machineRecords', '  ownTransition(transition)\n', ''),
  each(
    'Transition.lazy',
    'transitionMake',
    "ownTransition('default' in mod ? mod.default : mod)",
    "'default' in mod ? mod.default : mod",
  ),
  each('Transition.readingNodes', 'transitionMake', '= ownTransition(transition)', '= transition'),
  each(
    'Definition.transition',
    'toolingDefinitions',
    'transition: ownTransition(ref.def) as',
    'transition: ref.def as',
  ),
  each('Temporal.narrow', 'temporalInputs', '} = ownTransition(arm)', '} = arm'),
  {
    ...each(
      '',
      'passes/frontDefinition',
      'notedAs(parts, source)',
      '{ ...notedAs(parts, source) }',
    ),
    name: 'what a front rewrote is a copy nobody made',
  },
  {
    ...each(
      '',
      'passes/frontTerm',
      "made('term', openCopy(expression, { node }))",
      'openCopy(expression, { node })',
    ),
    name: 'a term a front rewrote is a copy nobody made',
  },
  {
    ...each(
      '',
      'kitCarrier',
      'isTransition(value) ? noted(value, carried) : copied(value, carried)',
      'copied(value, carried)',
    ),
    name: 'what carries a reader is a copy nobody made',
  },
  each(
    'Transition.declaresSupplied',
    'transitionSupplied',
    'ownTransition(transition).accepts',
    'transition.accepts',
  ),
  each('Transition.footprint', 'footprint', '= ownTransition(definition)', '= definition'),
  each(
    'Artifact.transitionHashes',
    'transitionHash',
    'own = ownTransition(transition)',
    'own = transition',
  ),
  each('Artifact.machineHashes', 'definitionHash', '[tag, ownTransition(arm)]', '[tag, arm]'),
  each(
    'Tooling.manifest',
    'toolingManifest',
    'computeTransition(ownTransition(transition))',
    'computeTransition(transition)',
  ),
  each('Definition.machine', 'toolingDefinitions', 'withOwnArms(ref.def)', 'ref.def'),
  each(
    'Machine.lazyChild',
    'machineMake',
    "withOwnArms('default' in mod ? mod.default : mod)",
    "'default' in mod ? mod.default : mod",
  ),
]
