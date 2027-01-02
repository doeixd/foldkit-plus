import { Path } from '@doeixd/metakit'
import { hasOwn, put } from '../../src/platform.js'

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
    // The root names an empty environment. The empty string names its own field.
    if (path === Path.format([])) continue
    const segments = segmentsOf(path)
    let parent = env
    for (const segment of segments.slice(0, -1)) {
      const next = hasOwn(parent, segment) ? parent[segment] : undefined
      const child: Record<string, unknown> =
        typeof next === 'object' && next !== null ? { ...next } : {}
      put(parent, segment, child)
      parent = child
    }
    put(parent, segments.at(-1)!, held)
  }
  return env
}

/** The slice `root` of the environment a witness names, `{}` where it names nothing of it. */
export const under = (witness: Readonly<Record<string, unknown>>, root: string): unknown => {
  const env = named(witness)
  return hasOwn(env, root) ? env[root] : {}
}
