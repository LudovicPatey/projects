# Danus, as we follow it

[Danus](https://github.com/frenzymath/Danus) (Apache-2.0) is an earlier prover. **The native prover** (`oq.py prove`,
`docs/PROVER.md`) adapts its worker, verifier and lead instructions (`PROVER_*` in `client/oq.py`). The client installed and ran
Danus itself until 15 December 2026; that integration was removed.

This folder keeps what lets us follow Danus as it improves:

| | |
|---|---|
| `manifest.json` | The repository, branch and commit we follow, and every file the native prover adapts and where |
| `upstream/` | Those adapted files and the license, unchanged, at that commit |

## When Danus changes

```bash
npm run danus:upstream
```

It fetches Danus into `cache/danus-upstream` and reports, in `cache/danus-upstream-report.md`:

- the commits since the one we follow;
- the changes to each adapted file, and which instructions of the native prover it feeds.

`--branch main` compares with the branch whose lead agent runs on Claude Code.

After the audit:

1. Carry the improvements of the adapted files into `PROVER_*`, as text adapted to the platform (facts and notes of the
   platform, cited results, no shell).
2. `npm run danus:upstream -- --accept` follows the new head: it updates `manifest.json` and `upstream/`.
3. Raise the client version if `PROVER_*` changed, and run `npm test`.

The files in `upstream/` are © their authors, under the Apache License 2.0 (`upstream/LICENSE`). The adapted instructions in
`client/oq.py` say where they come from.
