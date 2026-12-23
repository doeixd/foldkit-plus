/**
 * MetaKit DSL authoring toolkit (`@doeixd/metakit/syntax`).
 *
 * Small, orthogonal combinators over the existing MetaKit kernel:
 * - `dual` — data-first / data-last overloads from an `Operation` with an
 *   explicit receiver position (`self: 0 | 1`), preserving operand order,
 *   environment intersection, and null propagation.
 * - `dualLanguage` — derives a dual/pipeable namespace for every operation in
 *   a `Language` without mutating `Expr` prototypes.
 * - `testLanguage` — shared conformance harness running reference JS,
 *   `@doeixd/metakit/artifact` round-trip, fingerprinting, and `Language.readiness`
 *   checks (distinguishing bounded `tested` results from formal proofs).
 */
import { askTable } from './implementationTable.js'
import { checkReaderOptions, orThrow } from './optionReads.js'
import { Effect, Result, Schema } from 'effect'
import * as Artifact from './artifact.js'
import { claimOf, passes } from './comparedCases.js'
import * as Expr from './expr.js'
import type { Language } from './language.js'
import { readiness } from './languageReadiness.js'
import type { Top as OperationTop, OperationImplementations } from './operation.js'
import type { ForeignLowerings, SqlDialect } from './operationSql.js'
import type { Expr as ExprType } from './path.js'

export {
  dual,
  dualLanguage,
  type DualBinary0,
  type DualBinary1,
  type DualFamilies,
  type DualTernary0,
} from './syntaxDual.js'

type FamilyMap = Readonly<Record<string, Readonly<Record<string, OperationTop>>>>

// ---------------------------------------------------------------------------
// 3. Shared DSL TestKit (bounded testing, distinct from formal proof)
// ---------------------------------------------------------------------------

export interface LanguageTestCase<
  Shape extends Readonly<Record<string, Schema.Top>>,
  R extends Schema.Top,
> {
  readonly name: string
  readonly env: Shape
  readonly result: R
  readonly expr: ExprType<{ readonly [K in keyof Shape]: Shape[K]['Type'] }, R['Type']>
  readonly samples: ReadonlyArray<{ readonly [K in keyof Shape]: Shape[K]['Type'] }>
}

/** Type-erased test case accepted by `testLanguage` after `testCase(...)` checks its types. */
export interface AnyLanguageTestCase {
  readonly name: string
  readonly env: Readonly<Record<string, Schema.Top>>
  readonly result: Schema.Top
  readonly expr: ExprType<never, unknown>
  readonly samples: ReadonlyArray<unknown>
}

/** Construct a type-checked test case for `testLanguage`, preserving exact `env` and `result` inference. */
export const testCase = <
  const Shape extends Readonly<Record<string, Schema.Top>>,
  const R extends Schema.Top,
>(
  spec: LanguageTestCase<Shape, R>,
): AnyLanguageTestCase => spec as AnyLanguageTestCase

export interface LanguageCaseReport {
  readonly name: string
  /** Explicitly marked `tested` (bounded differential check), never `proven`. */
  readonly evidence: 'tested'
  readonly fingerprint: Artifact.ArtifactFingerprint
  readonly samplesChecked: number
  readonly jsReady: boolean
  readonly sqlReady: Readonly<Partial<Record<SqlDialect, boolean>>>
}

export interface LanguageTestReport {
  readonly cases: ReadonlyArray<LanguageCaseReport>
  readonly passed: boolean
  readonly failures: ReadonlyArray<string>
}

/**
 * Shared conformance harness for any MetaKit `Language`:
 * for every test case, checks `Artifact.encodeExpr`/`decodeExpr` round-trip,
 * deterministic `Artifact.fingerprint`, differential JS evaluation agreement
 * across `samples`, and `Language.readiness` for JS and optional SQL dialects.
 * No cases, or a case with no `samples`, evaluates nothing and is a failure.
 */
export const testLanguage = <F extends FamilyMap>(options: {
  readonly language: Language<F>
  readonly foreign: OperationImplementations
  readonly lowerings?: ForeignLowerings
  readonly dialects?: ReadonlyArray<SqlDialect>
  readonly cases: ReadonlyArray<AnyLanguageTestCase>
}): Effect.Effect<LanguageTestReport, Artifact.ArtifactError> => {
  const asked = checkReaderOptions(options)
  return Effect.gen(function* () {
    const foreign = askTable(orThrow(asked).foreign, 'testLanguage')
    const reg = yield* Artifact.registry(options.language)
    const reports: Array<LanguageCaseReport> = []
    const failures: Array<string> = []
    // The language is tested where each of its cases is: one with no samples evaluates nothing.
    const claim = claimOf(options.cases)

    for (const [at, tc] of claim.parts.entries()) {
      const encoded = yield* Artifact.encodeExpr(tc.expr)
      const wire: unknown = JSON.parse(JSON.stringify(encoded))
      const decoded = yield* Artifact.decodeExpr(wire, {
        env: tc.env,
        result: tc.result,
        registry: reg,
      })

      const fpOriginal = yield* Artifact.fingerprint(tc.expr)
      const fpDecoded = yield* Artifact.fingerprint(decoded)
      if (fpOriginal !== fpDecoded) {
        failures.push(`${tc.name}: fingerprint changed after codec round-trip`)
      }

      for (let i = 0; i < tc.samples.length; i++) {
        claim.compared(at)
        // cast: AnyLanguageTestCase erases each case's env type, so a sample is typed never here.
        const sample = tc.samples[i] as never
        const expected = Expr.evalResult(tc.expr, sample, { foreign })
        const actual = Expr.evalResult(decoded, sample, { foreign })
        const same =
          Result.isSuccess(expected) && Result.isSuccess(actual)
            ? Object.is(expected.success, actual.success) ||
              JSON.stringify(expected.success) === JSON.stringify(actual.success)
            : Result.isFailure(expected) && Result.isFailure(actual)
              ? expected.failure.reason === actual.failure.reason &&
                expected.failure.at === actual.failure.at
              : false
        if (!same) {
          failures.push(
            `${tc.name} sample[${i}]: decoded evaluation (${JSON.stringify(actual)}) !== reference (${JSON.stringify(expected)})`,
          )
        }
      }

      if (claim.casesOf(at) === 0) {
        failures.push(`${tc.name}: it has no samples, so evaluation was compared on nothing`)
      }

      const jsReadiness = readiness(tc.expr, {
        _tag: 'js',
        foreign,
      })
      if (!jsReadiness.supported) {
        failures.push(
          `${tc.name}: not JS-ready (${jsReadiness.unsupportedNodes.map(u => u.detail).join('; ')})`,
        )
      }

      const sqlReady: Partial<Record<SqlDialect, boolean>> = {}
      for (const dialect of options.dialects ?? []) {
        const r = readiness(tc.expr, {
          _tag: 'sql',
          dialect,
          ...(options.lowerings === undefined ? {} : { lowerings: options.lowerings }),
        })
        sqlReady[dialect] = r.supported
      }

      reports.push({
        name: tc.name,
        evidence: 'tested',
        fingerprint: fpOriginal,
        samplesChecked: tc.samples.length,
        jsReady: jsReadiness.supported,
        sqlReady,
      })
    }

    if (reports.length === 0) {
      failures.push('no cases were given, so nothing of the language was tested')
    }
    return {
      cases: reports,
      passed: passes(failures, [claim]),
      failures,
    }
  })
}
