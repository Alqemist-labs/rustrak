---
"@rustrak/server": minor
---

Every window filter on a project's pages offers **Since the latest release** (`period=release`), named after it. The window starts when the release went out, to the second: its `dateReleased`, else its first event or session; in an environment, the latest release that reached it. Comparisons are with the same length of time before the deploy, and charts fit their buckets to the window, down to a minute. Windows are now an exact start rather than a number of hours across the server. New `GET /api/projects/{id}/release-starts` lists the latest release and the ones that went out in a window. With no release, `period=release` reads the last 90 days. No migration.
