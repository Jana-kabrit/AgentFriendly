# Changelog

All notable changes to the Python SDK. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## Unreleased

### Fixed

- The package can be installed. The wheel of 0.1.0 did not contain the agent database, so
  `import agentfriendly` failed.
- GPTBot, ClaudeBot, PerplexityBot, ChatGPT-User and most other agents are recognized. Their
  names were only looked for at the beginning of the User-Agent.
- People who use Chrome on Linux are no longer taken for Cursor, and search engines are served
  like a browser.
