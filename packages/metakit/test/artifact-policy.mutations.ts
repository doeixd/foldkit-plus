const tests = ['packages/metakit/test/artifact-policy.test.ts']
const change = (
  name: string,
  find: string,
  replace: string,
  file = '../src/artifactDecodeOptions.ts',
) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  change('core permission stays live', ' : names(core)', ' : core'),
  change(
    'foreign list defaults to unrestricted',
    "names(read(policy, 'foreign', 'options.allowlist'))",
    'undefined',
  ),
  change(
    'a decoder reads allowlist twice',
    "const policy = read(options, 'allowlist')",
    "read(options, 'allowlist');const policy=read(options, 'allowlist')",
  ),
  change(
    'policy reads array accessors',
    "if (!d || !hasOwn(d, 'value')) throw new Error()",
    "if (!d) throw new Error();if(!hasOwn(d,'value')) d.value=input[i]",
    '../src/optionReads.ts',
  ),
  change('the environment forgets a slice', 'slices.set(key, d.value.ast)', 'slices.clear()'),
  change(
    'resolver replacement redirects a decode',
    'resolve: resolve.bind(reg)',
    'resolve: (...args) => reg.resolve(...args)',
  ),
  change('the registry runs the caller iterator', 'mapItems(entries)', 'entries'),
]
