/** A parameter consumes the value it validates. A decode's output may omit extras. */
import { Result } from 'effect'
import { facts, freeze } from './platform.js'
import { handOver } from './handedOver.js'
import { readOf, type CallFrame } from './foreignFrame.js'
import { isRefusal, Refusal, type ForeignSchemaCheck } from './nodeOps.js'
import { compileReceiver } from './receiver.js'

/** One admission pass supplies either the actual argument or its diagnostic. */
interface ForeignParameter extends Pick<ForeignSchemaCheck, 'is'> {
  readonly prepare: Result.Result<
    (value: unknown, frame?: CallFrame) => Result.Result<unknown, string | Refusal>,
    Refusal
  >
}

// A filter may retain a Date or Set and mutate it even after the call returns.
export const validate = (guard: ForeignSchemaCheck, held: unknown) =>
  handOver(held, input => guard.admit(input))

const parameters = /* @__PURE__ */ facts<ForeignSchemaCheck, ForeignParameter>() // state: one receiver for the lifetime of its immutable guard

// An unchecked operation can reach a reader before Operation.validate.
const receiverFor = (guard: ForeignSchemaCheck) => {
  try {
    return compileReceiver(guard.ast)
  } catch {
    return Result.fail(
      new Refusal({
        reason: 'unsupported',
        at: 'receiver',
        detail: 'cannot prepare this declaration',
      }),
    )
  }
}

/** Only readers that consume or prove a parameter retain the hold planner. */
export const parameterOf = (guard: ForeignSchemaCheck): ForeignParameter => {
  const known = parameters.get(guard)
  if (known !== undefined) return known
  const prepare: ForeignParameter['prepare'] = Result.map(
    receiverFor(guard),
    receive => (value, frame) => {
      try {
        const held = receive(value, frame === undefined ? undefined : readOf(frame))
        if (isRefusal(held)) return Result.fail(held)
        const checked = validate(guard, held)
        return Result.isFailure(checked) ? checked : Result.succeed(held)
      } catch (error) {
        return Result.fail(isRefusal(error) ? error : 'the argument check threw')
      }
    },
  )
  const checkValue = (value: unknown) => Result.flatMap(prepare, run => run(value))
  if (Result.isFailure(prepare)) freeze(prepare.failure)
  freeze(prepare)
  const parameter = freeze({ prepare, is: (value: unknown) => Result.isSuccess(checkValue(value)) })
  parameters.set(guard, parameter)
  return parameter
}
