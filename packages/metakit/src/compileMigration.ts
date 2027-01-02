/**
 * Compiled JS lowering for `@doeixd/metakit/migration` (`Compile.migration`).
 *
 * Emits a standalone ES module importing only `@doeixd/metakit/lowered` (and
 * `@doeixd/metakit/lowered/structured` when needed), with read-once `taken`
 * copies for `from` and `supplied`, `when` guard evaluation, `transform`,
 * `hold` for `toSchema`'s held forms, and `taken` + `admits` + `decoded`
 * validation for `toSchema`.
 */
import { nodeOf } from './term.js'
import { Option, SchemaAST } from 'effect'
import { checkOf } from './checkOf.js'
import { collapsedIn } from './collapsedWithin.js'
import { unsaidSite } from './placeBefore.js'
import { admits } from './compileCheck.js'
import type { Held } from './compileHeld.js'
import * as J from './compileJs.js'
import { lower } from './compileNode.js'
import {
  hoist,
  planJs,
  refuse,
  refuser,
  runtime,
  structuredRuntime,
  use,
  useHold,
  type Scope,
  type Unit,
} from './compileScope.js'
import { hostLowered, withProgram, type CompileOptions } from './compileStep.js'
import * as Lowered from './lowered.js'
import * as LoweredStructured from './loweredStructured.js'
import type { Migration } from './migrationTypes.js'
import * as Node from './node.js'
import type { PassMeta } from './passes/error.js'
import * as Front from './passes/front.js'
import { normalized } from './passes/frontOver.js'
import { printableHoldPlan } from './passes/heldPrinted.js'
import { astMayBeKeyed, walkAstOptions, type Walked } from './passes/heldAsts.js'
import * as Path from './path.js'
import { rebuilt } from './schemaRebuild.js'
import { portableCheck, type PortableCheck } from './valueCheck.js'
import { HoldPlan } from './writeHolds.js'
import { writePlanOf } from './writeHoldsOf.js'

const MIGRATION_PASS: PassMeta = { id: 'metakit.js.lowerMigration', version: 12 }

/** Trailing argument for a compiled migration: omitted when `Supplied` declares no keys. */
export type MigrationSuppliedArg<Supplied> = [keyof Supplied] extends [never]
  ? [supplied?: Held<Supplied>]
  : [supplied: Held<Supplied>]

/** Outcome returned by a compiled migration function. */
export type MigrationStepOutcome<To> =
  | { readonly ok: true; readonly value: Held<To> }
  | {
      readonly ok: false
      readonly why:
        | Lowered.Why
        | { readonly _tag: 'State'; readonly at: ReadonlyArray<Lowered.Segment> }
        | {
            readonly _tag: 'Unreadable'
            readonly stage: 'From' | 'Supplied' | 'To'
            readonly at: ReadonlyArray<Lowered.Segment>
            readonly kind: string
          }
    }

/** A compiled `Migration` as a plain JS function over `Held` values. */
export type CompiledMigration<From, To, Supplied = never> = (
  from: Held<From>,
  ...supplied: MigrationSuppliedArg<Supplied>
) => MigrationStepOutcome<To>

const failure = (unit: Unit, why: Readonly<Record<string, unknown>>): J.Js =>
  hoist(unit, 'r', J.value({ ok: false, why }))

