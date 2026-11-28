---
"@rustrak/dashboard": patch
---

Show the stack trace of sentry-ruby errors: a `null` source line past the end of a file, or a thread sent with a `null` name or stack trace, no longer makes the whole exception fail to parse and the section disappear.
