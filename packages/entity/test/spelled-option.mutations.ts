/**
 * The one answer to what an input's key was given (`Entity.given`), and each
 * reader of it asking Effect's own predicate instead, which a decoded key
 * passes: `pnpm mutate packages/entity/test/spelled-option.mutations.ts`.
 */
const entity = ['packages/entity/test/spelled-option.test.ts']
const form = ['packages/form/test/spelled-option.test.ts']
const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string>,
) => ({ name, edits: [{ file, find, replace }], tests })
/** `given` of what Effect's predicate opens: nothing, or what it says it holds. */
const asksEffect = (value: string) =>
  `(Option.isOption(${value}) ? given(Option.getOrUndefined(${value})) : given(${value}))`

export default [
  edit(
    'an Option is known by a key data can spell',
    '../src/keyValue.ts',
    'if (!isEffectOption(value))',
    'if (!Option.isOption(value))',
    [...entity, ...form],
  ),
  edit(
    'null is nothing',
    '../src/keyValue.ts',
    'if (value === undefined)',
    'if (value === undefined || value === null)',
    entity,
  ),
  edit(
    'a value set asks Effect',
    '../src/write.ts',
    '$match(given(value), {',
    `$match(${asksEffect('value')}, {`,
    entity,
  ),
  edit(
    'a judged relation asks Effect',
    '../src/invariant.ts',
    '$match(given(value[key]), {\n        Nothing',
    `$match(${asksEffect('value[key]')}, {\n        Nothing`,
    entity,
  ),
  edit(
    'a judged field asks Effect',
    '../src/invariant.ts',
    '$match(given(value[key]), {\n      Nothing',
    `$match(${asksEffect('value[key]')}, {\n      Nothing`,
    entity,
  ),
  edit(
    'a filled draft asks Effect',
    '../../form/src/form.ts',
    'Entity.given(given)',
    'Entity.given(Option.isOption(given) ? Option.getOrUndefined(given) : given)',
    form,
  ),
]
