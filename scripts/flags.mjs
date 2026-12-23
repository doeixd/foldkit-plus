/**
 * The one reading of a script's arguments: its flags, and the names beside
 * them. A flag the script does not know, a value left out, or an empty name
 * (an unset shell variable) is a problem to print and exit 2 on. Dropped, it
 * would let a check pass that did not do what it was asked.
 *
 * `kinds` maps each flag's name to `'switch'` (`--check`), `'value'`
 * (`--since <value>`, once) or `'values'` (the same, repeatable). A value may
 * start with one dash, and with two when written `--since=<value>`.
 */
export const readFlags = (args, kinds) => {
  const known = Object.entries(kinds)
    .map(([name, kind]) => (kind === 'switch' ? `--${name}` : `--${name} <value>`))
    .join(', ')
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
  return { flags, names }
}
