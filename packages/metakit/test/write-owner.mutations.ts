const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/write-owner.test.ts'],
})

export default [
  change(
    'a whole-state assignment borrows a wrapper from the previous state',
    'writeHoldRun',
    'plan.hold(value, before, state)',
    'isEffectOption(state) ? holdOuter(plan.hold(value, before, state), before) : plan.hold(value, before, state)',
  ),
  change(
    'a carried child overrides an ancestor that owns the slot',
    'transitionLift',
    'if (at.length < target.length) return false',
    'if (at.length < target.length) continue',
  ),
  change(
    'a raw lift forgets the outer slot',
    'transitionLift',
    'unboundRoot(eq.target, transition.keeps.owners)',
    'false',
  ),
  change(
    'an open field inherits the previous Option',
    'writeHoldRun',
    'plan.hold(value, before, state)',
    'holdOuter(plan.hold(value, before, state), before)',
  ),
]