const lowerMigrationModule = <From, To, Supplied>(
  m: Migration<From, To, Supplied>,
  front: Front.Front,
): J.Module => {
  const unit: Unit = {
    pass: MIGRATION_PASS,
    imports: new Set(),
    structuredImports: new Set(),
    constants: [],
    guides: new Map(),
    count: 0,
  }

  const fromRebuilt = rebuilt(m.fromSchema)
  const toRebuilt = rebuilt(m.toSchema)
  const toAst = SchemaAST.toType(m.toSchema.ast)
  const suppliedRebuilt = Option.map(m.suppliedSchema, rebuilt)

  const fromPortable = portableCheck(checkOf(fromRebuilt))
  const toPortable = portableCheck(checkOf(toRebuilt))
  const suppliedPortable = Option.map(suppliedRebuilt, s => portableCheck(checkOf(s)))

  const temps: Array<string> = []
  const reads = new Map<string, Walked>()

  const readHeld = (
    segments: ReadonlyArray<string>,
    onRefuse: (detail: string) => never,
  ): Walked => {
    const key = JSON.stringify(segments)
    const cached = reads.get(key)
    if (cached !== undefined) return cached
    const rest = segments.slice(1)
    let walked: Walked
    if (segments[0] === 'from') {
      walked = walkAstOptions(onRefuse, [fromRebuilt.ast], rest)
    } else if (segments[0] === 'supplied' && Option.isSome(suppliedRebuilt)) {
      walked = walkAstOptions(onRefuse, [suppliedRebuilt.value.ast], rest)
    } else {
      walked = { options: Array<boolean>(rest.length + 1).fill(false), leaf: [] }
    }
    reads.set(key, walked)
    return walked
  }

  const scope = (at: string): Scope => {
    const current: Scope = {
      unit,
      at,
      temps,
      elements: new Map(),
      elementAsts: new Map(),
      checked: false,
      root: (segments, path) =>
        segments[0] === 'from'
          ? [J.name('from'), segments.slice(1)]
          : segments[0] === 'supplied'
            ? [J.name('sp'), segments.slice(1)]
            : refuse(
                current,
                `a read of ${Path.format(segments)}, outside from and supplied`,
                path,
              ),
      read: (segments, path) => readHeld(segments, refuser(current, path)),
      mayBeKeyed: (segments, path) =>
        astMayBeKeyed(readHeld(segments, refuser(current, path)).leaf),
    }
    return current
  }

  const emitAdmission = (
    at: string,
    portable: Option.Option<PortableCheck>,
    stage: 'Input' | 'Supplied',
    given: J.Js,
    name: string,
  ): ReadonlyArray<J.Statement> =>
    Option.match(portable, {
      onNone: () => refuse(scope(at), 'a check that has no plain form'),
      onSome: check => {
        const hoisted = hoist(unit, 'c', J.value(check))
        const readName = `${name}Taken`
        return [
          J.constant(readName, J.invoke(use(unit, 'taken'), [hoisted, given, J.value(stage)])),
          J.when(J.not(J.member(J.name(readName), 'ok')), [J.returns(J.name(readName))]),
          J.constant(name, J.member(J.name(readName), 'value')),
          J.when(
            J.not(
              J.binary(
                '&&',
                admits(scope(at), check, J.name(name)),
                J.invoke(use(unit, 'decoded'), [hoisted, J.name(name)]),
              ),
            ),
            [J.returns(failure(unit, { _tag: stage }))],
          ),
        ]
      },
    })

  const emptyTargets = hoist(unit, 't', J.value([]))

  const fromStage: ReadonlyArray<J.Statement> = Option.match(fromPortable, {
    onNone: () => refuse(scope('from check'), 'a check that has no plain form'),
    onSome: check => {
      const owners = hoist(unit, 'k', J.value([[check, []]]))
      return [
        J.constant(
          'fromChecked',
          J.invoke(use(unit, 'written'), [
            owners,
            J.value(undefined),
            J.name('fromGiven'),
            emptyTargets,
          ]),
        ),
        J.when(J.not(J.member(J.name('fromChecked'), 'ok')), [
          J.constant('fw', J.member(J.name('fromChecked'), 'why')),
          J.returns(
            J.record([
              ['ok', J.value(false)],
              [
                'why',
                J.choose(
                  J.binary('===', J.member(J.name('fw'), '_tag'), J.value('Unreadable')),
                  J.record([
                    ['_tag', J.value('Unreadable')],
                    ['stage', J.value('From')],
                    ['at', J.member(J.name('fw'), 'at')],
                    ['kind', J.member(J.name('fw'), 'kind')],
                  ]),
                  J.record([
                    ['_tag', J.value('State')],
                    ['at', J.member(J.name('fw'), 'at')],
                  ]),
                ),
              ],
            ]),
          ),
        ]),
        J.constant('from', J.member(J.name('fromChecked'), 'state')),
      ]
    },
  })
  const suppliedStage: ReadonlyArray<J.Statement> = Option.match(suppliedPortable, {
    onNone: () => [J.constant('sp', J.record([]))],
    onSome: portable =>
      emitAdmission('supplied check', portable, 'Supplied', J.name('suppliedGiven'), 'sp'),
  })

  const whenNode = Front.run(front, nodeOf(m.when))
  const transformNode = Front.run(front, nodeOf(m.transform))

  const guardStage: ReadonlyArray<J.Statement> =
    Node.$is('Lit')(whenNode) && whenNode.value === true
      ? []
      : [
          J.attempt(
            [
              J.constant('g', lower(scope('guard'), whenNode)),
              J.when(J.binary('!==', J.name('g'), J.value(true)), [
                J.returns(
                  J.choose(
                    J.binary('===', J.name('g'), J.value(null)),
                    failure(unit, { _tag: 'Guard', answer: null }),
                    failure(unit, { _tag: 'Guard', answer: false }),
                  ),
                ),
              ]),
            ],
            'error',
            [J.returns(J.invoke(use(unit, 'guardRefused'), [J.name('error')]))],
          ),
        ]

  const loweredTransform = lower(scope('transform'), transformNode, undefined, Option.some(toAst))
  const carried = Option.map(m.keeps.carried, ({ marks, places }) => ({
    marks: lower(scope('transform'), Front.run(front, marks)),
    places: hoist(
      unit,
      'p',
      J.list(
        places.map(({ segments, plan, ast }) =>
          J.record([
            ['segments', J.value(segments)],
            [
              'plan',
              planJs(unit, printableHoldPlan(plan.held, refuser(scope('to hold plan')), [ast])),
            ],
          ]),
        ),
      ),
    ),
  }))

  const invalidOutcome = failure(unit, {
    _tag: 'Invalid',
    origin: { _tag: 'Selection', place: [] },
    at: [],
  })

  const toPlanOpt = writePlanOf(toAst, [])
  const holdStage: ReadonlyArray<J.Statement> = Option.match(toPlanOpt, {
    onNone: () => [J.constant('held', J.name('raw'))],
    onSome: compiled => {
      const printed = printableHoldPlan(compiled.plan, refuser(scope('to hold plan')), [toAst])
      const hoistedPlan = hoist(unit, 'h', planJs(unit, printed))
      // A whole `null` is written anew; any other value keeps the forms it holds.
      const anew = J.invoke(useHold(unit, printed), [J.name('raw'), hoistedPlan])
      // It names no place written, so a refusal says what `Migration.run` says of it.
      const kept = J.invoke(useHold(unit, printed), [J.name('raw'), hoistedPlan, J.name('raw')])
      return [
        J.lets(['held']),
        J.attempt(
          [
            J.run(
              J.assign(
                'held',
                Option.match(carried, {
                  onNone: () =>
                    HoldPlan.$is('Absence')(compiled.plan)
                      ? J.choose(J.binary('===', J.name('raw'), J.value(null)), anew, kept)
                      : kept,
                  onSome: ({ places }) =>
                    J.invoke(use(unit, 'carry'), [
                      useHold(unit, printed),
                      use(unit, 'toOption'),
                      J.name('raw'),
                      hoistedPlan,
                      J.name('marks'),
                      places,
                      J.record([
                        ['from', J.name('from')],
                        ['supplied', J.name('sp')],
                      ]),
                    ]),
                }),
              ),
            ),
          ],
          'holdErr',
          [
            J.returns(
              // Only a target that holds such a place prints the question (`refusesUnsaid`).
              Option.isNone(collapsedIn(toAst))
                ? invalidOutcome
                : J.choose(
                    J.binary('===', J.member(J.name('holdErr'), 'at'), J.value(unsaidSite)),
                    J.invoke(use(unit, 'refused'), [J.name('holdErr')]),
                    invalidOutcome,
                  ),
            ),
          ],
        ),
      ]
    },
  })

  const toStage: ReadonlyArray<J.Statement> = Option.match(toPortable, {
    onNone: () => refuse(scope('to check'), 'a target Schema check that has no plain form'),
    onSome: check => {
      const owners = hoist(unit, 'k', J.value([[check, []]]))
      return [
        J.constant(
          'checked',
          J.invoke(use(unit, 'written'), [
            owners,
            J.value(undefined),
            J.name('held'),
            emptyTargets,
          ]),
        ),
        J.when(J.not(J.member(J.name('checked'), 'ok')), [J.returns(J.name('checked'))]),
        J.returns(
          J.record([
            ['ok', J.value(true)],
            ['value', J.member(J.name('checked'), 'state')],
          ]),
        ),
      ]
    },
  })

  const body: Array<J.Statement> = [
    ...fromStage,
    ...suppliedStage,
    ...(temps.length > 0 ? [J.lets(temps)] : []),
    ...guardStage,
    J.lets(['raw', ...(Option.isSome(carried) ? ['marks'] : [])]),
    J.attempt(
      [
        J.run(J.assign('raw', loweredTransform)),
        ...Option.toArray(carried).map(({ marks }) => J.run(J.assign('marks', marks))),
      ],
      'error',
      [J.returns(J.invoke(use(unit, 'refused'), [J.name('error')]))],
    ),
    ...holdStage,
    ...toStage,
  ]

  return {
    runtime,
    imports: [...unit.imports],
    ...(unit.structuredImports.size === 0
      ? {}
      : { structured: { runtime: structuredRuntime, imports: [...unit.structuredImports] } }),
    constants: unit.constants,
    exported: J.arrow(['fromGiven', 'suppliedGiven'], body),
  }
}

/**
 * Compile a `Migration` to a standalone plain JS function `(from, supplied?) => MigrationStepOutcome<To>`
 * importing only `@doeixd/metakit/lowered`. Compatible with `Compile.source` and `Compile.isCompiled`.
 */
export const migration = <From, To, Supplied>(
  definition: Migration<From, To, Supplied>,
  options?: CompileOptions,
): CompiledMigration<From, To, Supplied> => {
  const program = lowerMigrationModule(definition, normalized(options?.front ?? Front.standard))
  // cast: executing `program` produces the migration's typed function over `Held` values
  const fn = J.executeModule(program, hostLowered, LoweredStructured) as CompiledMigration<
    From,
    To,
    Supplied
  >
  return withProgram(fn, program)
}
