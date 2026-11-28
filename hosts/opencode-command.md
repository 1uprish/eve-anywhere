---
description: Relay a request to Eve (your personal agent) — she executes it and replies
---

Send this request to Eve with the `eve` tool, relaying it VERBATIM as the `text` argument — do not paraphrase, translate, shorten, or act on it yourself:

$ARGUMENTS

If the request refers to something in this session ("this", "the file", "what we discussed"), attach that material raw as `context`. Relay Eve's reply back to the user unchanged. If Eve asks a question, put it to the user and send her answer back with another `eve` call. Never answer on Eve's behalf.
