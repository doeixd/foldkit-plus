/** A rule of which rows a principal may see (`Visible`), as a request asks it and a start checks it. */
import type { SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import type { RemoteServerError } from 'foldkit-remote-server'
import type { AnyEntityBinding, Visible } from './binding.js'
import { checkRule } from './compile.js'

/** Refuses a rule over `binding` with a body it cannot compile. */
export const checkVisible = (binding: AnyEntityBinding, visible: Visible | undefined): void =>
  visible?.rules?.(binding).forEach(({ name, body, over }) => checkRule(body, over, name))

/** What `visible`, the binding's own rule where none is given, admits for a principal. */
export const visibleFor = (
  binding: AnyEntityBinding,
  principal: unknown,
  visible: Visible | undefined = binding.visible,
): Effect.Effect<SQL | undefined, RemoteServerError> => {
  const admits = visible?.(principal, binding)
  return Effect.isEffect(admits) ? admits : Effect.succeed(admits)
}
