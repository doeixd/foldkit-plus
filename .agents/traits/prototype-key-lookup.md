---
name: prototype-key-lookup
subject: Property lookups or `in` checks on plain objects using untrusted or
  data-derived keys
requirement: Never read or check a property on a plain object with a key derived
  from stored data, client requests, URLs, forms, or tool input without an
  own-property guard (`Object.hasOwn`), a `Map`, or a null-prototype object
  (`Object.create(null)`).
applicability: Applies when keys come from untrusted or stored data. Excludes
  literal keys, keys produced by `Object.keys` on trusted records, `Map`
  lookups, and `Object.create(null)` objects.
purpose: Prevents prototype pollution and unintended access to inherited
  `Object.prototype` members such as `constructor` or `toString`.
---
Migrated from `jev-pref.json` (`prototype_key_lookup`).