---
"@agent-friendly/core": minor
---

Remove `convertResponseToMarkdown`. Use `handle()` or `finalize()` to rewrite a complete response, or `htmlToMarkdown` to convert a string. `htmlToMarkdown` refuses documents longer than 1,000,000 characters, because the conversion would block the server.
