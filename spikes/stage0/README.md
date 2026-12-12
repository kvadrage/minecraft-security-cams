# Stage-0 spike (throwaway — never part of the shipped pack)

What it answered and the results: `docs/DESIGN.md` ("Что проверено", F1–F15), 2026-12-12.

| File | What |
|---|---|
| `spike.js` | Script module loaded next to `main.js`: the planned view (`setCamera` free + input locks + `hideAllExcept([TouchControls])`, exit on Jump/Sneak via `playerButtonInput`), plus ops for probes. Console: `scriptevent vcams_spike:op {"id":N,"op":"…",…}` → log `VCAMS_SPIKE {"id":N,…}`; events `VCAMS_SPIKE_BUTTON/PERM/EXIT/SPAWN`. |
| `run.sh` | Headless BDS with real-client bots, cheats OFF, players are Members. `BDS_VERSION=1.26.66.1 spikes/stage0/run.sh` (bots: 1.26.13.x / 1.26.66.x; needs the E2E world: run `tests/e2e/run.sh` for that version first; hold `/tmp/bedrock-locks/vcams-e2e`). `SPIKE_BOTS=spike_bots2.mjs` for round 2. Output: `tests/e2e/.build/spike-<version>-<script>.jsonl` (+ `-server.log`). |
| `spike_bots.mjs` | Round 1: S0 join, S1 view/leave packets, S2 chunks with the camera at 16/64/128/256/512 (+ ticking area, + teleport controls), S3 Jump/Sneak from a bot (inconclusive: bot input flags don't trigger `playerButtonInput`; the real client does — F4), S4 two players on two cameras. |
| `spike_bots2.mjs` | Round 2: S6 entities/players at a far camera, S7 ticking-area limit from a script with cheats off, S5 rejoin (the bot can't reconnect under the same name within one server run — unresolved). |
| `spike_lib.mjs` | Shared bot helpers (`SpikeBot`: chunks, chunk publisher, camera/lock/HUD packets, entity spawns, Jump/Sneak taps). |
| `scene.sh` | The rendering scene for the retail game in the emulator: the production packs + `spike.js` on BDS 1.26.70.3, port 19155 (`tools/client-emu/scene.sh` with `SCENE_BP_DIR`). `start [Mac-LAN-IP]`, `op '{"op":"players"}'`, `console '<cmd>'`, `events [n]`, `stop`. Hold `/tmp/bedrock-locks/emulator-5570`. |

Emulator walk used for F4–F9, F12 (by hand, adb taps as stationary 145 ms swipes): Play → Servers → scroll to
"My servers" → PrankRender (check the address: Show) → Play → Trust and Join (only for `<Mac LAN IP>:19155`).
Landmarks: `tickingarea add circle X -60 0 1 lmN true` + `fill` wool pillars / concrete plates at 22/70/134/262, then
`tickingarea remove_all` (chunks stay loaded for a while after removal — measure distances in a direction without
landmarks). Touch buttons on the API 35 profile (2400×1080): jump (2218, 430), sneak (2218, 646), pause (1276, 40).
Raw frames show the owner's gamertag/skin: they stay in the ignored `docs/agents/tasks/2026-12-12-stage0/artifacts/local/`;
reviewed grids are in `docs/stage0/`.
