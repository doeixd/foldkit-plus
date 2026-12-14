/**
 * Pre-write checks and state-path reads emitted by JS lowering (`compileLower.ts`):
 * variant tag/branch checks, inside-Option guards, and missing-parent guards.
 */
import { Option, Result } from 'effect'
import * as J from './compileJs.js'
import { isOptHelper, use, type Unit } from './compileScope.js'
import * as Path from './path.js'
import type { TransitionWrite } from './transitionShape.js'
import { WriteOrder } from './writeStepOrder.js'

/** Read `segments` out of the current step state `s`. */
export const readInState = (unit: Unit, segments: ReadonlyArray<string>): J.Js =>
  segments.reduce<J.Js>(
    (from, segment) => J.invoke(use(unit, 'at'), [from, J.value(segment)]),
    J.name('s'),
  )

/** The checks a write makes of the state before the step, as `variantProblem` makes them. */
export const variantChecks = (
  unit: Unit,
  write: TransitionWrite<unknown, unknown, unknown, unknown>,
  target: J.Js,
  value: J.Js,
): ReadonlyArray<J.Statement> =>
  Result.match(write.variant, {
    onFailure: detail => [J.run(J.invoke(use(unit, 'blocked'), [target, J.value(detail)]))],
    onSuccess: ({ checks, tagWrite }) => [
      ...Option.toArray(tagWrite).map(({ at, tag }) =>
        J.run(
          J.invoke(use(unit, 'keepsTag'), [
            J.name('state'),
            target,
            value,
            J.value(at),
            J.value(tag),
          ]),
        ),
      ),
      ...checks.map(({ at, tag, allowed }) =>
        J.run(
          J.invoke(use(unit, 'variant'), [
            J.name('state'),
            target,
            J.value(at),
            J.value(tag),
            J.value(allowed),
          ]),
        ),
      ),
    ],
  })

/** Refusal guards for writes that target a path inside an `Option` ancestor. */
export const insideOptionChecks = (
  unit: Unit,
  write: TransitionWrite<unknown, unknown, unknown, unknown>,
  target: J.Js,
  options: ReadonlyArray<boolean>,
): ReadonlyArray<J.Statement> => {
  const statements: Array<J.Statement> = []
  for (let k = 1; k < write.target.length; k++) {
    if (!options[k]) continue
    const ancestor = write.target.slice(0, k)
    statements.push(
      J.when(J.invoke(isOptHelper(unit), [readInState(unit, ancestor)]), [
        J.run(
          J.invoke(use(unit, 'blocked'), [
            target,
            J.value(`is inside the Option at "${Path.format(ancestor)}": write the whole value`),
          ]),
        ),
      ]),
    )
  }
  return statements
}

/**
 * Refusal guards for writes under a parent that holds no value. `put` checks this
 * as it stores, so no separate statement is needed when `MissingParent` immediately
 * precedes `Mutate`.
 */
export const missingParentChecks = (
  unit: Unit,
  write: TransitionWrite<unknown, unknown, unknown, unknown>,
  target: J.Js,
): ReadonlyArray<J.Statement> =>
  WriteOrder.indexOf('MissingParent') + 1 === WriteOrder.indexOf('Mutate')
    ? []
    : write.target
        .slice(1)
        .map((_, k) =>
          J.when(
            J.binary(
              '===',
              J.invoke(use(unit, 'read'), [readInState(unit, write.target.slice(0, k + 1))]),
              J.value(null),
            ),
            [
              J.run(
                J.invoke(use(unit, 'blocked'), [
                  target,
                  J.value(
                    `is under "${Path.format(write.target.slice(0, k + 1))}", which holds no value: write the whole value`,
                  ),
                ]),
              ),
            ],
          ),
        )
