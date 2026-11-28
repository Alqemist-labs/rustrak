---
"@rustrak/server": minor
---

The Endpoints and Queries tabs of Performance get the overview's All / Web / Jobs control (`?kind=web|background`), carried from tab to tab with the window and the environment. `GET /api/projects/{id}/performance/queries` takes `kind`: a query is of its transaction's kind, and its share of database time is then a share of that kind's. No migration.
