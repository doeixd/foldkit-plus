const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/artifactClaims.ts', find, replace }],
  tests: ['packages/metakit/test/artifact-presence.test.ts'],
})

export default [
  change(
    'a guard forgets which variant selected its field',
    'const raw = Option.orElse(narrowedRaw(narrowed, binder, segments), () => wide)',
    'const raw = wide',
  ),
  change(
    'a guard discards the declaration used by the map body',
    'if (Option.isSome(enclosing) && enclosing.value !== narrowedEndRaw.value)',
    'if (false)',
  ),
  change(
    'a bundle loses presence in the taken arm',
    'visit(entry.then, branch(true))',
    'visit(entry.then, narrowed)',
  ),
  change(
    'a bundle trusts a guard in both branches',
    'visit(entry.otherwise, branch(false))',
    'visit(entry.otherwise, branch(true))',
  ),
  change(
    'a guarded path is reused outside the branch in a bundle',
    'for (const { segments } of presentWhere(nodes, entry.cond, held)) narrows(segments)',
    '',
  ),
]
