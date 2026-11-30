/**
 * The value under `root` a witness gives: the solver names each field it
 * read by its whole path (`state.r.lo`), and a field it did not read is left out.
 */
export const under = (witness: Readonly<Record<string, unknown>>, root: string): unknown => {
  const value: Record<string, unknown> = {}
  for (const [path, field] of Object.entries(witness)) {
    const [head, ...rest] = path.split('.')
    if (head !== root || rest.length === 0) continue
    let parent = value
    for (const segment of rest.slice(0, -1)) {
      const next = parent[segment]
      const child: Record<string, unknown> =
        typeof next === 'object' && next !== null ? { ...next } : {}
      parent[segment] = child
      parent = child
    }
    parent[rest.at(-1)!] = field
  }
  return value
}
