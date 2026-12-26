/** The environment a fold's body reads: the element its binder names, beside what the fold itself was given. */
import { Option } from 'effect'
import { type Binder, ownBinder } from './nodeTree.js'

/** `env` without the element `binder` holds, which inside the fold's own body is that body's element. */
export const withoutEach = (env: unknown, binder: Binder): unknown => {
  const { slot } = ownBinder(binder)
  if (env === null || typeof env !== 'object' || !Object.hasOwn(env, slot)) return env
  const { [slot]: _, ...rest } = env as Record<PropertyKey, unknown>
  return rest
}

/** The element a reader holds in `env` for `binder`, where it holds one. */
export const held = (env: unknown, binder: Binder): Option.Option<unknown> => {
  const { slot } = ownBinder(binder)
  return env !== null && typeof env === 'object' && Object.hasOwn(env, slot)
    ? Option.some((env as Readonly<Record<symbol, unknown>>)[slot])
    : Option.none()
}

/**
 * The element `binder` holds in `env`, which a bound path reads; throws where
 * the environment holds none, as for a reference outside every fold that
 * binds it (a malformed term).
 */
export const element = (env: unknown, binder: Binder): unknown =>
  Option.getOrThrowWith(held(env, binder), escaped)

/** The key a fold's scope holds the environment its outermost fold was given under. */
const ROOT: unique symbol = Symbol('metakit/foldRoot') // local: a fold scope's own key, never stored or sent

/**
 * The environment `env` reads at its root: the one the outermost fold was
 * given where `env` is a fold's scope, so a body's unbound read reads that
 * environment whatever its shape (a list, a scalar), never the scope.
 */
export const rootOf = (env: unknown): unknown =>
  env !== null && typeof env === 'object' && Object.hasOwn(env, ROOT)
    ? (env as Readonly<Record<typeof ROOT, unknown>>)[ROOT]
    : env

/**
 * The environment a fold's body reads for one element: `env`'s fields and
 * the elements of the folds around it, the element under `binder`'s slot,
 * and the environment its unbound reads read (`rootOf`).
 */
export const withEach = (
  env: unknown,
  element: unknown,
  binder: Binder,
): Readonly<Record<PropertyKey, unknown>> => ({
  ...(env !== null && typeof env === 'object' && !Array.isArray(env) ? env : {}),
  [ROOT]: rootOf(env),
  [ownBinder(binder).slot]: element,
})

/** The error of a bound read outside every fold or write that binds it. */
export const escaped = (): Error =>
  new Error('[metakit] a path bound to an element was read outside the fold or write that binds it')
