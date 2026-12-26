# Name check: who holds "metakit" (2026-12-12)

**Status:** research for W8 step 8 (d) of [the MetaKit plan](../../metakit-PLAN.md), under row 201 G. It records what holds the name; it does not reopen the package name. The package stays `@doeixd/metakit` (the maintainer, 2026-12-11: "keep the scoped name"; [row 201](../decisions/201.md)).

## npm

- **`metakit` (unscoped)** is held: version 0.4.0, last modified 2022-05-09, "A toolkit to handle storage, playback and distribution of structured alphanumerical data", repository `gitlab.rlp.net/motionbank/mbjs/metakit` (`npm view metakit`). Its GitHub mirror is `PieceMeta/node-metakit`.
- **`@doeixd/metakit`** is not yet published (`npm view @doeixd/metakit` returns 404), so the scoped name is free for the first release.

## GitHub

`gh search repos metakit`, top results by relevance:

- `jnorthrup/metakit` and `ISalzman/metakit`: copies of **Metakit, the embedded database library** (C++, MIT, by Jean-Claude Wippler, last stable release 2.4.9.8 in 2015). It ships with Tcl as Mk4tcl and is used by Starkit and Tclkit.
- `ome/ome-metakit`: a Java reader of Metakit database files for the Bio-Formats project.
- `Constellation-Labs/metakit-sdk`: a client library for metagraphs "built upon the metakit framework", Constellation Network's name for a part of its blockchain framework.
- Unrelated names that contain the word: `rapid7/metakitty`, `cecon123/metakit-plus` (a browser extension), `nccapo/paginate-metakit` (Go), `hassanbassam2005/MetaKit` (C++ metaprogramming).

## The web

A web search for "metakit" returns the embedded database library on its first page throughout: its Wikipedia article, the Tcl wiki's pages, `equi4.com`, and the Bio-Formats Javadoc. A search for "metakit typescript DSL effect" returns nothing about this package. MetaKit is not findable by its bare name today; a search needs "MetaKit TypeScript" or "MetaKit Effect" to reach it once it is published.

## Domains

Read 2026-12-12 from DNS (`nslookup -type=NS`) and RDAP (`rdap.org`). A domain with nameservers is registered; one with no DNS record and an RDAP 404 from a registry that answers RDAP is probably free. Availability is only confirmed at a registrar.

| Domain | State |
| --- | --- |
| `metakit.com` | registered, parked (nameservers at DomainRecover) |
| `metakit.dev` | registered (RDAP record, nameservers at Namecheap) |
| `metakit.io` | registered (nameservers at NameBright) |
| `metakit.org` | registered (RDAP record, nameservers at NamePros) |
| `metakit.app` | registered (RDAP record, Cloudflare nameservers) |
| `metakit.net` | probably free (no DNS record; RDAP 404) |
| `metakit.sh` | probably free (no DNS record; the registry answers no RDAP) |
| `getmetakit.dev` | probably free (no DNS record; RDAP not reached) |

## What it means

Nothing found blocks `@doeixd/metakit`. Two things bear on stage 3's site: the bare name is taken in the main domains, and search for the bare name is held by the older database library. Under row 201's "would change it", neither blocks a domain outright (`metakit.net`, `metakit.sh` and a prefixed `.dev` look free), so naming is not reopened. A domain is bought only with stage 3's rebrand, after this check is repeated.
