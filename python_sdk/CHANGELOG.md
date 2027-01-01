# Changelog

All notable changes to the Python SDK. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## Unreleased

### Changed

- `AgentContext` is immutable. `tier_reason` says in words why a request has its tier, and
  `trace` is gone. `ip` is new.
- `run_detection_pipeline` takes an `AgentRequest`.

### Fixed

- The package can be installed. The wheel of 0.1.0 did not contain the agent database, so
  `import agentfriendly` failed.
- GPTBot, ClaudeBot, PerplexityBot, ChatGPT-User and most other agents are recognized. Their
  names were only looked for at the beginning of the User-Agent.
- People who use Chrome on Linux are no longer taken for Cursor, and search engines are served
  like a browser.
- People are no longer taken for agents. A missing `Cookie` or `Referer` header, which every
  first visit lacks, counted as evidence, and `Accept: */*` counted as a request for markdown.
- Paths are normalized before any rule sees them, so `/%61dmin` and `//admin` are treated like
  `/admin`.
- `DetectionConfig.agent_json_accept_header` has an effect, and `custom_agents` can override
  the database.

### Removed

- `DetectionConfig.request_pattern_analysis`, which nothing read.
