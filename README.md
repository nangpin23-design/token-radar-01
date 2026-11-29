# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/nangpin23-design/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/nangpin23-design/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed snapshot of every protocol DefiLlama tracks (`input/snapshot.json`, fetched 2026-11-14), finds the ones that record no token yet, ranks them by what their launch would be worth, and hands in a static dashboard that shows the board, a detail view for each protocol and the steps to farm it. Model radar-5: a trimmed Huber fit of ln(market-cap/TVL) on size and size-times-chain-count, plus shrunk category offsets — every term kept only if it lowers the miss on both held-out tests (leave-one-out and walk-forward). Held-out: LOO median miss x2.79, walk-forward median miss x2.31, token-odds Brier 0.211 vs base 0.249, P10-P90 range coverage 80%. The board covers the snapshot's whole watchlist (40 protocols — the floor, never the ceiling) plus 158 early ones, 198 rows in all, each with a costed farm plan and a FARM / MARGINAL / SKIP verdict in dollars per hour.

## Run it

```sh
node main.ts --input <snapshot.json|directory>   # writes /output (or $MAKEFUN_OUTPUT_DIR)
```

`main.ts` is Node 22, standard library only — nothing is installed. It writes `board.json`, `data.js`, copies `dashboard/` and `screenshots/`, and writes `dossier.json` with the vendored `vendor/makefun-board.ts` library. It is deterministic: two runs write the same bytes.

View the dashboard by opening `dashboard/index.html` beside `data.js` (for example, serve the output directory and open it in a browser). Hash routes: `#board`, `#detail=<slug>`, `#live`, `#filter=<category>`, `#search=<text>`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=amnnjhgq&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
