/** `pnpm mutate packages/metakit/test/path-own-names.mutations.ts`. */
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/path-own-names.test.ts'],
})

export default [
  change(
    'a path`s own segments bear no mark',
    'path.ts',
    "segments: made('path-member', [...base.segments]),",
    'segments: [...base.segments],',
  ),
  change(
    'a path`s own ast bears no mark',
    'path.ts',
    "onSome: each => made('path-member', Option.some(each)),",
    'onSome: each => Option.some(each),',
  ),
  change(
    'a path`s own functions bear no mark',
    'path.ts',
    "for (const member of Object.values(members)) made('path-member', member)",
    '',
  ),
  change(
    'a node is data',
    'made.ts',
    "return kind === 'path-member' || kind === 'node'",
    "return kind === 'path-member'",
  ),
  change(
    'an operand of scalars does not name the member',
    'ops/core.ts',
    'if (isPathMember(input)) throw new Error(`[metakit] a literal ${ownNotField(input)}`)',
    '',
  ),
  change(
    'a path`s own function is a field on an accessor',
    'path.ts',
    'Object.hasOwn(pathProto, prop)',
    'false',
  ),
  change(
    'at gives a path with no Schema',
    'path.ts',
    'return child === undefined ? compose(path, make([name])) : child(name)',
    'return compose(path, make([name]))',
  ),
  change(
    'a keyed list finds its key by the path`s own member',
    'ops/arrKeyed.ts',
    'Path.at(each, name).node',
    '(Reflect.get(each, name) as Path.AnyPath).node',
  ),
  change(
    'a removal finds its key by the path`s own member',
    'transitionLists.ts',
    'Path.at(each, key)',
    'Reflect.get(each, key)',
  ),
]
