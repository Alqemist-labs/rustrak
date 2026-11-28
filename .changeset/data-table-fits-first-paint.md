---
"@rustrak/ui": patch
---

`DataTable` fits its columns to the card before the first paint. It used to wait for the `ResizeObserver`'s first callback, a frame or more later, so a narrow table painted every optional column first and a resize made in that frame kept a column it should have dropped. This was also what made the "Resized Column Stays While Resizing" story fail now and then under load.
