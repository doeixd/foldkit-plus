/**
 * What a Schema bounds (a number's range, a length) is read in one place, the
 * Schema half of the Shape fact (`passes/shapeSchema.ts`), from the checks
 * table. This test fails when another module reads a check's bound itself:
 * imports a reader of the checks table, or reads a bound out of a check's
 * payload. The modules listed below read a check for another reason, each
 * named, and a maker hands a payload's bounds on to a check's constructor and
 * compares none.
 */
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { mutatedText } from '../../../scripts/mutation-plugin.mjs'

const srcDir = new URL('../src/', import.meta.url)

/** Names of the checks table that read what a check says, bounds included. */
const checkReaders = [
  'readNumericCheck',
  'readTextCheck',
  'readSqliteTextCheck',
  'NumericCheck',
  'TextCheck',
  'SqliteTextCheck',
  'finiteNum',
]

const allowed: Readonly<Record<string, string>> = {
  'passes/shapeSchema.ts': 'the Schema half of the Shape fact',
  'passes/shapeKind.ts':
    'asks only whether a number is an integer or finite, to fit a foreign argument',
  'schemaChecks.ts': 'the checks table',
  'schemaNumericChecks.ts': 'the checks table',
  'schemaAdmits.ts': 'asks only whether a number is an integer or finite',
  'checkOf.ts': 'writes each check as one rule of the step’s portable check, bound for bound',
  'sqlCheckExact.ts': 'writes each check as SQL, bound for bound',
  'operationSchema.ts': 'describes each check in words',
}

/** Modules that build a check from its stored payload: they may name a bound to pass it on, and decide nothing by it. */
const makers: Readonly<Record<string, string>> = {
  'schemaRebuild.ts': 'gives each payload whole to the constructor of the check it names',
}

const sources = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
  .map(path => path.replaceAll('\\', '/'))
  .filter(path => path.endsWith('.ts'))
  .map(path => [path, mutatedText(fileURLToPath(new URL(path, srcDir)))] as const)

const importsFromTable = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'[./]*schemaNumericChecks\.js'/g)].flatMap(
    ([, names]) =>
      names!
        .split(',')
        .map(name => name.replace(/\btype\b/, '').trim())
        .filter(name => checkReaders.includes(name)),
  )

const bound = String.raw`(?:min|max)(?:Length|CodePoints)|(?:exclusiveM|m)(?:inimum|aximum)`
/** A bound read out of a check's payload: `payload['maximum']`, `payload.minLength`, or a list of their keys. */
const payloadBound = new RegExp(
  String.raw`payload(?:\[['"]|\??\.)(?:${bound})\b|\[\s*['"](?:${bound})['"]\s*,\s*['"](?:${bound})['"]`,
)

it('no module but the Schema half reads a bound from a check', () => {
  const readers = sources.flatMap(([path, text]) =>
    importsFromTable(text).length > 0 && !(path in allowed) ? [path] : [],
  )
  expect(readers).toEqual([])
  const payloadReads = sources.flatMap(([path, text]) =>
    /representation/.test(text) && payloadBound.test(text) && !(path in allowed) ? [path] : [],
  )
  expect(payloadReads).toEqual(Object.keys(makers))
})

/** A bound of a payload on either side of a comparison. */
const comparedBound = new RegExp(
  String.raw`payload\.(?:${bound})\s*(?:[<>]|[=!]=)|(?:[<>]=?|[=!]==?)\s*payload\.(?:${bound})\b`,
)

it.each(Object.keys(makers))('%s passes a bound on and compares none', path => {
  expect(sources.find(([each]) => each === path)?.[1]).not.toMatch(comparedBound)
})

it('lists only modules that still read the checks table', () => {
  const stale = Object.keys(allowed).filter(path => {
    const text = sources.find(([each]) => each === path)?.[1]
    return (
      text === undefined ||
      (importsFromTable(text).length === 0 &&
        !/export const (?:readNumericCheck|readCheck)\b/.test(text))
    )
  })
  expect(stale).toEqual([])
})
