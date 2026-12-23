/**
 * A fix is done when its class cannot recur (AGENTS.md "Fixing a finding",
 * "Remove the class, not the instance"; plan rule 42), and its commit says
 * how. A message whose subject starts with `fix` needs, in its body, either
 *
 *   Class: <the rule, seam or cause it falls under>; <how the class is
 *          removed: construction, one answer, or a guard naming its test or census>
 *   Slip: <why this is a one-off no class covers>
 *
 * A `Class:` line (with the lines that continue it, up to a blank line) names
 * construction, one answer, or a guard; a guard names the test or census that
 * holds the class (a `*.test.ts`, `*.test-d.ts` or `*.mutations.ts` path, or
 * the word census or ratchet). A `Slip:` line gives a reason of a few words.
 * Lines starting with `#` are Git's comments and are not read.
 *
 *   node scripts/commit-message-check.mjs <file>          the commit-msg hook's form
 *   node scripts/commit-message-check.mjs --message <text>
 *   node scripts/commit-message-check.mjs --range <a..b>  every commit in a range made after the rule's
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFlags, takeArguments } from './flags.mjs'

const root = resolve(import.meta.dirname, '..')

const isFix = /^fix\b/i
const ways = /\b(?:construction|constructed|unrepresentable|one answer|guard)\b/i
const guard = /\bguard\b/i
const guardNamed = /[\w./-]+\.(?:test|test-d|mutations|browser\.test)\.ts\b|\bcensus\b|\bratchet\b/i

/** Each paragraph-continued field `Name:` of a body, by name (the first of each). */
const fieldsOf = body => {
  const fields = new Map()
  let current
  for (const line of body.split('\n')) {
    const field = /^(Class|Slip):\s*(.*)$/.exec(line)
    if (field !== null) {
      current = fields.has(field[1]) ? undefined : field[1]
      if (current !== undefined) fields.set(current, field[2])
    } else if (line.trim() === '') {
      current = undefined
    } else if (current !== undefined) {
      fields.set(current, `${fields.get(current)} ${line.trim()}`)
    }
  }
  return fields
}

/** What a commit message lacks; empty when it passes. */
export const problemsOf = message => {
  const lines = message
    .replaceAll('\r\n', '\n')
    .split('\n')
    .filter(line => !line.startsWith('#'))
  const subject = lines.find(line => line.trim() !== '') ?? ''
  if (!isFix.test(subject.trim())) return []
  const fields = fieldsOf(lines.slice(lines.indexOf(subject) + 1).join('\n'))
  const klass = fields.get('Class')
  const slip = fields.get('Slip')
  if (klass === undefined && slip === undefined) {
    return [
      'a fix needs a "Class:" line (the rule, seam or cause, and how the class is removed: construction, one answer, or a guard with its test or census) or a "Slip:" line saying why it is a one-off',
    ]
  }
  const problems = []
  if (klass !== undefined) {
    if (!ways.test(klass)) {
      problems.push(
        'the "Class:" line does not say how the class is removed: construction, one answer, or a guard',
      )
    } else if (
      guard.test(klass) &&
      !/\b(?:construction|one answer)\b/i.test(klass) &&
      !guardNamed.test(klass)
    ) {
      problems.push(
        'the "Class:" line names a guard but not its test or census (a *.test.ts path, or the census)',
      )
    }
  }
  if (klass === undefined && slip.trim().split(/\s+/).length < 3) {
    problems.push('the "Slip:" line needs its reason: why no class covers this')
  }
  return problems
}

/**
 * The commit that made the rule. A range reaching behind it (a push whose
 * `before` is days old named 2,003 commits) would judge messages written
 * before the rule existed, so a range is read from after it.
 */
export const RULE_COMMIT = '646ec866ecd5062b85ded799327c5b817b3590c0'

/** Each commit of `range` made after `since`, with its message, newest first. */
export const messagesIn = (range, since = RULE_COMMIT, cwd = root) => {
  // A hook's GIT_DIR would read the committing repository whatever `cwd` says.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
  )
  const git = args => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', env })
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.trim()}`)
    return result.stdout
  }
  return git(['rev-list', '--no-merges', range, `^${since}`])
    .split('\n')
    .filter(Boolean)
    .map(sha => ({ name: sha.slice(0, 9), text: git(['log', '-1', '--format=%B', sha]) }))
}

/** The one message, file or range to check, or the `problem` with what was asked. */
export const readArguments = args => {
  const { problem, flags, names } = readFlags(args, { message: 'value', range: 'value' })
  if (problem !== undefined) return { problem }
  if (names.length + Object.keys(flags).length !== 1)
    return { problem: 'pass one of <file>, --message <text> and --range <a..b>' }
  return { file: names[0], ...flags }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { file, message, range } = takeArguments('commit-message', readArguments)
  const messages =
    range !== undefined
      ? messagesIn(range)
      : message !== undefined
        ? [{ name: 'message', text: message }]
        : [{ name: file, text: readFileSync(file, 'utf8') }]
  const found = messages.flatMap(({ name, text }) =>
    problemsOf(text).map(problem => `${name}: ${problem}`),
  )
  for (const line of found) console.error(`commit-message: ${line}`)
  if (found.length === 0) console.log(`commit-message: ${messages.length} messages, none lacking`)
  process.exit(found.length === 0 ? 0 : 1)
}
