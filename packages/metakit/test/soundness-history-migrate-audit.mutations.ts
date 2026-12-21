/**
 * Mutation spec for W12 item 80(d) History/Migration audit findings A2 & B5:
 * `pnpm mutate packages/metakit/test/soundness-history-migrate-audit.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-history-migrate-audit.test.ts']

export default [
  {
    name: 'A2: a generated history drops a bound named __proto__',
    edits: [
      {
        file: '../src/historyBuild.ts',
        find: `    setOwnSafe(out, key, val)
  }
  return Effect.succeed(Object.freeze(out))
}

const cloneFiniteAssumptions`,
        replace: `    out[key] = val
  }
  return Effect.succeed(Object.freeze(out))
}

const cloneFiniteAssumptions`,
      },
    ],
    tests,
  },
  {
    name: 'A2: marker normalization drops a field named __proto__',
    edits: [
      {
        file: '../src/historyRedactedMarkers.ts',
        find: `        setOwnSafe(out, key, val)`,
        replace: `        out[key] = val`,
      },
    ],
    tests,
  },
  {
    name: 'A2: carry drops a field named __proto__',
    edits: [
      {
        file: '../src/migrationMake.ts',
        find: `      put(
        fields,
        name,
        Path.make([...from.segments, name], Option.some(fromProp.type), from.node.bound),
      )`,
        replace: `      fields[name] = Path.make(
        [...from.segments, name],
        Option.some(fromProp.type),
        from.node.bound,
      )`,
      },
    ],
    tests,
  },
  {
    name: 'B2: record reads the message tag again to name the command',
    edits: [
      {
        file: '../src/historyRecord.ts',
        find: `  const tag = nameOf(read.arm)`,
        replace: `  const tag = Reflect.get(message as object, '_tag') as TagOf<M>`,
      },
    ],
    tests,
  },
  {
    name: 'B2: a rejected command forgets the arm dispatch looked up',
    edits: [
      {
        file: '../src/historyRecord.ts',
        find: `      named = Option.some(nameOf(arm))`,
        replace: `      nameOf(arm)`,
      },
    ],
    tests,
  },
  {
    name: "B2: the entry holds the caller's input, not the copy that ran",
    edits: [
      {
        file: '../src/historyRecord.ts',
        find: `  const input = Option.getOrElse(inputCopy, () => read.input)`,
        replace: `  const input = read.input`,
      },
    ],
    tests,
  },
  {
    name: "B2: the recording starts from the caller's own state",
    edits: [
      {
        file: '../src/historyRecord.ts',
        find: `    start: held,`,
        replace: `    start,`,
      },
    ],
    tests,
  },
  {
    name: 'B2: an input unreadable once and readable later is recorded',
    edits: [
      {
        file: '../src/historyRecord.ts',
        find: `    if (!refusedAlike)`,
        replace: `    if (false && !refusedAlike)`,
      },
    ],
    tests,
  },
  {
    name: 'A2: computePins assigns arms[tag] directly on {} (loses __proto__)',
    edits: [
      {
        file: '../src/historyRecord.ts',
        find: `      setOwnSafe(arms, tag, hashed)`,
        replace: `      arms[tag] = hashed`,
      },
    ],
    tests,
  },
  {
    name: 'A2: computePins skips Object.hasOwn check on machine.transitions',
    edits: [
      {
        file: '../src/historyRecord.ts',
        find: `    for (const tag of uniqueArms) {
      if (!Object.hasOwn(machine.transitions, tag)) continue
      const arm = machine.transitions[tag] as Transition<unknown, unknown, unknown, unknown>`,
        replace: `    for (const tag of uniqueArms) {
      const arm = machine.transitions[tag] as
        | Transition<unknown, unknown, unknown, unknown>
        | undefined
      if (arm === undefined) continue`,
      },
    ],
    tests,
  },
  {
    name: 'A2: crossSegment skips executed-arm pin coverage check and uses only segment.pins.arms keys',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: `    const executedArms: Array<string> = []
    for (let i = 0; i < segment.entries.length; i++) {
      const cmd = segment.entries[i]!.command
      if (cmd._tag === 'Sent') {
        if (!hasOwn(segment.pins.arms, cmd.arm)) {
          return yield* new CrossSegmentError({
            reason: 'drifted-pins',
            detail: \`segment is missing arm pin "\${cmd.arm}" for executed entry \${i}\`,
          })
        }
        executedArms.push(cmd.arm)
      }
    }
    const allArms = [...new Set([...executedArms, ...Object.keys(segment.pins.arms)])]`,
        replace: `    const allArms = Object.keys(segment.pins.arms)`,
      },
    ],
    tests,
  },
  {
    name: 'A2: pinsMatch skips missing expected foreign pin check',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: `  for (const opId of Object.keys(expected.foreign)) {
    if (!hasOwn(recorded.foreign, opId)) {
      return Option.some(\`segment is missing foreign pin "\${opId}"\`)
    }
  }`,
        replace: `  for (const opId of Object.keys(expected.foreign)) {
    if (false && !hasOwn(recorded.foreign, opId)) {
      return Option.some(\`segment is missing foreign pin "\${opId}"\`)
    }
  }`,
      },
    ],
    tests,
  },
  {
    name: 'B5: upcastCommand reads command.input a second time inside checkPart',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: `    const checked = checkPart(
      checkerOf(rebuilt(inSchema)),
      rawInput,
      inSchema.ast,
      migration,
      arm,
      'Input',
    )`,
        replace: `    const checked = checkPart(
      checkerOf(rebuilt(inSchema)),
      command.input,
      inSchema.ast,
      migration,
      arm,
      'Input',
    )`,
      },
    ],
    tests,
  },
  {
    name: 'B5: upcastCommand reads command.supplied a second time inside checkPart',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: `    const checked = checkPart(
      checkerOf(rebuilt(supSchema)),
      rawSupplied,
      supSchema.ast,
      migration,
      arm,
      'Supplied',
    )`,
        replace: `    const checked = checkPart(
      checkerOf(rebuilt(supSchema)),
      command.supplied,
      supSchema.ast,
      migration,
      arm,
      'Supplied',
    )`,
      },
    ],
    tests,
  },
  {
    name: 'B5: upcastCommand reads command.input without try/catch guard',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: `  let rawInput: unknown
  try {
    rawInput = command.input
  } catch {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm,
        why: 'Input',
        at: [],
        reason: 'command.input getter threw',
      }),
    )
  }`,
        replace: `  const rawInput: unknown = command.input`,
      },
    ],
    tests,
  },
  {
    name: 'B5: crossSegment bypasses readForeignOnce and reads options.foreign twice',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: `    const foreignResult = readForeignOnce(options)
    if (Result.isFailure(foreignResult)) {
      return yield* new MigrationRefused({
        why:
          foreignResult.failure === 'threw'
            ? MigrationWhy.Unreadable({ stage: 'Supplied', at: [] })
            : MigrationWhy.Supplied({ at: [] }),
      })
    }
    const foreign = foreignResult.success`,
        replace: `    const foreign = options?.foreign === undefined ? undefined : options.foreign`,
      },
    ],
    tests,
  },
]
