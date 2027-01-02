const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/step.ts', find, replace }],
  tests: ['packages/metakit/test/spec-variant-target.test.ts'],
})

export default [
  edit(
    'borrow an absence from a different variant',
    'place = placeUnder([member], name)',
    'place = placeUnder(place, name)',
  ),
  edit(
    'forget the selected variant below a shared ancestor',
    'place = placeUnder([member], name)',
    'place = placeUnder(at < target.length - 1 ? place : [member], name)',
  ),
  edit(
    'accept a child declared only under another variant',
    'target.slice(0, at + 1).reduce(placeUnder, root).length > 0',
    'false',
  ),
  edit(
    'allow a sibling write to change the tag',
    'tag.value === name && !Option.contains(held, value)',
    'false',
  ),
]
