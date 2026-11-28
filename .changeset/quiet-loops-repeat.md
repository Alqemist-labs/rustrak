---
"@rustrak/server": minor
---

N+1 queries become performance issues. Every transaction is looked at in the background for the same database query repeated once per record, in a row or in a loop, with Sentry's thresholds (`N_PLUS_ONE_*` to change them). Each one is an issue per endpoint and query, in a new Performance tab of the issue list, that fires the new-issue and regression alert rules like an error. Its page shows the query, how many times it ran and for how long, and links to the trace, where the repeated spans are marked. `GET /api/projects/{id}/transactions/{id}/performance-issues` lists a transaction's N+1 queries.
