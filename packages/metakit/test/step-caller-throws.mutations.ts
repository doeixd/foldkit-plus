/**
 * A throw while a step reads what its caller handed it refuses the step: each
 * way one left the step, or a caller's value stayed in the copy, put back.
 *
 * Run: `pnpm mutate packages/metakit/test/step-caller-throws.mutations.ts`
 */
const tests = ['packages/metakit/test/step-caller-throws.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    "a throw at the message's input leaves the step",
    'loweredStep.ts',
    "  } catch {\n    return no(unreadable('Input'))\n  }",
    '  } catch (error) {\n    throw error\n  }',
  ),
  one(
    'an Option at the place is left as the caller gave it where what it holds reads the same',
    'writtenStage.ts',
    'return kept && same(inner, option.held) ? value : someOf(inner)',
    'return same(inner, option.held) ? value : someOf(inner)',
  ),
  one(
    'an empty Option at the place is left as the caller gave it',
    'writtenStage.ts',
    'return kept ? value : noneOf()',
    'return value',
  ),
  one(
    'a place under an Option at the root owes nothing',
    'writtenStage.ts',
    'if (option !== undefined) {',
    'if (option !== undefined && from > 0) {',
  ),
  one(
    'an Option inside an Option is not opened',
    'writtenStage.ts',
    'const inner = along(way, option.held, from)',
    'const inner = last ? way.put(option.held) : along(way, option.held, from)',
  ),
  one(
    'a throw of a check of the copy is taken for a refusal of the value',
    'writtenStage.ts',
    '      if (!isRefusal(thrown)) throw thrown\n',
    '',
  ),
  one(
    'an Option is known by its prototype, not as evaluation knows it',
    'writtenStage.ts',
    'const option = effectOption(value)',
    'const option = Object.getPrototypeOf(value)?._tag === undefined ? undefined : effectOption(value)',
  ),
  one(
    "naming the place of a keyed row runs its key's getter",
    'storedPlace.ts',
    'priorAt(value, current.keyField)',
    '(value as Record<string, unknown>)[current.keyField]',
  ),
  one(
    'naming the place of a revoked proxy throws',
    'storedPlace.ts',
    'readOr(() => isArray(current), false)',
    'isArray(current)',
  ),
  one(
    'naming the place of a lowered refusal reads the value that throws',
    'loweredStoredPlace.ts',
    'readOr(() => tableRead(current), undefined)',
    'tableRead(current)',
  ),
  one(
    'naming the place of a lowered refusal throws of a revoked proxy',
    'loweredStoredPlace.ts',
    'readOr(() => isArray(current), false)',
    'isArray(current)',
  ),
]
