---
"@rustrak/ui": patch
---

A `DataTable` whose last column can be resized no longer scrolls sideways by 4 px when it fits: that column's resize handle sat astride the card's edge and stuck out of it. Seen on the Endpoints and Queries tables of the performance page, and on releases.
