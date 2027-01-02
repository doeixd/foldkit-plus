---
name: bound-untrusted-requests-at-decode
subject: Request decoders, wire parsers, and server/auth boundary handlers
requirement: Enforce explicit size, length, depth, and count bounds where
  untrusted requests or wire payloads are decoded rather than relying on
  downstream consumers, and determine principal identity or permissions only
  from transport-authenticated credentials—never from unverified client headers
  or body fields.
applicability: Applies to server handlers, RPC/HTTP endpoints, and wire decoders
  under `packages/*/src` and `examples/*/src`.
purpose: Prevents DoS amplification from unbounded payloads and
  principal-spoofing vulnerabilities.
---
Recorded lessons from `docs/agents/traps-data-and-sql.md` and `docs/agents/traps-cloudflare-and-servers.md`.