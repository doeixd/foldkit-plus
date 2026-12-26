/**
 * The copies of `name` a pnpm lockfile installs: its keys under `snapshots:`.
 * pnpm makes one folder for each, so one version that meets two sets of peers
 * is two keys, two folders and two modules. (`packages:` lists each version
 * once, whatever it meets.)
 */
export const copiesOf = (lock, name) => {
  const lines = lock.split(/\r?\n/)
  const start = lines.indexOf('snapshots:')
  if (start === -1) throw new Error('the pnpm lockfile has no snapshots')
  const copies = []
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break
    // A key of over 1,024 characters is written `? key`, its value on the next line.
    const key = /^ {2}(?:\? (.+)|(\S.*?):(?: \{\})?)$/.exec(line)
    const text = (key?.[1] ?? key?.[2])?.replace(/^'(.*)'$/, '$1')
    if (text?.startsWith(`${name}@`)) copies.push(text.slice(name.length + 1))
  }
  return copies
}

/** Why a pnpm lockfile does not install `name` exactly once; undefined where it does. */
export const notOneCopy = (lock, name) => {
  const copies = copiesOf(lock, name)
  return copies.length === 1
    ? undefined
    : `${copies.length} copies of ${name}: ${copies.join(', ')}`
}
