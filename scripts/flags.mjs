/**
 * The one reading of a script's arguments: its flags, and the names beside
 * them. A flag the script does not know, a value left out, or an empty name
 * (an unset shell variable) is a problem to print and exit 2 on. Dropped, it
 * would let a check pass that did not do what it was asked.
 *
 * No other script reads `process.argv` (`scripts/test/scriptArguments.test.ts`).
 *
 * `kinds` maps each flag's name to `'switch'` (`--check`), `'value'`
 * (`--since <value>`, once) or `'values'` (the same, repeatable). A value may
 * start with one dash, and with two when written `--since=<value>`. `least`
 * and `most` say how many names the script takes.
 */
export const readFlags = (args, kinds, { least = 0, most = Infinity } = {}) => {
  const known =
    Object.entries(kinds)
      .map(([name, kind]) => (kind === 'switch' ? `--${name}` : `--${name} <value>`))
      .join(', ') || 'none'
  const flags = {}
  const names = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '') return { problem: 'a name is empty: is a shell variable unset?' }
    if (!arg.startsWith('-')) {
      names.push(arg)
      continue
    }
    const at = arg.indexOf('=')
    const flag = at === -1 ? arg : arg.slice(0, at)
    const name = flag.slice(2)
    if (!flag.startsWith('--') || !Object.hasOwn(kinds, name))
      return { problem: `there is no flag ${flag}; there is ${known}` }
    if (kinds[name] === 'switch') {
      if (at !== -1) return { problem: `${flag} takes no value` }
      flags[name] = true
      continue
    }
    const value = at === -1 ? args[++i] : arg.slice(at + 1)
    if (value === undefined || value === '' || (at === -1 && value.startsWith('--')))
      return { problem: `${flag} needs a value` }
    if (kinds[name] === 'values') flags[name] = [...(flags[name] ?? []), value]
    else if (Object.hasOwn(flags, name)) return { problem: `${flag} is given twice` }
    else flags[name] = value
  }
  if (names.length > most)
    return {
      problem:
        most === 0
          ? `it takes no name: ${names.join(' ')}`
          : `it takes ${count(most)} at most, not ${names.length}: ${names.join(' ')}`,
    }
  if (names.length < least)
    return { problem: `it needs ${count(least)} and was given ${names.length}` }
  return { flags, names }
}

const count = n => (n === 1 ? '1 name' : `${n} names`)

/**
 * What the process was started with, as `read` gives it: `readFlags` or a
 * reading of the script's own. A `problem` is printed after the script's name
 * and ends the process with exit 2.
 */
export const takeArguments = (script, read) => {
  const asked = read(process.argv.slice(2))
  if (asked.problem === undefined) return asked
  console.error(`${script}: ${asked.problem}`)
  process.exit(2)
}

/** What this process was started with, for `node` to start the same again. */
export const ownCommandLine = () => [...process.execArgv, ...process.argv.slice(1)]

/** Gives this process the command line of `node <file>`, for a file run inside it. */
export const becomeRunOf = file => {
  process.argv = [process.argv[0], file]
}
