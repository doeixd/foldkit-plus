/** Row 247: mutations of each fix of the thirteenth soundness review, each killed by its probe's case. */
const tests = ['packages/metakit/test/written-isolation-247.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    "H-1: the lowered root's copy is not the state",
    'loweredWritten.ts',
    '    if (owned.length === 0) next = copy\n',
    '    if (owned.length === 0) continue\n',
  ),
  one(
    'H-2: a plain Option is opened wherever its shape is found',
    'loweredPlaces.ts',
    '    const held = each === 0 ? undefined : optionHeld(checks)',
    '    const held = each === 0 ? undefined : (optionHeld(checks) ?? [])',
  ),
  one(
    'H-2: a plain Option a check declares is never opened',
    'loweredPlaces.ts',
    '    const option = held === undefined ? undefined : plainOption(current)',
    '    const option = undefined as ReturnType<typeof plainOption>',
  ),
  one(
    "H-2: an earlier owner's declaration at the place is not read",
    'loweredPlaces.ts',
    '        checks = concat(checks, flat([owners[owner]![0]]))',
    '        checks = concat(checks, [])',
  ),
]
