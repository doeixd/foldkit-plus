# foldkit-agent and its adapters

Checked against `foldkit-agent` 0.13.0, `foldkit-agent-webmcp` 0.12.0, `foldkit-agent-mcp` 0.12.0, `foldkit-agent-a2a` 0.11.0 and `foldkit-agent-native` 0.11.0.

Packages: `foldkit-agent` (the contract and runtime), plus the adapters `foldkit-agent-webmcp`, `foldkit-agent-mcp`, `foldkit-agent-a2a`, and `foldkit-agent-native`. Peers: `foldkit`, `effect` (v4); adapters also peer on `foldkit-agent`. `foldkit-surface` is a regular dependency of `foldkit-agent`.

## 1. Purpose

An agent drives a Foldkit app **only through Messages `update` already handles**. A capability *is* a Message, so there is no second implementation to keep in step. The contract has two boundaries:

```text
Model         -> context (a foldkit-surface Projection/Surface)   what an agent may see
Message union -> Agent.expose (opt-in; there is no exposeAll)     what an agent may do
```

`update` stays the single owner of every transition. Adapters translate a protocol into the runtime's pipeline and add **no authority**: they do not decide input validity, availability, or authorization.

Use it when an assistant, a copilot, or another service should operate the app the way a person does; not for DOM automation (add the Message first), exposing the whole Model, exactly-once external effects (completion is not idempotency), or a stateless function with no Model/Message boundary.

## 2. Mental model

```text
Agent.forApplication(App)[.withPrincipal<P>()]   builder: infers Model (and fixes Principal;
                                                 .withPrincipal(G.Principal) takes it from a Context key)
  .make({ context, messages, resources })        Definition: pure data, no I/O, no state
  .bind({ definition, host, audit? })            AgentRuntime: live policy over a host
      host = { model, dispatch, subscribe?, observe?, principal? }
           = Agent.host(config).host       a page: the Foldkit runtime started from config
           | Agent.headless(config).host   a test or server: init/update/Commands/Subscriptions, no view
           | Sync.mount(...)               a local-first replica
  -> adapter (WebMCP / MCP / A2A / Agent Native)  translation only
```

Each call runs the same pipeline: **resolve** the capability (by constructor or name), check **`available(model)`**, **decode** the input, check **`authorize`**, check **`applies`**, **construct and dispatch** the Message, then **await completion** if one is declared. A refusal before dispatch sends no Message. Steps 2 to 6 read **one Model snapshot**, taken once per invocation.

Host fields: `model()` returns an immutable current Model. `dispatch(message)` may return void, a Promise, or an Effect. `subscribe` is needed for `Agent.when({ projection })` and for tools that follow the Model. `observe` sees every applied Message and is needed for Message completion. `principal(invocation)` is required when any hook reads a principal. Never write one by hand over a copy of the Model: `Agent.host(config)` returns `{ config, host }`, the config to start with `run`/`hydrate`/`embed`/`SSR.hydrate` and a host over the runtime started from it; `Agent.headless({ init, update, subscriptions?, resources? })` returns `{ host, dispose }`; `Sync.mount` returns a host too. Their `dispatch` resolves once `update` applied the Message and rejects when the runtime is not running or stops first; `model()` throws until it runs. One config hosts one runtime: a second
started from it beside the first crashes alone, and hosting a hosted config
throws. The runtime owns the Model; the host only reads it and queues Messages, and has no policy, so it goes to `bind`, never to an agent. `Agent.headless` refuses `managedResources`/`routing`/`ports` (type errors) and crashes on an interruptible Command.

## 3. Minimal example

