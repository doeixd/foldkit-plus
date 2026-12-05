// Readers of a Schema's own AST see a keyed list as a list (W12 item 42): each reader's unwrap dropped.
const src = (file: string) => `../src/${file}`
const test = 'packages/metakit/test/keyed-readers.test.ts'

export default [
  {
    name: 'conformanceValues draws a keyed list as nothing but its declaration',
    edits: [
      {
        file: src('conformanceValues.ts'),
        find: 'if (Option.isSome(held)) {\n    const rows = isHeldList(baseValue) ? baseValue.toArray() : undefined',
        replace:
          'if (false && Option.isSome(held)) {\n    const rows = isHeldList(baseValue) ? baseValue.toArray() : undefined',
      },
    ],
    tests: [test],
  },
  {
    name: 'conformanceValues synthesizes no base for a keyed list',
    edits: [
      {
        file: src('conformanceValues.ts'),
        find: 'return Option.getOrUndefined(heldOf(ast, synthesizeBase(held.value.list, depth + 1)))',
        replace: 'return undefined',
      },
    ],
    tests: [test],
  },
  {
    name: 'prove/shape reads a keyed list as its declaration',
    edits: [
      {
        file: src('prove/shape.ts'),
        find: 'if (Option.isSome(keyed)) {\n      held = current',
        replace: 'if (false && Option.isSome(keyed)) {\n      held = current',
      },
    ],
    tests: [test],
  },
  {
    name: 'prove/witness leaves a keyed list as an array',
    edits: [
      {
        file: src('prove/witness.ts'),
        find: 'const { held } = info\n  return held === undefined',
        replace: 'const { held } = info\n  return true || held === undefined',
      },
    ],
    tests: [test],
  },
  {
    name: 'artifactKinds reads the declaration',
    edits: [
      {
        file: src('artifactKinds.ts'),
        find: 'const ast = readerAst(declared)',
        replace: 'const ast = declared',
      },
    ],
    tests: [test],
  },
  {
    name: 'checkOf tests a keyed list whole',
    edits: [
      {
        file: src('checkOf.ts'),
        find: 'if (Option.isSome(keyed)) return readList(',
        replace: 'if (false) return readList(',
      },
    ],
    tests: [test],
  },
  {
    name: 'checkOf reads the key check as a rule it cannot state',
    edits: [
      {
        file: src('checkOf.ts'),
        find: 'check => check.annotations?.representation?.id !== KEYED_ANNOTATION_KEY',
        replace: 'check => true',
      },
    ],
    tests: [test],
  },
  {
    name: 'a keyed list check admits an array',
    edits: [
      {
        file: src('valueCheck.ts'),
        find: 'check.keyed === undefined\n      ?',
        replace: 'true\n      ?',
      },
    ],
    tests: [test],
  },
  {
    name: 'a keyed list check admits a Keyed of another key',
    edits: [
      {
        file: src('valueCheck.ts'),
        find: 'value.keyField === check.keyed &&',
        replace: 'true &&',
      },
    ],
    tests: [test],
  },
  {
    name: 'operationSchema describes the declaration',
    edits: [
      {
        file: src('operationSchema.ts'),
        find: 'const ast = readerAst(declared)',
        replace: 'const ast = declared',
      },
    ],
    tests: [test],
  },
  {
    name: 'fnGuardPlan plans the declaration',
    edits: [
      {
        file: src('fnGuardPlan.ts'),
        find: 'const ast = readerAst(declared)',
        replace: 'const ast = declared',
      },
    ],
    tests: [test],
  },
  {
    name: 'fnGuardPlan counts the key check as one it cannot state',
    edits: [
      {
        file: src('fnGuardPlan.ts'),
        find: '!Option.contains(check.id, KEYED_ANNOTATION_KEY)',
        replace: 'true',
      },
    ],
    tests: [test],
  },
  {
    name: 'inspect reads the declaration',
    edits: [
      {
        file: src('inspect.ts'),
        find: 'current = readerAst(current)',
        replace: 'current = current',
      },
    ],
    tests: [test],
  },
]
