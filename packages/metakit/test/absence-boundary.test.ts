/**
 * How a field holds no value is answered in one place, `absenceOf` (`src/absence.ts`),
 * and every reader asks it. Two questions are not about a field's Schema and stay
 * where they are asked, each listed here with the reason:
 *
 * - `Option.isOption(value)` asks of a held value, not of a Schema, whether it is
 *   an `Option` (a step reads a state, a hash reads a value).
 * - `SchemaAST.isOptional(ast)` asks only whether a struct key may be left out
 *   (the `omitted` form of `absenceOf`), where the reader builds or matches a
 *   record by its keys and does not ask how the value holds no value.
 *
 * A file outside the list that asks either, or a file that asks more times than
 * its entry says, fails; so does an entry that asks fewer times.
 */
import { readFileSync, readdirSync } from 'node:fs'
import ts from 'typescript-6'
import { expect, test } from 'vitest'

const packageDir = new URL('../', import.meta.url)
const srcDir = new URL('src/', packageDir)
const read = (path: string, dir = packageDir) => readFileSync(new URL(path, dir), 'utf8')

/** The modules that answer the question: `absenceOf` and the Schema walk it is built on. */
const kernel: ReadonlySet<string> = new Set(['absence.ts', 'absenceShape.ts'])

const asks = ['Option.isOption', 'SchemaAST.isOptional'] as const
type Ask = (typeof asks)[number]

interface Exception {
  readonly kind: 'held value' | 'key omitted'
  readonly count: number
  readonly because: string
}

const heldValue = (count: number, because: string): Exception => ({
  kind: 'held value',
  count,
  because,
})
const keyOmitted = (count: number, because: string): Exception => ({
  kind: 'key omitted',
  count,
  because,
})