```ts
import { Effect, Option, Schema } from 'effect'
import type { Document, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import * as Runtime from 'foldkit/runtime'
import type * as Update from 'foldkit/update'
import { Agent } from 'foldkit-agent'
import { Projection, Surface } from 'foldkit-surface'

const Model = Schema.Struct({
  todos: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
  selectedTodoId: Schema.Option(Schema.String),
  lastError: Schema.Option(Schema.String),
})
type Model = typeof Model.Type

const Message = defineMessageUnion({
  RequestedCreateTodo: { title: Schema.String },
  RequestedDeleteTodo: { id: Schema.String },
  FailedToLoadTodos: { message: Schema.String }, // not exposed: unreachable by agents
})
type Message = typeof Message.Type

const App = Surface.application({ Model, Message })
const TodoAgent = Agent.forApplication(App)

const AppAgent = TodoAgent.make({
  context: Projection.pick(App.model.todos, App.model.selectedTodoId), // lastError hidden
  messages: TodoAgent.expose(Message, {
    RequestedCreateTodo: 'Create a new todo', // name defaults to requested_create_todo
    RequestedDeleteTodo: {
      name: 'delete_todo',
      description: 'Delete a todo',
      available: model => model.todos.length > 0,
    },
  }),
})

// The contract joins an assembly contract-only, so the Module sees it.
const wiring = AppAgent.wiring()

declare const init: () => Update.Return<Model, Message>
declare const update: (model: Model, message: Message) => Update.Return<Model, Message>
declare const view: (model: Model, h: HtmlBuilder<Message>) => Document
declare const container: HTMLElement

// The application starts the config as before; the host reads and drives that runtime.
const { config, host } = Agent.host({ Model, init, update, view, container })
Runtime.run(Runtime.makeApplication(config))

const agentRuntime = TodoAgent.bind({ definition: AppAgent, host })

// Both forms are type-checked. The constructor form survives renames.
await Effect.runPromise(agentRuntime.messages.dispatch(Message.RequestedDeleteTodo, { id: 't1' }))
await Effect.runPromise(agentRuntime.messages.dispatch('delete_todo', { id: 't1' }))
```

`make` only describes. `bind` performs no I/O. `dispatch` returns an `Effect` that fails with tagged errors: `AgentUnknownCapabilityError`, `AgentCapabilityUnavailableError`, `AgentInvalidInputError`, `AgentAuthorizationError`, `AgentCancelledError`, `AgentCompletionTimeoutError`. Use `Effect.catchTag` to handle them. Adapters that read an unchecked name and payload off the wire call `agentRuntime.messages.dispatchUnknown(name, payload, invocation)`. `messages.available` lists the capabilities offered in the current Model.

## 4. Common tasks

### Variant config, principal, mapped input

```ts
interface Principal { readonly userId: string; readonly isOwner: boolean }
const OwnedAgent = Agent.forApplication(App).withPrincipal<Principal>()

const Owned = OwnedAgent.make({
  messages: OwnedAgent.expose(Message, {
    RequestedDeleteTodo: {
      name: 'delete_selected_todo',          // must match [a-zA-Z0-9_-]{1,128}, checked at expose
      description: 'Delete the selected todo', // required
      available: model => Option.isSome(model.selectedTodoId), // does it exist right now?
      authorize: ({ principal, input, model, transport }) => principal.isOwner, // may this caller?
      input: Schema.Struct({}),               // external input; must be paired with toMessage
      toMessage: (_, { model }) => ({ id: Option.getOrThrow(model.selectedTodoId) }),
    },
  }),
})

declare const principalFromSession: () => Principal
const ownedRuntime = OwnedAgent.bind({
  definition: Owned,
  host: { ...host, principal: principalFromSession },
})
```

- `getOrThrow` is safe because `toMessage` sees the same snapshot `available` approved.
- `input` without `toMessage` is a type error and a runtime error.
- Input is typed as the schema's **encoded** side. For example, `NumberFromString` is sent as a string and reaches `update` as a number.
- A tag with an acronym normalizes badly (every capital starts a word), so give it an explicit `name`.
- A `foldkit-surface` Action (`Action.define`) is exposed with `Agent.action(action, { available?, authorize?, applies? })` under the tag of the Message it makes (another tag is a type error).
- `MessageSet.make(App, [...])` with `Agent.exposeSubset(subset, variants)` exposes a subset. `Agent.forModel<Model, Principal>()` covers the case where there is no `Surface.application`.

### Completion: resolve on the fact, not on receipt

Without a completion contract, a validated dispatch counts as done and `result.completion` is absent. On a Message contract the host must provide `observe`, or `bind` refuses it. Wrap the variant in `Agent.variant` so that `correlate` narrows to the named Messages:

