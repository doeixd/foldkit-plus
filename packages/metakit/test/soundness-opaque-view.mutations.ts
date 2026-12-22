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
const options = 'readerOptions.ts'
const policy = 'readerPolicy.ts'

export default [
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
    'view: keys that cannot be listed are none',
    view,
    'attempt(session, () => ownKeys(value))',
    'Option.getOrElse(Option.liftThrowable(ownKeys)(value), () => [])',
  ),
  one(
    'view: every property is enumerable',
    view,
    'enumerable: field.enumerable !== false,',
    'enumerable: true,',
  ),
  one('view: its target can be made non-extensible', view, '      preventExtensions: no,\n', ''),
  one('view: a write to it lands', view, '      set: no,\n      defineProperty: no,\n', ''),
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
    'ops/opaqueView.ts',
    `    toLogicalValue(
      run(view, foreign, (body, at) => evalNode(body, at, foreign, walk, runOpaque)),
      'opaque',
    ),`,
    '    run(view, foreign, (body, at) => evalNode(body, at, foreign, walk, runOpaque)),',
  ),
  one(
    'a step takes the answer of an Opaque as it is given',
    'ops/eval.ts',
    `        : toLogicalValue(
            node.run(env, foreign, (body, at, taken) => evalAs(taken, body, at, foreign, reads)),
            'opaque',
          )`,
    '        : valueOf(node.run(env, foreign, (body, at, taken) => evalAs(taken, body, at, foreign, reads)))',
  ),
  one(
    'rewrite: a call is cut down to its operand',
    policy,
    '  if (call.s === 1) {\n    if (lit.s !== 1)',
    '  if (call.s === 9) {\n    if (lit.s !== 1)',
  ),
  one(
    'rewrite: an operator loses the fields it is not rebuilt with',
    policy,
    "    if (find(ownKeys(obj), key => typeof key !== 'string' || !hasOwn(opKeys, key)) !== undefined)\n      return\n",
    '',
  ),
  one(
    'rejection: a variant without its field passes',
    policy,
    "    return a == null ? REJECTED : freeze({ _tag: 'WrongOperation', attested: a })",
    "    return freeze({ _tag: 'WrongOperation', attested: a ?? [] })",
  ),
  one(
    'rejection: a claim no operation declares passes',
    policy,
    "    const a = optSub(value, 'attested', v => readArr(v, isClaim))",
    "    const a = optSub(value, 'attested', v => readArr<ForeignClaimKind>(v, () => 'total'))",
  ),
  one(
    "rejection: the pair reader asks the caller's own policy",
    'ops/rewritePolicy.ts',
    '  snapshotPolicy(policy)?.diagnose?.(op, claim, foreign) ?? ClaimRejection.PolicyRejected()',
    "  Reflect.get(policy, 'diagnose')(op, claim, foreign) ?? ClaimRejection.PolicyRejected()",
  ),
  one(
    'an Option is read by its prototype though its tag says otherwise',
    options,
    '  if (tag.s > 1 || (tag.s === 1 && tag.v !== (p === noneProto ? noneSample._tag : someSample._tag)))\n    return BAD_OPT\n',
    '',
  ),
  one(
    'foreign: a result is read outside the boundary of its call',
    'ops/foreignCall.ts',
    '    } catch (error) {\n      return Node.failed(op, error)\n    }\n  })',
    '    } catch (error) {\n      throw error\n    }\n  })',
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
