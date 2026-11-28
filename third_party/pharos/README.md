# Pharos, as we adapt it

[Pharos](https://github.com/frenzymath/Pharos) (Apache-2.0, by Bin Dong, Guoxiong Gao, Jiedong Jiang, Shurui Liu, Zeming Sun
and Bin Wu) is the successor of [Danus](../danus/README.md) by the same team. It keeps Danus's worker, verifier and fact graph,
and redesigns the main agent, project operations and paper writing. It runs only on Codex, so it is not integrated as an engine:
the native prover (`docs/PROVER.md`) adapts its ideas instead, read at commit `aa0b72e` (October 2026).

| Pharos | Adapted in |
|---|---|
| `agents/skills/main/math/route-plans/SKILL.md` | `PROVER_STRATEGY` in `client/oq.py`: materially different routes, probes, synthesis of failures |
| `agents/skills/main/math/assessing-genuine-mathematical-progress/SKILL.md` | `PROVER_STRATEGY`: the progress grade of each route |
| `agents/skills/main/math/determining-when-to-abandon-a-proof-strategy/SKILL.md` | `PROVER_STRATEGY`: when a route is dead |
| `agents/skills/main/math/evaluating-all-proof-strategies-and-allocating-workers/SKILL.md` | `PROVER_STRATEGY`: sharing out the lanes |
| `agents/skills/main/operation/checkpoint/SKILL.md` | `PROVER_STRATEGY`, `ProverController` (`prover_checkpoints`, `audit_due`): the route board and write-once checkpoints |
| `pharos/verify/prechecks.py` | `proof_precheck` in `client/oq.py` |

Not adapted yet: the literature survey before choosing routes (`prior-work`), helpers that read for the lead, numerical
computation (`compute`), and the paper-writing roles.