```ts
const Messages2 = defineMessageUnion({
  RequestedDelete: { id: Schema.String },
  DeletedTodo: { id: Schema.String },
  FailedDeleteTodo: { id: Schema.String, reason: Schema.String },
})

const DeleteAgent = Agent.forModel<Model>()
const WithCompletion = DeleteAgent.make({
  messages: DeleteAgent.expose(Messages2, {
    RequestedDelete: Agent.variant({
      description: 'Delete a todo',
      input: Schema.Struct({ id: Schema.String }),
      toMessage: ({ id }) => ({ id }),
      completion: {
        success: Messages2.DeletedTodo,
        failure: Messages2.FailedDeleteTodo,
        correlate: (request, result) => request.id === result.id, // needed if calls can overlap
        // Where the input cannot tell calls apart, carry invocation.id to the fact:
        // correlate: (_, result, { invocation }) => result.requestId === invocation.id
        timeout: '10 seconds', // default 30s, measured from host.dispatch
      },
    }),
  }),
})
```

The result carries `completion: { status: 'completed' | 'failed', message }`. Dispatched by constructor it is typed by the contract: `completed` holds a success Message, `failed` a failure one (no `failed` branch when none is named), a state contract's outcome has no `message`, and a capability with no contract has `completion: undefined`; read the fact without a `Schema.is`. By name or `dispatchUnknown` it is any Message.

`Agent.variant` returns an `Agent.Variant`. A contract's type keeps only each variant's `name`, `input` and completion outcome (Messages, not constructors), so a project emitting declarations can export a contract with a completion without importing `foldkit/schema`.

To complete on **state** instead, use `Agent.when`. The Model form needs `host.subscribe`:

```ts sketch
RenamedList: {
  description: 'Rename the list',
  completion: Agent.when({
    projection: Projection.struct({ listTitle: App.model.listTitle }),
    predicate: ({ listTitle }, request) => listTitle === request.title.trim(),
  }),
}
// A value outside the Model: Agent.when({ source: mounted.committed, predicate }),
// where the source is foldkit-sync's server-confirmed slice ({ get, subscribe }).
```

- **Completed means the condition holds, not that this call made it true.** A state that already holds completes at once. Write a predicate only this call can satisfy. For creations, complete on the Message with `correlate`.
- A state result has `status: 'completed'` and no `message`. A predicate that throws fails only that invocation. `Agent.when` declares no failure, so an unmet state ends at the timeout.
- A timeout or an abort **does not undo** anything, because the Message already reached `update`. An abort before the host's `dispatch` returns means delivery is unknown: `AgentCancelledError` has `dispatched: false` and the audit records `decision: 'unknown'`. A signal that is already aborted is refused before the Model is read.

### Resources, audit, manifest

- `resources: [Agent.resource('todos', { description, schema: Model.fields.todos, read: model => model.todos })]` in `make`; MCP serves them as `app://<name>`, the context as `app://context`, and a runtime's parts as `app://parts`.
- `Agent.auditLog({ capacity, principal: p => p.userId, includeInput, redact: ['token'] })` passed as `bind({ audit })`; `audit.entries()` lists decisions. It never stores the Model, and a throwing sink never fails a dispatch.
- `Agent.toManifest(definition, parts?)` (agent.json, commit it so exposure changes show in review; `parts` lists the parts too), `Agent.toMarkdown(definition)`, and `Agent.messages(definition)` for tests without an LLM.

### Parts: which control is which capability

A part links a control on the screen to the contract: a label, an ARIA `role`, a key of the projected context (`field`), and an exposed capability it `invokes` (or that `sets` its field). Discovery reads the declaration, not the DOM, so it works headless.

```ts
const AppParts = TodoAgent.parts(AppAgent, {
  create: Agent.part({ label: 'New todo', role: 'button', invokes: Message.RequestedCreateTodo }),
  remove: Agent.part({
    role: 'button',
    invokes: Message.RequestedDeleteTodo,
    each: context => context.todos, // the projected context, never the Model
    key: todo => todo.id,           // the occurrence key
    label: todo => `Delete ${todo.title}`,
    input: todo => ({ id: todo.id }), // a hint; dispatch decodes it again
  }),
})
const partsRuntime = TodoAgent.bind({ definition: AppAgent, host, parts: AppParts })
const listed = Effect.runSync(partsRuntime.parts.list) // one snapshot; sends no Message
```

