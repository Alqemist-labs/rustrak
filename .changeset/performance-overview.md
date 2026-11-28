---
"@rustrak/server": minor
---

Performance opens on an overview: throughput, p50, p95 and failure rate against the previous window, response time and throughput over time, where request time goes (database, outgoing HTTP, cache, templates, application code), and the endpoints, jobs and queries that take the most of it. A new Queries tab groups database spans by statement shape, ranked by their share of database time, with a page per query showing its trend, the endpoints and jobs it runs in and its slowest calls. The endpoint list and the new reads can keep to web requests or background jobs (`kind`). No migration.
