---
"@rustrak/ui": patch
"@rustrak/dashboard": patch
---

Durations are written in the reader's language: `1,27 s` and `295,03 s` in French, like the other figures, instead of `1.27 s`. This covers the trace waterfall, the endpoint, agent and web vitals pages and tables, the latency axes, and cron run times (`12,5s`). `formatSpanDuration` takes an optional locale, and `Waterfall` a `locale` prop; without one they stay in English.
