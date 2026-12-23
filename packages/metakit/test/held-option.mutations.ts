/**
 * Each reader given back the question it asked before: is the value's read
 * another value. Run: `pnpm mutate packages/metakit/test/held-option.mutations.ts`.
 */
const tests = ['packages/metakit/test/held-option.test.ts']
const src = (file: string) => `../src/${file}.ts`

export default [
  {
    name: 'diagnose skips a field whose text reads well formed',
    edits: [
      {
        file: src('temporalDiagnoseFacts'),
        find: '  value !== undefined && !(value instanceof Set) && Option.isNone(heldOption(value))',
        replace:
          "  value !== undefined && !(value instanceof Set) && Option.isNone(heldOption(value)) && !(typeof value === 'string' && !value.isWellFormed())",
      },
    ],
    tests,
  },
  {
    name: 'a payload copies what an Option reads as',
    edits: [
      {
        file: src('historyBudget'),
        find: '      return Option.map(option.value, held => snapshotPayloadOnce(held, depth + 1, ancestors))',
        replace:
          '      return Option.map(Option.filter(option.value, held => held !== null), held => snapshotPayloadOnce(Object.is(held, -0) ? 0 : held, depth + 1, ancestors))',
      },
    ],
    tests,
  },
  {
    name: 'a recorded literal copies a null in an Option as none',
    edits: [
      {
        file: src('historyBudget'),
        find: '      const out = Option.map(option.value, held => cloneCoreLit(held, seen, depth + 1, active))',
        replace:
          '      const out = Option.map(Option.filter(option.value, held => held != null), held => cloneCoreLit(held, seen, depth + 1, active))',
      },
    ],
    tests,
  },
  {
    name: 'two Options are one where either is none',
    edits: [
      {
        file: src('journalSame'),
        find: 'if (proto !== other) return HERE',
        replace: 'if (proto !== other && !(effectOption(a) && effectOption(b))) return HERE',
      },
      {
        file: src('journalSame'),
        find: 'if (left.read !== right?.read) return HERE',
        replace: 'if (Option.getOrNull(a) === Option.getOrNull(b)) return undefined',
      },
    ],
    tests,
  },
  {
    name: 'shrink takes any value a read changes for an Option',
    edits: [
      {
        file: src('temporalShrink'),
        find: '  const option = heldOption(value)',
        replace:
          '  const option = value === undefined ? Option.some(value as never as Option.Option<unknown>) : heldOption(value)',
      },
    ],
    tests,
  },
  {
    name: 'a set is an Option',
    edits: [
      {
        file: src('heldOption'),
        find: '(value) ? Option.some(value) : Option.none()',
        replace: '(value) || value instanceof Set ? Option.some(value as never) : Option.none()',
      },
    ],
    tests,
  },
]
