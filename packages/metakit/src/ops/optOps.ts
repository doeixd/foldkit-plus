/**
 * The two operators of `Opt` (`ops/opt.ts`), `null.isNull` and `null.coalesce`, kept apart from
 * its builders so that a reader of terms imports the descriptors alone.
 */
import { coreOp, screensNone } from './coreOp.js'
import { Option } from 'effect'
import * as Node from '../node.js'

export const isNullOp: Node.Op<'null.isNull'> = /* @__PURE__ */ coreOp({
  id: 'null.isNull',
  returns: 'boolean',
  nulls: 'own',
  givesNull: 'never',
  screens: screensNone,
  evaluate: ([value]) => (Node.isRefusal(value) ? value : value === null),
  properties: {},
  total: {},
})

/**
 * `a`, or `b` where `a` is null, as SQL's `coalesce`: where `a` has a value
 * the answer is `a` whatever `b` is, so `b`'s refusal does not reach it.
 */
export const coalesceOp: Node.Op<'null.coalesce'> = /* @__PURE__ */ coreOp({
  id: 'null.coalesce',
  returns: 'operand',
  nulls: 'own',
  givesNull: 'ifEveryOperand',
  screens: screensNone,
  evaluate: ([value, fallback]) => (value === null ? fallback : value),
  properties: { identity: { value: null, side: 'both' }, idempotent: true },
  total: {},
  // A known non-null first operand decides, whatever the fallback holds or refuses.
  partial: (view, args) =>
    args.length === 2
      ? Option.map(
          Option.filter(
            Option.filter(view.known(args[0]!), first => first !== null),
            first => first !== undefined,
          ),
          value => ({ value }),
        )
      : Option.none(),
})
