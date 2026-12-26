---
name: no-swallowed-errors-or-boundary-defects
subject: Error handling (`try`/`catch`, `Effect.catchAll`, `Result` unwrapping)
  and untrusted boundary functions
requirement: Never silently swallow validation, schema, decode, or runtime
  errors inside an empty `catch {}` or defaulting `catch { return Option.none()
  }` that hides a broken invariant; at untrusted boundaries, catch hostile
  inputs into typed `Result`/`Effect` errors rather than letting untracked
  exceptions or defects escape.
applicability: Applies to production source under `packages/*/src` and
  `examples/*/src`. Excludes deliberate best-effort cleanup (e.g. deleting
  temporary scratch files in `finally`).
purpose: Prevents silent security bypasses (such as disabled emit validation)
  and untracked crash defects on hostile inputs.
---
Caught in History review M6 (`armCodec` swallowing `recordsSchemaOf` errors into `Option.none()`) and H9 / Artifact Decoder H11.