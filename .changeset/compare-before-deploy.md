---
"@rustrak/server": minor
---

The project overview's chart can compare since the latest release: **Compare** draws the same length of time before the deploy, labelled **Before this deploy**, as the figures above it already did. `GET /api/projects/{id}/events/stats` takes `previous=true` to read the window of the same length just before the asked one, in the same buckets, bounded at its start. No migration.
