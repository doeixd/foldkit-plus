const tests = ['packages/metakit/test/machine-recorded.test.ts']
const each = (name: string, module: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${module}.ts`, find, replace }],
  tests,
})

export default [
  each(
    'compose takes a child nobody recorded',
    'machineMake',
    "ownChild('Machine.compose', name, child)",
    'child as Authentic<typeof child>',
  ),
  each(
    'attach takes a machine nobody recorded',
    'machineMake',
    "ownMachine('Machine.attach', machine)",
    'machine as Authentic<typeof machine>',
  ),
  each(
    'attach takes a child nobody recorded',
    'machineMake',
    "ownChild('Machine.attach', prefix, child)",
    'child as Authentic<typeof child>',
  ),
  each(
    'lift places a machine nobody recorded',
    'machineMake',
    "  ownMachine('Machine.lift', machine)\n",
    '',
  ),
  each(
    'a lazy child gives what nobody recorded',
    'machineMake',
    "ownChild('Machine.lazyChild', prefix, 'default' in mod ? mod.default : mod)",
    "'default' in mod ? mod.default : mod",
  ),
  each(
    'each places a machine nobody recorded',
    'machineEach',
    "  ownMachine('Machine.each', child)\n",
    '',
  ),
  each(
    'a state holds a machine nobody recorded',
    'machineMakeStates',
    '        ownMachine(\n',
    '        ((..._: ReadonlyArray<unknown>) => undefined)(\n',
  ),
  each(
    'mutantsOfMachine reads a machine nobody recorded',
    'mutantMachine',
    "ownMachine('mutantsOfMachine', machine)",
    'machine as never',
  ),
  each(
    'a machine is recorded without its placements',
    'machineMade',
    '  place(machine, places)\n',
    '',
  ),
  each(
    'a lifted child is recorded without its placement',
    'machineMade',
    '  place(lifted, [placement])\n',
    '',
  ),
  each('the arms of a machine take another', 'machineMade', '  freeze(part.transitions)\n', ''),
  each(
    'attach takes a second writer of one part',
    'machineMake',
    'const twice = placedTwice(earlier, places)\n  if (twice !== undefined)\n    throw new Error(\n      `[metakit] Machine.attach',
    'const twice = placedTwice(earlier, places)\n  if (twice !== undefined && false)\n    throw new Error(\n      `[metakit] Machine.attach',
  ),
  each(
    'a mutant is a machine nobody recorded',
    'machineMade',
    "return isAuthentic('machine', machine)\n",
    'return false\n',
  ),
]
