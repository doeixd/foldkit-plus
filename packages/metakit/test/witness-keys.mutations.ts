const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/witness-keys.test.ts'],
})
const solver = '../src/prove/witness.ts'
const helper = './support/witness.ts'

export default [
  edit(
    'the abstract replay assigns a witness name through its prototype',
    '../src/abstract/replay.ts',
    'put(named, Path.format(at), held)',
    'named[Path.format(at)] = held',
  ),
  edit(
    'the model assigns a scalar witness through its prototype',
    solver,
    'put(flat, name, read(info.segments))',
    'flat[name] = read(info.segments)',
  ),
  edit(
    'the model assigns an empty record through its prototype',
    solver,
    'put(flat, name, record)',
    'flat[name] = record',
  ),
  edit(
    'a replay drops an empty field name',
    helper,
    'if (path === Path.format([])) continue',
    "if (path === '') continue",
  ),
  edit(
    'a replay assigns a parent through its prototype',
    helper,
    'put(parent, segment, child)',
    'parent[segment] = child',
  ),
  edit(
    'a replay assigns a leaf through its prototype',
    helper,
    'put(parent, segments.at(-1)!, held)',
    'parent[segments.at(-1)!] = held',
  ),
  edit(
    'a replay finds a missing slice on the prototype',
    helper,
    'hasOwn(env, root)',
    'root in env',
  ),
]
