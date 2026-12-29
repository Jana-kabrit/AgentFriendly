# Conformance fixtures

Inputs and expected results that both SDKs must agree on. The TypeScript suite
(`packages/*/tests`) and the Python suite (`python_sdk/tests`) read the same files, so a
behaviour change in one SDK fails the other until it matches.

| File                     | What it pins down                                                   |
| ------------------------ | ------------------------------------------------------------------- |
| `user-agents.json`       | Real User-Agent strings and the database entry each one resolves to |
| `accept-headers.json`    | Which `Accept` headers count as a request for markdown              |
| `requests.json`          | Complete request headers and the trust tier each one resolves to    |
| `path-patterns.json`     | Glob patterns against raw request paths, including encoding tricks  |
| `html.json`              | HTML pages and the exact markdown they become                       |
| `pii.json`               | Text and JSON before and after PII masking                          |
| `discovery.json`         | Tools and the exact discovery files generated for them              |
| `delegation-tokens.json` | A delegation token from each SDK, which both have to accept         |
| `web-bot-auth.json`      | Official test vectors for signed requests (IETF draft, Appendix E)  |
