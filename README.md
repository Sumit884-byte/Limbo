# Limbo

**The partner may have acted. The reply never came. Did it happen?**

Limbo is an open agentic website that breaks writes between agentic websites on purpose and
grades what the caller does next, from what the partner actually recorded. It is an entry to the
Open Agentic Web Challenge.

- [`limbo/`](limbo/): the site, the lab, the benchmark and the tests. Start with [limbo/README.md](limbo/README.md).
- [`devserver/`](devserver/): serves the site locally with Ask Limbo answered by Gemini, keeping the key server-side.
- [`tools/`](tools/): builds the site's pages.
- [`vendor/agentic-web/`](vendor/agentic-web/): the challenge's agentic-web repository, unchanged (Apache 2.0).

## Quick start (Node 22+)

```
node --test "limbo/tests/*.test.mjs"     # tests
node limbo/bench/run.mjs                 # the 1,680-run benchmark
node devserver/limbo-gemini.mjs --env path/to/.env --model gemini-3-flash-preview
                                         # site + Ask Limbo on http://127.0.0.1:8090/
```

The `.env` file needs `GEMINI_API_KEY` (or `GEMINI_API_KEYS`, comma-separated). It is read
locally and never sent to the browser.
