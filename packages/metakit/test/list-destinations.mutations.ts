const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/list-destinations.test.ts'],
})

export default [
  change(
    'skip empty array plans at a destination',
    'writeHoldsOf',
    "if (context === 'held' || context === 'field') return Option.none()",
    'return Option.none()',
  ),
  change(
    'attach an empty array plan to a term',
    'writeHoldsOf',
    "if (context === 'held' || context === 'field') return Option.none()",
    "if (context === 'held') return Option.none()",
  ),
  change(
    'trust an explicit index as a field index',
    'writeHolds',
    'const source = listRows(value)',
    'const source = isTable(value) ? undefined : listRows(value)',
  ),
  change(
    'store an unchanged table at a set with element holds',
    'writeHolds',
    'setHold(next === items ? source : next, previous)',
    'setHold(next === items ? value : next, previous)',
  ),
  change(
    'store a table at a set without element holds',
    'writeHolds',
    'return setHold(source, previous)',
    'return setHold(value, previous)',
  ),
  change(
    'skip projection on a page array',
    'loweredHold',
    'const rows = rowsToHold(value)',
    'const rows = isArray(value) ? value : undefined',
  ),
  change(
    'skip projection in a patch without a field declaration',
    'ops/folds',
    'const rows = rowsToHold(value)',
    'const rows = Array.isArray(value) ? value : undefined',
  ),
  change(
    'a page patch treats an undeclared list as an option',
    'compileRows',
    "spec.isOptField ? 'optionSet' : 'patchList'",
    "'optionSet'",
  ),
  change(
    'a page patch drops the previous key declaration',
    'loweredRows',
    "if (reader.kind === 'held') return pageEdit(reader, () => termRebuild(prior, value))",
    '',
  ),
  change(
    'a page patch requires a term to fit the previous key declaration',
    'loweredRows',
    'termRebuild(prior, value)',
    'reader.rebuild(prior, value)',
  ),
  change(
    'a host patch forgets the Effect Option wrapper',
    'compileStep',
    '  patchList: hostPatchList(effectOptions),',
    '',
  ),
  change(
    'a host patch skips the storage inside a Some',
    'loweredRows',
    'toOption(patchList(inner, value))',
    'toOption(value)',
  ),
  change(
    'an undeclared plain Some is mistaken for an Option',
    'loweredRows',
    "import { effectOption } from './loweredOption.js'",
    "import { optionOf as effectOption } from './loweredOption.js'",
  ),
]
