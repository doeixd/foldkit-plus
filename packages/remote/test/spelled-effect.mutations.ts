/**
 * Each place that asks whether a value from outside is one of Effect's, asking
 * Effect's own predicate again, which a decoded key passes:
 * `pnpm mutate packages/remote/test/spelled-effect.mutations.ts`.
 */
const remote = ['packages/remote/test/spelled-effect.test.ts']
const server = ['packages/remote-server/test/spelled-cause.test.ts']
const asks = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string>,
) => ({ name, edits: [{ file, find, replace }], tests })

export default [
  asks(
    'a Model writes it as an Option',
    '../src/runtimeJson.ts',
    'if (isEffectOption(value))',
    'if (Option.isOption(value))',
    remote,
  ),
  asks(
    'a snapshot refuses it as a secret',
    '../src/redacted.ts',
    'if (isEffectRedacted(current))',
    "if (isEffectRedacted(current) || Object.hasOwn(Object(current), '~effect/Redacted'))",
    remote,
  ),
  asks(
    'a fold compares it as an Option',
    '../src/maintained/definition.ts',
    'isEffectOption(a) && isEffectOption(b)',
    'Option.isOption(a) && Option.isOption(b)',
    remote,
  ),
  asks(
    'a report takes it for a Cause',
    '../../remote-server/src/index.ts',
    'isEffectCause(cause) ? cause',
    'Cause.isCause(cause) ? cause',
    server,
  ),
]
