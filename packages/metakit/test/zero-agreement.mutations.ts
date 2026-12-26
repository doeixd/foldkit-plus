const tests = ['packages/metakit/test/zero-agreement.test.ts']
const revert = (name: string, file: string, find: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace: find.replace('matchesTag(', 'Object.is(') }],
  tests,
})

export default [
  revert(
    'the receiver and writer skip the signed-zero arm',
    'writeHolds',
    'matchesTag(each, currentTag))\n      if (matched === undefined)',
  ),
  revert(
    'the writer misses a variant-specific field hold',
    'writeHolds',
    'matchesTag(each, currentTag))\n      return matched === undefined',
  ),
  revert(
    'the compiled writer skips the signed-zero arm',
    'loweredHold',
    'matchesTag(each[0], tag)',
  ),
  revert(
    'the compiled writer misses a variant-specific field hold',
    'loweredHold',
    'matchesTag(each[0], currentTag)',
  ),
  revert(
    'a sign change is treated as a new variant',
    'writeStepChecks',
    'matchesTag(held.value, value)',
  ),
  revert(
    'the current variant loses permission for its own field',
    'writeStepChecks',
    'matchesTag(tag, variant)',
  ),
  revert(
    'a compiled tag write cannot change the sign',
    'loweredStep',
    'matchesTag(held.tag, value)',
  ),
  revert(
    'a compiled variant loses permission for its own field',
    'loweredStep',
    'matchesTag(each, held.tag)',
  ),
  revert(
    'intersected signatures disagree over signed zero',
    'variantWrite',
    'prior.allowed.filter(tag => check.allowed.some(other => matchesTag(tag, other)))',
  ),
  revert(
    'the same allowed arm is named twice',
    'variantWrite',
    'if (!allowed.some(seen => matchesTag(seen, value)))',
  ),
  revert(
    'opposite signs hide a conflict between parent variants',
    'variantWrite',
    'matchesTag(ok, bad)',
  ),
  {
    name: 'the compiled storage update erases the new sign of a numeric field',
    edits: [
      {
        file: '../src/loweredStep.ts',
        find: 'same((current as Record<string, unknown>)[last], value)',
        replace: 'matchesTag((current as Record<string, unknown>)[last], value)',
      },
    ],
    tests,
  },
]
