/**
 * Row 55: a definition names its members, and a taker checks a member by
 * identity. `pnpm mutate packages/metakit/test/arms.mutations.ts`.
 */
const edit = (name: string, file: string, find: string, replace: string, tests: string[]) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

const arms = ['packages/metakit/test/arms.test.ts']
const pairs = ['packages/metakit/test/pairs.test.ts']
const prove = ['packages/metakit/test/prove.test.ts']
const policy = ['packages/metakit/test/policy.test.ts']
const interpreter = ['packages/metakit/test/interpreter.test.ts']

export default [
  edit(
    'a member is checked by name alone, not identity',
    '../src/member.ts',
    '|| members[member.name] !== member',
    '',
    [...pairs, ...prove, ...policy, ...interpreter],
  ),
  edit(
    'Machine.make writes the name onto the transition it was given',
    '../src/machineTypes.ts',
    'Object.assign(Object.create(Object.getPrototypeOf(transition)) as T, transition, { name })',
    'Object.assign(transition, { name })',
    arms,
  ),
  edit(
    'Pairs.walkPair takes any arm by its name',
    '../src/pairs.ts',
    "memberName(machine.transitions, arm, 'Pairs.walkPair', 'transition'),",
    'arm.name,',
    pairs,
  ),
  edit(
    'Prove.machine pins any arm by its name',
    '../src/prove/machine.ts',
    "pinnedSet.add(memberName(m.transitions, arm, 'Prove.machine pin', 'transition'))",
    'pinnedSet.add(arm.name)',
    prove,
  ),
  edit(
    'Prove.machine allows any arm unknown by its name',
    '../src/prove/machine.ts',
    "const tag = memberName(m.transitions, arm, 'Prove.machine allowUnknown', 'transition')",
    'const tag = arm.name',
    prove,
  ),
  edit(
    'Prove.machine lets a second reason for one arm replace the first',
    '../src/prove/machine.ts',
    'if (allowedMap.has(tag)) {',
    'if (false) {',
    prove,
  ),
  edit(
    'policy.allow evaluates any expression it is given',
    '../src/policyRun.ts',
    "decideRule(ruleOf(policy, rule, 'Policy.allow'), env, options)._tag === 'Allowed'",
    "decideRule(rule, env, options)._tag === 'Allowed'",
    policy,
  ),
  edit(
    'policy.can judges any expression it is given',
    '../src/policyRun.ts',
    "judge(ruleOf(policy, rule, 'Policy.can'), partial, options)",
    'judge(rule, partial, options)',
    policy,
  ),
  edit(
    'Policy.checkImplication takes any rule as its consequent',
    '../src/policyChecks.ts',
    "const toRule = ruleOf(policy, to, 'Policy.checkImplication')",
    'const toRule = to',
    policy,
  ),
  edit(
    'Policy.checkConsistent takes any rule',
    '../src/policyChecks.ts',
    "const target = ruleOf(policy, rule, 'Policy.checkConsistent')",
    'const target = rule',
    policy,
  ),
  edit(
    'Interpreter.allow evaluates a rule of another policy',
    '../src/interpreterBackend.ts',
    "memberName(policy.rules, rule, 'Interpreter.allow', 'rule')\n",
    '\n',
    interpreter,
  ),
  edit(
    'an allow event names no rule',
    '../src/interpreterLayers.ts',
    '        rule: rule.name,\n        durationMs: end - start,',
    "        rule: '',\n        durationMs: end - start,",
    interpreter,
  ),
]
