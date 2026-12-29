---
"@agent-friendly/core": minor
---

Access rules can no longer be bypassed, and rate limits count correctly.

- Paths are normalized before they are compared with a rule. `/%61dmin/users`, `//admin/users`, `/docs/../admin` and `/Admin` used to slip past a rule for `/admin/**`
- `allow-public` now limits an agent type to the paths in `access.allow`. It had no effect
- `access.operators` also accepts the verified domain of an agent
- Rate limits use a sliding window per client address or verified identity. An impostor can no longer use up the limit of the agent whose name it claims, and `Retry-After` states the actual wait
- `robots.txt` lists every known agent of a type, in valid groups, and allows the same paths as the server
- A limit of zero requests or zero seconds is refused at startup
- Refusals are sent with `Cache-Control: no-store`

**Migration:** patterns now ignore upper and lower case. `/admin/**` still covers `/admin` and everything below it.
