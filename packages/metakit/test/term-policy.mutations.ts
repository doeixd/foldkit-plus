const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/term-policy.test.ts'],
})

export default [
  edit(
    'drop a conflicting always rule at the same path',
    'policyCompose.ts',
    '!Node.sameTerm(rawAlways[k]!, Path.nodeOf(expr))',
    'Node.key(rawAlways[k]!) !== Node.key(Path.nodeOf(expr))',
  ),
  edit(
    'reject equivalent always rules',
    'policyCompose.ts',
    '!Node.sameTerm(rawAlways[k]!, Path.nodeOf(expr))',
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
