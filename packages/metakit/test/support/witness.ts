/**
 * The segments of a witness key, as `Path.format` wrote them: split at each
 * `.` not escaped, a `\.`, `\\` or `\$` read as the character it escapes.
 */
const segmentsOf = (path: string): ReadonlyArray<string> => {
  const segments = ['']
  for (let index = 0; index < path.length; index++) {
    const char = path[index]!
    if (char === '\\') segments[segments.length - 1] += path[++index] ?? ''
    else if (char === '.') segments.push('')
    else segments[segments.length - 1] += char
  }
  return segments
}

/** The environment a witness names, each of its values at its path (`state.r.lo`): `{}` where it names nothing. */
export const named = (witness: Readonly<Record<string, unknown>>): Record<string, unknown> => {
  const env: Record<string, unknown> = {}
  for (const [path, held] of Object.entries(witness)) {
    // An environment that holds nothing is named by the empty path.
    if (path === '') continue
    const segments = segmentsOf(path)
    let parent = env
    for (const segment of segments.slice(0, -1)) {
      const next = parent[segment]
      const child: Record<string, unknown> =
        typeof next === 'object' && next !== null ? { ...next } : {}
      parent[segment] = child
      parent = child
    }
    parent[segments.at(-1)!] = held
  }
  return env
}

/** The slice `root` of the environment a witness names, `{}` where it names nothing of it. */
export const under = (witness: Readonly<Record<string, unknown>>, root: string): unknown => {
  const env = named(witness)
  return root in env ? env[root] : {}
}
