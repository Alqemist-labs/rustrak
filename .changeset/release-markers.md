---
"@rustrak/dashboard": minor
---

Release markers on the performance charts: response time, throughput, where the time goes, and an endpoint's and a query's charts draw a thin dashed line on the bucket each release of the window went out in (its release date, else when it was first seen), in the environment filtered on. The bucket's tooltip names the release and when it was deployed. `TimeSeriesChart` and `BarsChart` in `@rustrak/ui` take `markers`.
