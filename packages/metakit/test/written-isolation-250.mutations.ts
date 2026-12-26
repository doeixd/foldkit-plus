/** Row 250: mutations of each fix of the fourteenth soundness review, each killed by its probe's case or the law. */
const tests = ['packages/metakit/test/written-isolation-250.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    'M-1: the way to a carried place under an unbound root is read as given',
    'writtenStage.ts',
    'kept: !unbound,',
    'kept: true,',
  ),
  one(
    'M-1: a getter on the way is read as data',
    'writtenStage.ts',
    "    if (!hasOwn(descriptor, 'value')) return new Stop<Segment>([name], undefined)\n",
    '',
  ),
  one(
    'M-1: the lowered State stage reads the way under an unbound root as given',
    'loweredWritten.ts',
    '      if (unbound) {\n',
    '      if (false) {\n',
  ),
  one(
    'M-1: the lowered way copies a getter on it',
    'loweredWritten.ts',
    "    if (!hasOwn(descriptor, 'value')) return new Stop<Segment>([name], undefined)\n",
    '',
  ),
  one(
    'M-1: the lowered way passes a keyed table no Schema declares',
    'loweredWritten.ts',
    "  if (claimsTable(value)) return new Stop<Segment>([], 'a keyed list no Schema above it declares')\n",
    '',
  ),
  one(
    "M-2: a message's tag is read by get",
    'loweredStep.ts',
    "    held = ownData(message, '_tag')",
    '    held = (message as Record<string, unknown>)._tag',
  ),
  one(
    "M-2: a message's input is read by get",
    'loweredStep.ts',
    "    input = ownData(message, 'input')",
    '    input = (message as Record<string, unknown>).input',
  ),
  one(
    "M-2: a message's input getter is taken as its input",
    'loweredStep.ts',
    "  if (input === ACCESSOR) return no({ _tag: 'Input' })\n",
    '',
  ),
  one(
    "M-2: the host's supplied values are read by get",
    'loweredStep.ts',
    "ownData(options, 'supplied')",
    '(options as Record<string, unknown>).supplied',
  ),
  {
    ...one(
      "M-2: a supplied getter in the host's options is taken as its values",
      'loweredStep.ts',
      "  if (supplied === ACCESSOR) return no({ _tag: 'Supplied' })\n",
      '',
    ),
    survives:
      'equivalent in every verdict: supplied values are always checked against a struct (an arm that declares none against an empty one), which refuses the marker a getter leaves as `Supplied`, the refusal this line gives; it keeps the marker from reaching a step at all',
  },
  one(
    "M-2: a throw while a message's supplied is looked for escapes",
    'loweredStep.ts',
    "  try {\n    // reads the chain: an inherited `supplied` is refused too\n    if ('supplied' in message) return no({ _tag: 'Supplied' })\n  } catch {\n    return no(unreadable('Supplied'))\n  }\n",
    "  if ('supplied' in message) return no({ _tag: 'Supplied' })\n",
  ),
  one(
    "M-2: the host's foreign implementations are read by get at each evaluation",
    'transitionRun.ts',
    'stepWith(evaluateWith(foreign.success),',
    'stepWith((node, env, takes) => evaluateWith(options?.foreign)(node, env, takes),',
  ),
  one(
    "M-2: a throw while the host's foreign implementations are read escapes",
    'optionReads.ts',
    '  } catch {\n    return { ok: false }\n  }',
    '  } catch (error) {\n    throw error\n  }',
  ),
  one(
    'M-2: a throw while a loaded transition checks its input escapes',
    'transitionStep.ts',
    '  try {\n    admitted = admittedBy(transition.accepts[part], read)\n  } catch {\n    return Result.fail(new Refused({ why: unreadable(stage) }))\n  }\n',
    '  admitted = admittedBy(transition.accepts[part], read)\n',
  ),
  one(
    "M-2: the lowered copy asks a value's prototype chain by `in`",
    'effectValue.ts',
    'byEffect(value) && found(protoOf(value), mark) !== undefined',
    "typeof value === 'object' && value !== null && mark in value",
  ),
  one(
    "M-2: the host's options are not asked for supplied values before they are read",
    'loweredStep.ts',
    "const given = 'supplied' in options",
    "const given = hasOwn(options, 'supplied')",
  ),
  one(
    "M-2: supplied values the host's options only inherit count as none",
    'loweredStep.ts',
    'if (given && supplied === undefined &&',
    'if (false &&',
  ),
  one(
    'M-2: a host that supplies undefined is refused as one whose options inherit it',
    'loweredStep.ts',
    " && !hasOwn(options, 'supplied')) {",
    ') {',
  ),
  one(
    'M-3: the compiled stages read the input as given, not its copy',
    'compileLower.ts',
    "          J.constant(bound, J.member(J.name(read), 'value')),",
    '          J.constant(bound, from),',
  ),
  one(
    "M-3: the compiled stage's read refusal is not returned",
    'compileLower.ts',
    "          J.when(J.not(J.member(J.name(read), 'ok')), [J.returns(J.name(read))]),\n",
    '',
  ),
  one(
    "L-1: a refused start's message is decoded from the value as given",
    'machineStart.ts',
    '    const decoded = Schema.decodeUnknownResult(Schema.make<Schema.Codec<unknown>>(type))(copy, {',
    '    const decoded = Schema.decodeUnknownResult(Schema.make<Schema.Codec<unknown>>(type))(value, {',
  ),
]
