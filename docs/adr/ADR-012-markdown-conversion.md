# ADR-012: One Faithful Converter, and Markdown Stays Out of Shared Caches

**Status**: Accepted. Complements [ADR-008](./ADR-008-proactive-markdown.md)  
**Date**: December 2026

## Context

The first version converted pages with jsdom, Mozilla Readability and Turndown. In practice, users got something else: these packages were not among the dependencies, so a fallback based on regular expressions was used, which lost tables and links.

Readability has a problem of its own. It looks for an article, and drops what does not look like one: product grids, tables, code samples. An agent that gets less than a person is misled, and research has started to call this cloaking.

Then there are caches. A page now has two versions at one address. `Vary: Accept` describes that, but several CDNs ignore it, and Next.js overwrites it for prerendered pages. One request of an agent could make a CDN serve markdown to everyone.

## Decision

1. One converter for every runtime: domino, a DOM in plain JavaScript, and Turndown. In Python, Beautiful Soup and markdownify. No fallback, and no dependency that a user has to install
2. Remove what is certainly not content, such as navigation, scripts and dialogs, and keep everything else. No guessing what the article is
3. Responses that are converted or masked are always sent with `Cache-Control: private`, and HTML with `Vary: Accept`
4. Search engine crawlers and link previews are treated like browsers

## Consequences

- Pages without `<main>` or semantic elements give longer markdown than with Readability. `content.stripSelectors` is the remedy
- Markdown is converted for every request of an agent, because shared caches must not store it. An ordinary page takes a few milliseconds
- A CDN that has the HTML page in its cache still gives it to agents. The SDK cannot see these requests