- An unexposed constructor or an unprojected `field` is a type error and throws in `parts`.
- **A part gives no authority**: acting on one is `messages.dispatch(capability.name, input)`, through `available`, decode and `authorize` as ever. A part whose capability is unavailable is not listed.
- `value`, and what `each`/`key`/`label` see, come from the context encoded through its Schema and decoded again, so a property it leaves out is never there.
- `parts.find({ label })` answers `Agent.Found` `One`, `None`, or `Ambiguous` with every match; identity is `id` plus `occurrence`, never the label.
- `AppParts.attributes(h, 'create')` / `attributes(h, 'remove', key)` write `data-fk-part`/`data-fk-part-key` for an in-page adapter or a test; nothing reads them for authority.

### A metakit Machine's transitions as tools

When the rules are a `@doeixd/metakit/machine` `Machine` (transitions with an input Schema and a `when` guard; see [metakit.md](metakit.md)), `machineTools` from `foldkit-agent/metakit` makes one `expose` variant per transition, so nothing is restated:

```ts
import { Eq, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { machineTools } from 'foldkit-agent/metakit'

const Account = Schema.Struct({ status: Schema.Literals(['open', 'frozen']) })
const AccountMachine = Machine.make({
  state: Account,
  transitions: {
    Freeze: Transition.make({
      state: Account,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.status, 'open'),
      apply: ({ state }) => [Transition.set(state.status, 'frozen')],
    }),
  },
})
const AccountMessage = defineMessageUnion({ Freeze: {} })
const BankAgent = Agent.forModel<{ readonly account: typeof Account.Type }>()
const Tools = machineTools({ agent: BankAgent, machine: AccountMachine, state: model => model.account })
const Bank = BankAgent.make({
  messages: BankAgent.expose(AccountMessage, { Freeze: Tools.Freeze('Freeze the account') }),
})
```

- `Tools` is keyed by the machine's transitions (`Tools.Frezee` is a type error); the tool name defaults to the key in snake_case (`freeze`). Pass `{ name, description, toMessage, authorize }` instead of a string to rename, map onto a differently shaped Message, or limit callers. The Message's fields must match the input, or `toMessage` must make them: a type error otherwise.
- The parameter schema is Effect's JSON Schema plus `Inspect.toJsonSchema`'s bounds and `x-metakit-domain` (Money, Decimal, CalendarDay); the tighter bound wins.
- `available` is the transition's guard (`Transition.can(arm, { state })`) not `False`. `Unknown` (needs the input, or an opaque term) stays offered. After `authorize`, the call runs the guard on state and decoded input; a refusal is `AgentCapabilityUnavailableError` ("does not allow this input in the current state") and nothing is dispatched.
- False means hidden from MCP `tools/list` and unregistered from WebMCP; Agent Native and the A2A card keep listing it and refuse the call.
- A tool given `authorize` has no `available`: it is always listed and its whole guard runs after `authorize`, so a caller `authorize` refuses sees the same list and the same `AgentAuthorizationError` whatever the state.
- `update` must apply the same transition for that Message (`machine.update(model.account, { _tag, input })`), or the tool checks a rule `update` does not run.
- Every transition's input Schema must decode with no services, since `expose` provides none: a machine with one whose input needs a service does not compile at `machineTools` (`Type 'MyService' is not assignable to type 'never'`). `Transition.make`, `Transition.opaque`, `Transition.lift` and `Machine.lift` record what the input needs; a transition from `Machine.each`, or typed `Transition<S, I, E, Sup>` by hand, records `unknown` and is refused too (write `never` as the fifth type argument when its input needs nothing).
- Guide: https://github.com/doeixd/foldkit-plus/blob/main/packages/agent/docs/machine-tools.md

## 5. Adapters (all serve one bound runtime)

| Where the caller runs | Adapter |
| --- | --- |
| An agent inside the page, beside the user | `foldkit-agent-webmcp` |
| An external MCP client (stdio or Streamable HTTP) | `foldkit-agent-mcp` |
| Another agent over A2A | `foldkit-agent-a2a` |
| An Agent Native action registry | `foldkit-agent-native` |

