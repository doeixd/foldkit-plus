const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/write-owner.test.ts'],
})

export default [
  change(
    'a whole-state assignment borrows a wrapper from the previous state',
    'writeHoldRun',
    'if (target.length === 0) return false',
    '',
  ),
  change(
    'a carried child overrides an ancestor that owns the slot',
    'writeHoldRun',
    'if (at.length < target.length) return false',
    'if (at.length < target.length) continue',
  ),
  change(
    'a raw lift forgets the outer slot',
    'transitionStep',
    'holdWrite(value, before, current, plan, target, owners)',
    'holdWrite(value, before, current, plan)',
  ),
  change(
    'an open field inherits the previous Option',
    'writeHoldRun',
    'plan.holdsOption || !unboundRoot(target, owners)',
    'plan.holdsOption',
  ),
]