/** Each file, each question it asks outside the kernel, how many times, and why. */
const exceptions: Readonly<Record<string, Partial<Record<Ask, Exception>>>> = {
  'abstract/unordered.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'walks the struct keys of a path and notes that one may be left out',
    ),
  },
  'bundleSlots.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      "reads a bundle slot's Schema as portable data, with a leaf Option read as present; absenceOf counts an Option as holding no value",
    ),
  },
  'checkOf.ts': {
    'SchemaAST.isOptional': keyOmitted(
      3,
      'states whether each tuple position and struct key may be left out in the Check it builds, and refuses an optional rest',
    ),
  },
  'conformanceValues.ts': {
    'Option.isOption': heldValue(
      2,
      'keys a generated value and reads the value inside a generated base: both are data a draw holds, not a Schema',
    ),
    'SchemaAST.isOptional': keyOmitted(
      2,
      'leaves an optional key out of the base it builds, and draws a record with that key left out',
    ),
  },
  'exprRules.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'guards each rule under an optional key so that it holds where the key is left out',
    ),
  },
  'fnBuild.ts': {
    'SchemaAST.isOptional': keyOmitted(1, 'names the parameters a call may leave out'),
  },
  'fnGuardPlan.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      "a variant's tag literal must be a required key, and each field's plan records whether the key may be left out",
    ),
  },
  'fnGuardedCall.ts': {
    'SchemaAST.isOptional': keyOmitted(1, 'records whether an argument may be left out of a call'),
  },
  'heldForms.ts': {
    'Option.isOption': heldValue(
      1,
      'checks that a host value held for an Option form is an Option before it converts the value to its stored form',
    ),
  },
  'inspect.ts': {
    'SchemaAST.isOptional': keyOmitted(1, 'reports each field of a Schema as optional or required'),
  },
  'nodeText.ts': {
    'Option.isOption': heldValue(
      3,
      'walks a held value for its text, a NUL and an unordered number; an Option holds a value to walk into',
    ),
  },
  'operationDerived.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'decides whether a null literal given for an argument that may be left out is passed as a present key',
    ),
  },
  'operationSchema.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      "a variant's `_tag` literal must be a required key to tell the variants apart",
    ),
  },
  'ops/folds.ts': {
    'Option.isOption': heldValue(
      1,
      'a fold that patches a row writes the value back as the row held it, an Option where the row held one',
    ),
  },
  'ops/foreignCall.ts': {
    'Option.isOption': heldValue(1, 'walks a held argument for a number that is not finite'),
  },
  'ops/rec.ts': {
    'SchemaAST.isOptional': keyOmitted(
      5,
      'builds and matches a record by its keys: which may be left out, and which literal fixes a variant',
    ),
  },
  'pairs.ts': {
    'Option.isOption': heldValue(1, 'reads the leaves of a held value, going inside an Option'),
  },
  'path.ts': {
    'Option.isOption': heldValue(
      1,
      'refuses to read a field inside a held Option, which the path accessor was built to avoid',
    ),
  },
  'pathSchema.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'a literal member that tells union variants apart must be a required key',
    ),
  },
  'pathStore.ts': {
    'Option.isOption': heldValue(
      3,
      "`readable` reads a held Option as its value or null, the one reading of a held value evaluation makes, and the store's walk goes through it",
    ),
  },
  'prove/shape.ts': {
    'SchemaAST.isOptional': keyOmitted(
      3,
      "counts a tuple's required positions and passes a key's omission to `readShape`, which merges it with `absenceOf`'s forms",
    ),
  },
  'transitionReplace.ts': {
    'SchemaAST.isOptional': keyOmitted(
      2,
      "builds a variant's record from its keys: a literal tag must be required, and a key left out may be skipped",
    ),
  },
  'transitionStep.ts': {
    'Option.isOption': heldValue(
      2,
      'a write goes through a held Option only where the state holds one at the path, which only the held value tells',
    ),
  },
  'unionDiscriminant.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'a string literal that tells union variants apart must be a required key',
    ),
  },
  'valueCheck.ts': {
    'Option.isOption': heldValue(
      1,
      'tests that a held value is an Option, as `Schema.is` does of an Option Schema',
    ),
  },
  'variantWrite.ts': {
    'SchemaAST.isOptional': keyOmitted(
      1,
      'a variant tag a write names must be a literal at a required key',
    ),
  },
}

/** The questions `text` asks of `Option.isOption` and `SchemaAST.isOptional`, by name and count. */
const asked = (file: string, text: string): Partial<Record<Ask, number>> => {
  const counts: Partial<Record<Ask, number>> = {}
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const name = `${node.expression.text}.${node.name.text}`
      const ask = asks.find(each => each === name)
      if (ask !== undefined) counts[ask] = (counts[ask] ?? 0) + 1
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true))
  return counts
}

const sourceFiles = (): ReadonlyArray<string> =>
  readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts') && !kernel.has(file))

const observed = (): Readonly<Record<string, Partial<Record<Ask, number>>>> =>
  Object.fromEntries(
    sourceFiles()
      .map(file => [file, asked(file, read(file, srcDir))] as const)
      .filter(([, counts]) => Object.keys(counts).length > 0),
  )

test('no module outside the kernel asks how a field holds no value, beyond the listed exceptions', () => {
  const listed = Object.fromEntries(
    Object.entries(exceptions).map(([file, byAsk]) => [
      file,
      Object.fromEntries(Object.entries(byAsk).map(([ask, entry]) => [ask, entry.count])),
    ]),
  )
  expect(observed()).toEqual(listed)
})

test('every exception says why, and names the question it answers', () => {
  const kinds: Readonly<Record<Ask, Exception['kind']>> = {
    'Option.isOption': 'held value',
    'SchemaAST.isOptional': 'key omitted',
  }
  for (const byAsk of Object.values(exceptions)) {
    for (const ask of asks) {
      const entry = byAsk[ask]
      if (entry === undefined) continue
      expect(entry.because.length).toBeGreaterThan(20)
      expect(entry.kind).toBe(kinds[ask])
    }
  }
})
