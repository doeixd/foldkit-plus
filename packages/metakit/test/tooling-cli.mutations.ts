const parseFile = '../src/toolingCliParse.ts'
const fsFile = '../src/toolingCliFs.ts'
const cliFile = '../src/toolingCli.ts'
const tests = ['packages/metakit/test/tooling-cli.test.ts']

export default [
  {
    name: 'validateRawPath rejects ASCII control characters',
    edits: [
      {
        file: parseFile,
        find: '  if (CONTROL_CHAR_RE.test(raw)) {\n    return usageFail(`${label} path must not contain control characters`)\n  }',
        replace:
          '  if (false) {\n    return usageFail(`${label} path must not contain control characters`)\n  }',
      },
    ],
    tests,
  },
  {
    name: 'validateRawPath rejects UNC network paths',
    edits: [
      {
        file: parseFile,
        find: '  if (UNC_PATH_RE.test(raw)) {\n    return usageFail(`${label} path must not be a UNC network path`)\n  }',
        replace:
          '  if (false) {\n    return usageFail(`${label} path must not be a UNC network path`)\n  }',
      },
    ],
    tests,
  },
  {
    name: 'validateRawPath rejects URI schemes other than Windows drive prefixes',
    edits: [
      {
        file: parseFile,
        find: '  if (URI_SCHEME_RE.test(raw) && !WINDOWS_DRIVE_RE.test(raw)) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'parseArgv clamps timeoutMs to <= totalTimeoutMs',
    edits: [
      {
        file: parseFile,
        find: '    const clampedTimeoutMs = Math.min(timeoutMs, totalTimeoutMs)',
        replace: '    const clampedTimeoutMs = timeoutMs',
      },
    ],
    tests,
  },
  {
    name: 'parseTimeoutMs enforces MAX_TIMEOUT_MS upper bound',
    edits: [
      {
        file: parseFile,
        find: '  if (!Number.isSafeInteger(value) || value < MIN_TIMEOUT_MS || value > MAX_TIMEOUT_MS) {',
        replace: '  if (!Number.isSafeInteger(value) || value < MIN_TIMEOUT_MS) {',
      },
    ],
    tests,
  },
  {
    name: 'parseArgv refuses mixed .json and module diff arguments',
    edits: [
      {
        file: parseFile,
        find: '    if (isJsonPath(before) !== isJsonPath(after)) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'resolveContainedPath enforces workspace root containment when allowOutsideRoot is false',
    edits: [
      {
        file: fsFile,
        find: '        if (!options.allowOutsideRoot && isOutsideRoot(realRoot, realTarget)) {\n          throw new Error(\n            `${options.kind} path "${raw}" resolves outside workspace root (pass --allow-outside-root to override)`,\n          )\n        }',
        replace:
          '        if (false) {\n          throw new Error(\n            `${options.kind} path "${raw}" resolves outside workspace root (pass --allow-outside-root to override)`,\n          )\n        }',
      },
    ],
    tests,
  },
  {
    name: 'resolveContainedPath enforces allowlisted entry extensions',
    edits: [
      {
        file: fsFile,
        find: '  return ALLOWED_ENTRY_EXTENSIONS.has(ext)\n    ? undefined\n    : `entry path "${filePath}" has unsupported extension "${ext || \'(none)\'}" (allowed: ${[...ALLOWED_ENTRY_EXTENSIONS].join(\', \')})`',
        replace: '  return undefined',
      },
    ],
    tests,
  },
  {
    name: 'scanJsonDepth rejects nesting depth above MAX_JSON_DEPTH',
    edits: [
      {
        file: fsFile,
        find: '      if (depth > maxDepth) {\n        return Effect.fail(usageError(`manifest JSON exceeds maximum nesting depth (${maxDepth})`))',
        replace:
          '      if (false) {\n        return Effect.fail(usageError(`manifest JSON exceeds maximum nesting depth (${maxDepth})`))',
      },
    ],
    tests,
  },
  {
    name: 'scanJsonDepth ignores brackets and braces inside JSON string literals',
    edits: [
      {
        file: fsFile,
        find: '    if (ch === 34 /* " */) {\n      inString = true\n      continue\n    }',
        replace: '    if (false) {\n      inString = true\n      continue\n    }',
      },
    ],
    tests,
  },
  {
    name: 'parseSafeJson rejects prototype-pollution keys',
    edits: [
      {
        file: fsFile,
        find: '          if (FORBIDDEN_JSON_KEYS.has(key)) {\n            throw new Error(`forbidden JSON key "${key}"`)\n          }',
        replace:
          '          if (false) {\n            throw new Error(`forbidden JSON key "${key}"`)\n          }',
      },
    ],
    tests,
  },
  {
    name: 'readRegularFileCapped rejects files exceeding MAX_FILE_BYTES',
    edits: [
      {
        file: fsFile,
        find: '    if (st.size > maxBytes) {\n      throw new Error(`file exceeds ${maxBytes} byte limit`)\n    }',
        replace:
          '    if (false) {\n      throw new Error(`file exceeds ${maxBytes} byte limit`)\n    }',
      },
      {
        file: fsFile,
        find: '      if (total > maxBytes) {\n        throw new Error(`file exceeds ${maxBytes} byte limit`)\n      }',
        replace:
          '      if (false) {\n        throw new Error(`file exceeds ${maxBytes} byte limit`)\n      }',
      },
    ],
    tests,
  },
  {
    name: 'evidenceFileName rejects invalid evidence keys',
    edits: [
      {
        file: fsFile,
        find: "  if (match === null) {\n    return Effect.fail(\n      storeError(method, 'invalid evidence key: expected ev:sha256:<64 lowercase hex>', key),\n    )\n  }",
        replace: '  if (match === null) return Effect.succeed(`${key}.json`)',
      },
    ],
    tests,
  },
  {
    name: 'inspectEvidenceEntry refuses non-file entries in evidence directory',
    edits: [
      {
        file: fsFile,
        find: "        if (!st.isFile()) {\n          throw storeError(method, 'refusing non-file entry in evidence store', key)\n        }",
        replace:
          "        if (false) {\n          throw storeError(method, 'refusing non-file entry in evidence store', key)\n        }",
      },
    ],
    tests,
  },
  {
    name: 'runCli returns exit code 2 on CLI errors',
    edits: [
      {
        file: cliFile,
        find: '        writeErr(formatCliError(failure, jsonOnError))\n        return 2 as const',
        replace:
          '        writeErr(formatCliError(failure, jsonOnError))\n        return 0 as const',
      },
    ],
    tests,
  },
  {
    name: 'runCli verify propagates report.exitCode (1 on failure)',
    edits: [
      {
        file: cliFile,
        find: '        writeOut(Tooling.formatVerify(report, { json }))\n        return report.exitCode',
        replace:
          '        writeOut(Tooling.formatVerify(report, { json }))\n        return 0 as const',
      },
    ],
    tests,
  },
]
