# The `local` branch is the build we actually run

`.mcp.json` in the travel-agent repo points at `dist/index.js` **in this working tree**:

```json
"airbnb": {
  "command": "node",
  "args": ["/Users/vishnu/workplace/oss/mcp-server-airbnb/dist/index.js", "--ignore-robots-txt"]
}
```

Not `npx -y @openbnb/mcp-server-airbnb`. The published package returns empty amenities,
which makes the A/C constraint unverifiable without opening a browser per listing.

We run our patched build regardless of whether upstream merges anything. Upstream is
semi-dormant — last commit 2026-04-14, zero of the last five PRs merged — so a merge is a
bonus, never a dependency.

## What `local` contains

`local` is the integration branch. It merges every feature branch:

| branch | upstream | what it does |
|---|---|---|
| `fix/amenities-extraction-pdp-presentation` | PR #42 | recovers amenities + highlights from `pdpPresentation`, keeps the `available` flag |
| `feat/compact-search-responses` | PR #43 | `compact: true`, 62.7% fewer tokens, plus the first test suite |
| `feat/structured-price-breakdown` | — | typed price line items, surfaces the "total before taxes" note |

## The trap

`dist/` is gitignored and is built from **whatever branch is checked out**. Switching this
tree to another branch and running a build silently swaps the server the travel-agent skill
is running — with no error, just different results.

So:

- **Leave this tree on `local`.** `git branch --show-current` should say `local`.
- **Do feature work in a worktree**, never by switching branches here:
  ```sh
  git worktree add ../mcp-server-airbnb-wt-<name> -b feat/<name> main
  ```
- After merging anything into `local`, rebuild and re-verify:
  ```sh
  npm test && node test-amenities.mjs
  ```

## Verifying the live build

`test-amenities.mjs` drives the built server over stdio against three real listings and
asserts amenity recovery, including the struck-through case. `npm test` is the offline
fixture suite. Run both after any merge.
