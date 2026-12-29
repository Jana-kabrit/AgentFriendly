---
"@agent-friendly/cli": minor
---

Every documented command and option works.

- `validate` and `preview` accept the URL as an argument. It was ignored, and `localhost` was checked instead
- `init` applies all your answers for every framework, places the Next.js file where Next.js looks for it, and never overwrites a `nuxt.config.ts`. New option `--yes` to use the detected framework without questions
- `validate` also checks what people receive, and ends with exit code 1 if something is wrong, so that you can use it in CI. Rules, prices and rate limits for agents are reported, but are not a failure
- `preview` says whether the agent received markdown, has to pay, was refused or reached the rate limit. New option `--accept`
- Unknown options are reported
