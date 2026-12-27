# Mealbook MCP server

Every feature of Mealbook as tools for an assistant such as Claude: plan and change a week (one meal at a time if wanted), choose today's meals and portions, cook, log food, shop, manage the kitchen, set never-use foods and staples, rate and edit recipes, and change meal times. It uses the same typed commands as the app, and `tests/mcp.test.ts` fails if a command has no tool.

**It is not hosted.** The app keeps its book in the browser, which a server cannot read. Connecting an assistant to the real book needs the later Cloudflare database and sign-in (D022).

## Files

- `src/tools.ts` — the tools. Tools that change something are marked as such, and accept a `requestId` so a retry does not repeat the change.
- `src/views.ts` — what the tools return.
- `src/server.ts` — the server, and `src/http.ts` — a web-standard request handler that runs in a Cloudflare Worker or Node.
- `src/trial.ts` — a local runner over standard input and output. It works on a copy in memory and saves nothing.

## Try it

```sh
pnpm exec tsx packages/mealbook-mcp/src/trial.ts                       # the supplied recipes
pnpm exec tsx packages/mealbook-mcp/src/trial.ts path/to/exported.json # a copy of your own book
```

## Hosting it later

`createMealbookHandler({ authorize })` needs two things from the host:

1. `authorize(request)` checks the sign-in and returns that household's repository and time zone, or `null`, which answers 401. It cannot be left out.
2. The repository implements `MealbookRepository` from `packages/meal-domain`: load a snapshot, and save one only if nobody changed it meanwhile.

The app needs to use that same database for the assistant and the screens to show one book.

## Photos of the kitchen

The assistant reads the photo and calls `update_kitchen` with what it saw. Mealbook receives names and amounts, never the picture, and has no model key.
