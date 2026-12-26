const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/term-policy.test.ts'],
})

export default [
  edit(
    'drop a conflicting always rule at the same path',
    'policyCompose.ts',
    '!Node.sameTerm(rawAlways[k]!, expr.node)',
    'Node.key(rawAlways[k]!) !== Node.key(expr.node)',
  ),
  edit(
    'reject equivalent always rules',
    'policyCompose.ts',
    '!Node.sameTerm(rawAlways[k]!, expr.node)',
    'true',
  ),
  edit(
    'ignore read forms in refinements',
    'checkSame.ts',
    'Node.sameTerm(ruleA, ruleB)',
    'Node.key(ruleA) === Node.key(ruleB)',
  ),
  edit('reject equivalent refinements', 'checkSame.ts', 'Node.sameTerm(ruleA, ruleB)', 'false'),
  edit(
    'trust a copied refinement rule',
    'checkSame.ts',
    '!isRule(ruleA) || !isRule(ruleB)',
    'false',
  ),
]