```ts
import { AgentWebMcp } from 'foldkit-agent-webmcp'
const modelContext = AgentWebMcp.pageModelContext() // undefined in SSR or without WebMCP support
if (modelContext !== undefined) {
  const registration = AgentWebMcp.register({ agent: agentRuntime, modelContext })
  await registration.refresh() // wait until the browser accepts the current tool set
  addEventListener('pagehide', () => registration.unregister())
}
```
WebMCP is experimental and no stable browser ships it, so always feature-detect it. `register` throws when there is no model context. Only **currently available** capabilities are registered. With `followModel: true` (the default) and `host.subscribe`, the tools are reconciled when the Model changes. For tests, pass a fake `{ registerTool }` as `modelContext`.

A form can be the tool (WebMCP's declarative API): `const Form = AgentWebMcp.formTool(AppAgent, 'add_todo')`,
then `h.form([...Form.form(h), …])` and `h.input([...Form.field('title', h), …])` write
`toolname`/`tooldescription` and `name`/`toolparamdescription` from the contract. Pass it to
`register({ agent, forms: [Form] })`: an `agentInvoked` submission is read from the form's fields
(text), dispatched as the capability ahead of the app's `OnSubmit`, and answered with `respondWith`;
where `AgentWebMcp.declarativeTools()` holds, the capability is not registered imperatively too.

<!-- docs-check
import type { Unauthenticated } from 'foldkit-agent-mcp'
declare const verify: (authorization: string | undefined) => Effect.Effect<Principal, Unauthenticated>
declare const bindAgentFor: (principal: Principal) => typeof ownedRuntime
-->

```ts
import { AgentMcp } from 'foldkit-agent-mcp'
import * as HttpEffect from 'effect/http/HttpEffect'
AgentMcp.stdio({ agent: agentRuntime }) // stdout carries the protocol, so log to stderr
const handler = HttpEffect.toWebHandler(AgentMcp.httpApp({
  authenticate: request => verify(request.headers['authorization']), // an Effect; the only source of principal
  createAgent: ({ principal }) => bindAgentFor(principal),            // one runtime per session
  allowedOrigins: ['https://app.example'],
}))
```
- MCP handling: an unknown tool or bad arguments returns JSON-RPC `-32602`. An unavailable, unauthorized, cancelled, or failed call returns a tool result with `isError: true`.
- `tools/list` follows availability and emits `list_changed` only when that set changes.
- `AgentMcp.handler({ agent, onNotification })` is the transport-free handler. `httpHandler` provides the same logic for stacks without Effect HTTP.
- An HTTP session id is not a bearer token: a different principal presenting it gets a 404. Pass `principalId` when the principal has fields that vary per request.
- A defect the client is not told of (`authenticate`, a capability, a request, the tool listing, a transport's `end`) is a diagnostic (`AuthenticateDefect`, `CapabilityDefect`, `RequestDefect`, `ToolListDefect`, `TransportEndDefect`) sent to the `diagnostics?: ReportDiagnostic` option of `handler`/`httpHandler`/`httpApp`/`stdio`; without it, `foldkit-surface`'s default log, or `stderr` under `stdio` (Effect's default logger writes to stdout in Node).

```ts
import { AgentA2a } from 'foldkit-agent-a2a'
const card = AgentA2a.agentCard(AppAgent, { name: 'Todos', description: 'A todo list', url: 'https://todos.example/a2a' })
// serve `card` at AgentA2a.AGENT_CARD_PATH ('/.well-known/agent-card.json')
const served = AgentA2a.handler({ agent: agentRuntime }) // served.handle(jsonRpc): message/send, tasks/get, tasks/cancel
```
- The card is static. Capabilities are tagged `conditional` (they have `available` or `applies`) or `authorized`, and both are re-checked at call time.
- A request refused before dispatch gives `rejected`. An accepted call whose failure Message arrives or that times out gives `failed`. `AgentCancelledError` gives `canceled`, and an unexpected defect gives `failed`.
- Streaming, push notifications, multi-turn flows, and file parts are not supported.

<!-- docs-check
import type { ActionRunContext } from 'foldkit-agent-native'
declare const principalFor: (context: ActionRunContext) => Principal
-->

```ts
import { AgentNative } from 'foldkit-agent-native'
import { registerPackageActions } from '@agent-native/core/server'
registerPackageActions(AgentNative.actions({
  definition: Owned,
  resolveRuntime: context => OwnedAgent.bind({ // runs per invocation
    definition: Owned,
    host: { ...host, principal: () => principalFor(context) },
  }),
}))
```
- `principal` goes **inside `host`**, beside `model` and `dispatch`.
- Map the Agent Native caller to your principal yourself. The adapter never infers identity from fields such as `userEmail`.
- `run` returns `{ ok: false, message }` for refusals, so read `ok`: the framework can report a call as complete when the app refused it.
- Entries are `POST`, `requiresAuth: true`, and `readOnly: false`.
- Only object input schemas are supported, and excess fields are rejected.

## 6. Security and gotchas

- **Agent authorization improves the interface. The server still owns trust.** Apply the same predicate at the authoritative boundary too, for example the Sync/Durable journal: `examples/todo-app` uses `isOwner` in both places.
- `authorize` answers `true`, `false`, `{ allowed: false, reason }` (the reason becomes the `AgentAuthorizationError` message), or an `Effect` of one.
- `available` runs **before** `authorize`. An unavailable capability is hidden and refused by name (`AgentCapabilityUnavailableError`), so an authorization result for something that does not exist cannot leak. Knowing a tool name does not bypass the check.
- `applies({ model, input, principal })` judges a call against what the Model holds (the row its input names) and runs **after** `authorize`, never for a call it refused, so a caller who may not act learns nothing of the row. It answers `true`, `false` or `{ applies: false, reason }`; a refusal is `AgentCapabilityUnavailableError` with the reason as its message. Descriptors report it as `inputDependent`.
- Over a declared write, `foldkit-remote` gives both checks: `const complete = Data.capability(Write, ({ input }: { input: { readonly id: string } }) => ({ id: input.id, status: 'done' }))` gives `authorize` (a held `may` that forbids) and `applies` (an unmet `when`, a broken invariant); `Undecided` allows. Both judge as the Model's viewer, so as the only `authorize` they delegate the viewer's whole write rights to the agent: spread it, then write `authorize: request => request.principal.canWrite ? complete.authorize(request) : false` after the spread, which replaces it. Annotate the request: a spread gives `toInput` no type. `Data.available(Write, model => Option<input>)` is an `available` for a row the Model names; it runs at discovery, before `authorize`, so its answer tells any caller whether the viewer's write would be refused. See [remote.md](remote.md).
- Decoding rejects undeclared fields, matching `additionalProperties: false`. A capability with no payload accepts only `{}`.
- Error messages are written for the calling agent and never repeat decode details, which stay on `cause`. Adapters flatten host defects into a generic failure.
- Expose **intents** such as `RequestedTodo`, not facts such as `SubmittedTodo`. Otherwise the agent mints ids and timestamps. Then complete on the fact.
- The host must accept every Message the contract can build: a wider union is fine, a narrower one is a type error. When a hook reads a principal, the host must have a `principal` provider.
- MCP over HTTP ignores a principal sent in request params and refuses an `Origin` that is not allowlisted. An unauthenticated server should listen on localhost only.
- Agent Native keeps the first registration of a name and skips `Object.prototype` names such as `__proto__`.

## 7. Known traps

Met in applications on this stack: what failed, and what to do instead.

- **In Node, Effect's default logger writes every level to stdout**, which an
  MCP stdio server speaks its protocol on, so the server's own `Effect.log…`
  corrupts the stream. `AgentMcp.stdio` sends its diagnostics to stderr; give
  the rest of the program `Layer.succeed(Logger.LogToStderr, true)`, which moves every level.
- **A test that a wait holds passes when nothing re-evaluates it.** An Agent +
  Sync test asserted "still pending before the exchange" and passed with the
  committed view reading the optimistic value. Force a transition between the
  two states the test tells apart.

## 8. See also

- https://github.com/doeixd/foldkit-plus/blob/main/docs/agents.md
- https://github.com/doeixd/foldkit-plus/blob/main/packages/agent/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/packages/agent-webmcp/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/packages/agent-mcp/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/packages/agent-a2a/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/packages/agent-native/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/examples/todo/src/agent.ts
- https://github.com/doeixd/foldkit-plus/blob/main/examples/todo-app/src/agent.ts
- https://github.com/doeixd/foldkit-plus/blob/main/docs/design/agent-DESIGN.md
