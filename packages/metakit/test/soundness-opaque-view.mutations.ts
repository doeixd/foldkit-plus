/**
 * Mutations proving `soundness-opaque-view.test.ts` catches each way a
 * caller's own code could see another value than the reader does, and each
 * part of a callback's answer a reader could drop:
 *   `pnpm mutate packages/metakit/test/soundness-opaque-view.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-opaque-view.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

const view = 'callerView.ts'

export default [
  one(
    'view: deleting an absent field fails',
    view,
    'deleteProperty: (_, key) => read(key) === undefined,',
    'deleteProperty: no,',
  ),
  one(
    'view: keeping the prototype fails',
    view,
    'setPrototypeOf: (_, next) => next === proto,',
    'setPrototypeOf: no,',
  ),
  one(
    'view: keeping a field fails',
    view,
    'descriptor(target, key) !== undefined && define(target, key, requested)',
    'false',
  ),
  one(
    'view: a definition can change the target',
    view,
    'descriptor(target, key) !== undefined && define(target, key, requested)',
    'define(target, key, requested)',
  ),
  one(
    'view: the guard sees an extensible shell',
    view,
    '      isExtensible() {',
    '      ignored() {',
  ),
  one(
    'view: own fields remain configurable',
    view,
    'configurable: false,',
    "configurable: key !== 'length',",
  ),
  one(
    'view: closing reads even an unrelated accessor',
    view,
    'put(shell, key, undefined)',
    'put(shell, key, read(key)?.value)',
  ),
  one(
    'view: a class instance is handed over as it is',
    view,
    '  if (!list && proto !== objectProto && proto !== null) session.instance = true\n',
    '  if (!list && proto !== objectProto && proto !== null) return value\n',
  ),
  one(
    'view: a method that needs private state throws out of the reader',
    view,
    '    if (!session.instance || !(error instanceof TypeError)) throw error',
    '    throw error',
  ),
  one(
    "view: a TypeError of the function's own is a refusal",
    view,
    '    if (!session.instance || !(error instanceof TypeError)) throw error',
    '',
  ),
  one(
    'view: a refusal the function catches is forgotten',
    view,
    '    return Option.getOrElse(session.refused, () => made)',
    '    return made',
  ),
  one(
    'view: a path and a guard enumerate a proxy separately',
    view,
    'walk.reads?.shape.ownKeys(value) ?? ownKeys(value)',
    'ownKeys(value)',
  ),
  one(
    'view: keys that cannot be listed are none',
    view,
    'attempt(session, () => walk.reads?.shape.ownKeys(value) ?? ownKeys(value))',
    'Option.getOrElse(Option.liftThrowable(ownKeys)(value), () => [])',
  ),
  one(
    'view: every property is enumerable',
    view,
    'enumerable: field.enumerable !== false,',
    'enumerable: true,',
  ),
  one('view: closing fails', view, 'preventExtensions: close,', 'preventExtensions: no,'),
  one(
    'view: a write to it lands',
    view,
    'set: no,',
    'set: (obj, key, v) => Reflect.set(obj, key, v),',
  ),
  one(
    'view: an Option is handed over as it is',
    view,
    '  if (Option.isSome(whole)) {\n',
    '  if (effectOption(value) !== undefined) return value\n  if (Option.isSome(whole)) {\n',
  ),
  one(
    'view: a value that holds itself is followed',
    view,
    "    if (walk.open.has(value)) return refuse(session, 'a value that holds itself')\n",
    '',
  ),
  one(
    'view: a record is viewed anew at each read',
    view,
    '  if (known !== undefined) return known\n  const part',
    '  const part',
  ),
  one(
    'view: a built-in is a proxy of itself',
    view,
    'whole: isStop(copy) ? Option.none() : Option.some(copy as object)',
    'whole: Option.none()',
  ),
  one(
    'an answer of an Opaque is taken as it is given',
    'node.ts',
    "toLogicalValue(run(held, foreign, evaluate), 'opaque', { originals })",
    'run(held, foreign, evaluate)',
  ),
  one(
    'view: a settled value bypasses the view',
    view,
    "if (typeof value !== 'object' || value === null) return value",
    "if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value",
  ),
  one(
    'view: the changed part is discarded',
    'handedOver.ts',
    'settled(value) || unchanged(view, value, copies)',
    'true',
  ),
  one(
    'view: the unchanged part is copied',
    view,
    'session.originals.set(view, value)',
    'session.made.set(view, view)',
  ),
  one(
    'view: a repeated view becomes two separate lists',
    'handedOver.ts',
    'completed.set(part, result)',
    'completed.set(result, result)',
  ),
  one(
    'view: a caller view escapes in a returned value',
    'logicalWalk.ts',
    'let changed = views.has(value) ||',
    'let changed =',
  ),
  one(
    "rejection: the pair reader asks the caller's own policy",
    'ops/rewritePolicy.ts',
    "const held = madePolicy(policy, 'RewritePolicy.diagnose')\n  return held.diagnose?.(op",
    "return Reflect.get(policy, 'diagnose')?.(op",
  ),
  one(
    'foreign: a result is read outside the boundary of its call',
    'ops/foreignCall.ts',
    "      } catch (error) {\n        const refusal = Node.failed(op, error)\n        return Option.isSome(gave) ? unfit(gave.value, refusal) : faulty('threw', refusal)\n      }\n    }\n    return runAdmitted(frame, invoke)\n  })",
    '      } catch (error) {\n        throw error\n      }\n    }\n    return runAdmitted(frame, invoke)\n  })',
  ),
  one(
    'refusal: the input is admitted as it is',
    'guardExplain.ts',
    '      const failed = throughView(inputRead.value, walk, view =>',
    '      const failed = Option.flatMap(Option.some(inputRead.value), view =>',
  ),
  one(
    'refusal: the supplied values are admitted as they are',
    'guardExplain.ts',
    'throughView(suppliedRead.value, walk, view => admittedBy(accepts, view)) !== true',
    'admittedBy(accepts, suppliedRead.value) !== true',
  ),
]
