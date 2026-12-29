---
"@agent-friendly/core": minor
---

People are no longer taken for agents.

- A missing `Cookie` or `Referer` header is not evidence anymore. Every first visit lacks both, so many people were classified as suspected agents
- `Accept: */*`, which browsers send for scripts and `fetch()`, no longer counts as a request for markdown
- Safari and Firefox count as browsers, not only engines with `AppleWebKit` in their name
- `detection.agentJsonAcceptHeader: false` now has an effect
- `detection.customAgents` are checked before the agent database, so they can override it
- The trace explains the tier in words, and says why an identity could not be verified

**Migration:** remove `detection.requestPatternAnalysis`. The option never did anything.
