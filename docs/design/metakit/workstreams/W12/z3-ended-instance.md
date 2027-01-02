# An ended Z3 is never collected

A fault of `z3-solver` (or of the Emscripten runtime it is built with), written down so that it can be reported. It has not been reported: whether and where is the maintainer's to decide. MetaKit's answer to it is in `packages/metakit/src/prove/z3Instance.ts` (`LOADS_AT_MOST`).

Measured on 2026-12-22 with `z3-solver` 5.5.0 on Node 26.5.0, Windows 11.

## What happens

Each `init()` reserves a shared WebAssembly memory of 2 GB (`INITIAL_MEMORY = 2147483648`, with the maximum equal to it). After `killThreads(em)` and with every reference dropped, neither the module nor its memory is collected. One process that loaded and ended Z3 again and again held 2.2, 4.2, 6.3 and 8.3 GB after the first to fourth end (private bytes, after forced collections). It made no difference whether the instance was idle or in a check, or whether its workers were ended by `killThreads` or by `em.PThread.terminateAllThreads()`.

## The smallest script

Run it with `node --expose-gc` in a folder where `z3-solver` is installed:

```js
import { createRequire } from 'node:module'
const { init, killThreads } = createRequire(process.cwd() + '/')('z3-solver')
let live = 0
const registry = new FinalizationRegistry(() => live--)
for (let nth = 1; nth <= 3; nth++) {
  await (async () => {
    const { Context, em } = await init()
    const { Solver } = new Context('main')
    await new Solver().check()
    registry.register(em, undefined)
    live++
    await killThreads(em)
  })()
  for (let i = 0; i < 6; i++) {
    globalThis.gc()
    await new Promise(done => setTimeout(done, 150))
  }
  console.log(`ended ${nth}, still live ${live}`)
}
process.exit(0)
```

It printed:

```text
ended 1, still live 1
ended 2, still live 2
ended 3, still live 3
```

A module that is let go would give `still live 0` each time.

## Why

A heap snapshot shows one path to each ended module:

```text
NativeContext > atomics_waitasync_promises > Promise > PromiseReaction > checkMailbox > Context > Module
```

In `build/z3-built.js`, `__emscripten_thread_mailbox_await` calls `Atomics.waitAsync` on the main thread's mailbox and gives the promise `checkMailbox` to run. V8 keeps a pending wait alive, the wait keeps `checkMailbox`, and that keeps the module. `terminateAllThreads` does not end the wait. Waking it does not help either: `checkMailbox` waits again before it reads its messages, as long as `_pthread_self()` is not 0, and nothing the package exports makes it 0.

## What would mend it

After its workers are ended, the module would have to stop waiting: `checkMailbox` returns without a new wait once the module is ended, and the pending wait is woken once.
