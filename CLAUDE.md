# V-Cams — Claude Context

## What this project is
V-Cams — a Minecraft Bedrock Edition add-on with security cameras: place a camera (V-Cam / «V-камера»), then look
through it from a monitor block (V-Monitor / «V-монитор») or a portable tablet (V-Tablet / «V-планшет»). Looking
through a camera switches the player's own view (`player.camera.setCamera`); a live picture on the monitor's screen is
impossible in Bedrock (stage 0, `docs/DESIGN.md`).

Owner decisions:
- 2026-12-12: name **V-Cams**, namespace `vcams`, items «V-камера» (V-Cam), «V-монитор» (V-Monitor), «V-планшет»
  (V-Tablet); repo `kvadrage/minecraft-security-cams` (public; created after the owner's «Да, в бету», below).
- 2026-12-12: stage 0 done (`docs/DESIGN.md`). The owner accepted all seven recommendations («Да, все 7»):
  1. far cameras: `setCamera` + a temporary ticking area while someone watches (any distance in the same dimension;
     fallback: near cameras only); 2. the tablet shows your own cameras, a monitor shows its owner's cameras to anyone
     who uses it, operators see all; 3. in the view: jump = exit, sneak = next camera; 4. leave the view when the
     viewer takes damage; 5. survival recipes for all three items — show them to the owner before implementing;
     6. custom block models for the camera and the monitor via spike 0b (the pack icon stays a placeholder for now);
     7. stay on Script API 2.1.0 (game 1.21.100+), ticking areas via a script command.
- 2026-12-12: the block looks (docs/stage0/05-blocks.jpg) and the recipes (DESIGN.md «Рецепты»; `.` = empty: V-Cam
  `.I.`/`IGI`/`.R.`, V-Monitor `III`/`IGI`/`.R.`, V-Tablet `CGC`/`CRC`/`CCC`; I iron ingot, G glass pane, R redstone, C copper ingot) approved
  («Да, утверждаю»). Joystick left/right camera switching is added on top of sneak = next.
- 2026-12-12: the design critique's questions answered «Да, все три» (DESIGN.md decisions 9–11): Q1 = B — the tablet
  lets doors, containers, switches… act as usual, sneak + tap opens the list; Q2 = B — a far view (one holding a
  ticking area) closes after 10 minutes in a row, warned 30 s before, reopen at once, near views unlimited; Q3 = B —
  an operator's tablet = own cameras + an «All cameras» button, the bottom line names the owner of others' cameras.
- 2026-12-12: «Да, в бету» — create the public GitHub repo and publish the pre-release `v0.1.0-beta`; `main` is merged
  only after the beta passes (until then the repo's default branch is `feat/v0.1`).
- 2026-12-12, before the beta was published (DESIGN.md decisions 12–14): 12 — a diamond in the monitor's and the
  tablet's recipes (V-Monitor `IDI`/`IGI`/`.R.`, V-Tablet `CGC`/`CRC`/`CDC`, D diamond; «Да, так»); 13 — a book with
  detailed instructions for everyone and settings + tools for operators goes into THIS beta («Делай все сейчас. С
  настройками согласен»: far-view limit 5/**10 min**/20/30/none, far cameras at once 1/2/**4**, far cameras
  **on**/off, exit on damage **on**/off, who watches through a monitor **everyone**/owner and operators, cameras per
  player **unlimited**/5/10/20; defaults = the current behaviour); 14 — cameras can get their own names instead of
  «Camera N». The book's design and the naming mechanism go to the owner for approval before they are built.
- 2026-12-12: the book design (DESIGN.md «Книга, настройки, названия камер», after `addon-design-critique`) — K1–K5
  «Да, всё так» (decision 15): every player gets the V-Book once at the first spawn, `/vcams:book` gives yourself one
  if you have none (operators: to others too); rename in the book («My cameras» → the camera's card) and by tapping
  your camera with the book; names ≤ 20 characters (the bottom line may shorten them, by a phone measurement);
  `/vcams:cameras` replaces `/vcams:list`, plus `/vcams:book`, no `/vcams:settings`; settings 1–4 apply to everyone
  including operators, 5 and 6 don't apply to operators.
- 2026-12-21 (DESIGN.md decision 16): the pack icon stays the same picture, on a dark green background («Вот такой, но в
  темно-зеленым фоном», after six new variants); released at once as v0.1.1 («Сейчас»), not after the beta test.
- 2026-12-24: «Зарелизь на github» — v0.1.1 becomes the full release `v0.1.1` (Latest), the very file of the beta, before
  the check on the devices has been reported. `main` still waits for that check (the decision of 2026-12-12).

## Owner and conventions (from Prank Chest — keep them)
- **Messages to the owner are in Russian** — every message, including short progress notes during long runs.
  Files in the repo are in English (Russian only where the file is Russian, e.g. `docs/BETA-TEST-ru.md`).
- **The owner decides product rules.** Record each decision with its date here or in the design doc
  (`docs/vX.Y-DESIGN.md`: options, a recommendation, the arguments against, the owner's decisions).
- **Keep this file in sync with every code change** (architecture, file map, verified facts, test commands) and commit
  it with the change — it is the cross-machine and cross-agent context.
- Git: a feature branch off `main` (`feat/…`, `fix/…`, `docs/…`); never commit to `main`; merge only after the
  in-game check passes (`git merge --no-ff --signoff`); **sign off every commit** (`git commit -s`); atomic commits.
- Releases: GitHub releases with `dist/VCams-vX.Y.Z.mcaddon` attached; betas as pre-releases `vX.Y.Z-beta`
  (the owner's OK before publishing; editing public release text needs it too).
- README keeps the disclaimer "NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR
  MICROSOFT." and the public contact kvadrage@gmail.com. License: Apache-2.0.
- Accounts, sign-ins, purchases, 2FA, store logins: the owner's — prepare everything up to that step, then ask.
  Downloads from official sources only; ask before new large downloads (> ~1 GB) or system-level installs.
- Translations: check every name against the vanilla lang for collisions (Prank Chest: «сундук-ловушка» is the
  vanilla Trapped Chest — it caused a false "doesn't work" playtest). Russian UI names for instructions: «Наборы
  параметров» (behavior packs), «Наборы ресурсов», their tabs «Активные» / «Доступные»
  with «Удалить» / «Включить» (1.26.71.1; not «Активировать»), «Игра по сети»; a duplicate import says
  «Обнаружен дубликат набора» (= already installed, not a failure).
- Sharing a build: Gmail refuses `.mcaddon` attachments — send the GitHub release link. iOS import: Safari download →
  Files → Share → Minecraft (tapping the file only previews it).
- Other agents (Codex …): `AGENTS.md` + `docs/agents/PROTOCOL.md`.

## Current version
**v0.1.1** — on `feat/v0.1`: v0.1.0 with the dark green pack icon (decision 16) and nothing else (`src/` differs from
the tag `v0.1.0-beta` only in the two icons and the version numbers). v0.1 = blocks, items, recipes, the camera engine,
the V-Book with the operators' settings and camera names (decisions 12–15).
**Released 2026-12-24 as `v0.1.1` (Latest)** (https://github.com/kvadrage/minecraft-security-cams/releases/tag/v0.1.1;
the asset `VCams-v0.1.1.mcaddon` is 74,187 bytes, sha256 6e809b1c…, the very file of the pre-release `v0.1.1-beta` of
2026-12-21, checked on the retail game 1.26.71.1). The link to hand out: `…/releases/latest`.
The owner's check on the devices is still to come: on the owner's Realm (the creative world «V-Cams beta», cheats off, on
v0.1.1 since 2026-12-22) or in a world hosted on the iPad, the PS5 joins; tester Gleb (`docs/BETA-TEST-ru.md`). `src/`
must not change under v0.1.1 any more: a fix is v0.1.2 (the build refuses otherwise). After the check passes: merge to
`main` (`--no-ff --signoff`), push it and make it the repo's default branch.
Before it: the pre-releases `v0.1.1-beta` (tag on 476842f) and `v0.1.0-beta` (2026-12-13, tag on ecf4b2e, 73,174 bytes,
sha256 acdb6752…).

## Tech stack
- `@minecraft/server` **2.1.0** + `@minecraft/server-ui` **2.0.0** (stable), `min_engine_version` 1.21.100.
  The owner's devices (2026-12): Windows 1.26.13 (supports stable server ≤ 2.6.0, server-ui ≤ 2.0.0), iPad 1.26.66
  (server 2.11.0, server-ui 2.3.0; 1.26.71 since 2026-12-19), retail Android in the emulator 1.26.70.3 (1.26.71.1 since
  2026-12-21) — so no DDUI, no `getPackSettings`
  (2.8.0), no form images yet. 2.x vs 1.x: no `beforeEvents.itemUseOn`, `worldInitialize` → `afterEvents.worldLoad`,
  `isValid` is a property, `GameMode.Creative`, the module runs in *early execution* (world reads throw until loaded).
- Behavior pack + resource pack. BP uuid 71fc67d6-0819-4f49-897c-7c2a80f7ac1c — never change it (world data is tied to it).
  RP uuid b01db816-5da1-4df2-b705-1aa9a44091df. Pack icon: the same `pack_icon.png` in BP and RP, no watermark.
- Pipeline and the reasons behind it: skill `bedrock-addon-pipeline` (`references/pipeline.md`, §-numbers below).

## File structure
```
src/behavior_pack/
  manifest.json            ← v0.1.1; metadata (authors, license, url) — store pages read it
  scripts/main.js          ← isAdmin, status, command handlers, wiring; fail-closed init on worldLoad → engine.init()
  scripts/cams.js          ← pure: keys/records of cameras and monitors, numbers, owner matching, lists, view poses, the
                             front cell, see-through blocks («faces a block»), interactive blocks (the tablet's tap rule)
  scripts/view.js          ← pure: the view sessions as ordered effects, the ticking-area pool, joystick hysteresis
  scripts/cams_engine.js   ← engine layer: registry, monitor/tablet/list forms, effects executor, input, safety exits,
                             polls (docs/v0.1-SPEC.md §4)
  scripts/commands.js      ← /vcams:status, /vcams:cameras, /vcams:release <player> (GameDirectors, cheatsRequired:false,
                             own isAdmin guard); /vcams:exit (Any: the caller's own view only); /vcams:book [player]
                             (Any: yourself; others — operators only, checked in the callback)
  scripts/settings.js      ← pure: the six operator settings (choice ids, defaults = v0.1 behaviour, JSON v1 storage of
                             the changes only, accessors with null = no limit)
  scripts/names.js         ← pure: camera names (cleanName: NFC, § codes, iPad quotes, pixel glyphs, ≤ 20; shortName)
  scripts/book_content.js  ← pure: the V-Book's pages from the settings (howPages, troubleLines), the recipe grids, the
                             camera card lines, the book's icons
  scripts/book.js          ← server-ui layer of the V-Book: pages, the camera card + rename form, operators' settings /
                             status and views / all cameras, giving the book (first spawn marker, retry, /vcams:book)
  scripts/forms.js         ← server-ui layer: title+body+buttons, UserBusy retry, swappable classes for tests
  scripts/text.js          ← pure: RawMessage helpers, lines() "§r\n", pixel-font glyphs, durations with U+00A0
  blocks/v_cam.json        ← vcams:v_cam (custom component vcams:cam_rules = setting 6, beforeOnPlayerPlace):
                             traits placement_position (minecraft:block_face) + placement_direction
                             (minecraft:cardinal_direction, +180° = toward the player); permutations pick the wall/floor/
                             ceiling geometry and rotate it (north 0, west 90, south 180, east 270); no collision
  blocks/v_monitor.json    ← vcams:v_monitor: cardinal_direction (+180°), state vcams:screen (false/true → off/on
                             texture), placement_filter: tops only
  items/v_cam.json, v_monitor.json  ← the blocks' items (same id, block_placer.replace_block_item: 2D icon + name)
  items/v_tablet.json      ← vcams:v_tablet (plain item, stack 1, touch interact button vcams.action.watch)
  items/v_book.json        ← vcams:book «V-Book» (stack 1, glint, vanilla interact button action.interact.read; creative
                             inventory «items»; keepOnDeath is set on the stacks the script gives)
  recipes/v_cam.json, v_monitor.json, v_tablet.json  ← the approved recipes (pinned by tests/unit/recipes.test.mjs)
src/resource_pack/
  manifest.json, texts/{languages.json, en_US, en_GB (= en_US), ru_RU}.lang (names: V-Cam / V-Monitor / V-Tablet keys)
  models/blocks/v_cam.geo.json (geometry.vcams.v_cam_wall|_floor|_ceiling), v_monitor.geo.json  ← generated
  textures/blocks/vcams/*, textures/items/vcams/*, terrain_texture.json, item_texture.json, blocks.json (sounds)
                           ← generated textures; the add-on's own textures only under a namespaced folder
tools/make-assets.py       ← regenerates the models, block textures and item icons incl. the V-Book (pure Python, box UV)
tools/make-icon.py         ← draws the pack icon (decision 16) into docs/icon/pack_icon.png; `--pack` writes both
                             packs' pack_icon.png (only together with a version bump; pure Python)
tests/unit/                ← node:test (npm test): cams.js, view.js (the view state machine, the area pool, the far-view
                             limit and the settings that change it), settings, names, the V-Book's pages (every
                             settings combination × languages), lang files + item names, text helpers, recipes, RP assets
tests/e2e/                 ← headless BDS 1.26.13.1 (Docker): run.sh [--smoke|--nocheats|--bots|--keep], run-filter.sh,
                             render_forms.mjs (forms-*.md; fails on missing keys, coloured buttons, non-pixel glyphs)
tests/e2e/bot/             ← real-client bots (bedrock-protocol): setup.sh, lib.mjs, items.mjs, run_bots.mjs
tools/build-mcaddon.sh     ← dist/VCams-v<version>.mcaddon; refuses on version mismatch, on a changed src/
                             under a released version (tag vX.Y.Z or vX.Y.Z-*), without pack icons
tools/playtest/            ← LAN BDS for phones/tablets (NetherNet, port 19132)
tools/client-emu/          ← the retail game in the Android emulator (shared AVD via CLIENT_EMU_LOCAL), scene.sh
                             (SCENE_BP_DIR=<dir> runs another BP, e.g. a spike build — the only change vs the template)
spikes/stage0/             ← throwaway stage-0 spike (README): spike.js (camera view / input / HUD probes), run.sh +
                             spike_bots*.mjs (BDS + bots, cheats off), scene.sh (the same in the emulator scene)
store/curseforge/          ← store page kit (description EN then RU, summary, changelog, upload checklist)
docs/icon/pack_icon.png    ← the approved pack icon (= src/*/pack_icon.png since v0.1.1)
docs/                      ← v0.1-SPEC.md (the authoritative implementation spec: data, modules, exit-path table, tests,
                             reviews), DESIGN.md (stage 0 + options + the owner's decisions, Russian), stage0/ (reviewed
                             emulator frames), release notes vX.Y.Z-RN.md, the beta tester checklist (Russian)
QUESTIONS.md               ← the in-game checklist (only what needs a screen) + open questions
```

## Architecture
The authoritative description is `docs/v0.1-SPEC.md` §3–§4 (with the exit-path table). In short:
- **Registry**: one world dynamic property per camera (`vcams:cam|<dim>|x|y|z` → `{"v":1,o,on,n,f,d}`) and monitor
  (`vcams:mon|…` → `{v,o,on}`); registered on `playerPlaceBlock`, unregistered on break/explosion and by a cursor poll
  (two wrong readings ≥ 3 ticks apart; unloaded = unknown). Blocks placed by commands/structures stay unregistered.
- **Lists**: tablet = own cameras (+ «All cameras» for operators), monitor = its owner's cameras to anyone (any hand;
  setting 5: only its owner and operators), `/vcams:cameras` = all. The book's «My cameras» / «All cameras» reuse the
  list with `opts.onPick` (→ the camera card instead of a view).
- **Settings** (`settings.js`, world property `vcams:settings` = `{"v":1, …changes}`): every change goes through
  `engine.applySettings(next, by)` — setting 1 re-times running far views (`viewing.setFarLimit`: never closes without
  the 30-s warning), 2 caps the areas in use (`pool.limit`, checked in `plan()`), 3 ends running far views
  (`setFarOn` → reason `farOff`), 4 is read in `entityHurt` (off: a «You are being hit!» notice, a lethal hit still
  ends the view), 5 in `allowed()`/`monitorUsable()` (also the 10-tick check and a stale list answer), 6 in the
  V-Cam's custom component `vcams:cam_rules` (`beforeOnPlayerPlace` + `cancel`, spike C1).
- **Names**: the camera record's optional `nm` (cleaned by `names.js` on write and read; always shown as `{text}`);
  `renameCamera(player, key, shown, text)` writes only if the record at that key still has the shown owner and number.
- **The V-Book** (`book.js`): first spawn → after 40 ticks one book (player property `vcams:book_given` once it is in
  the inventory; a full inventory is retried every 40 ticks); taps on blocks follow the tablet's rule (doors, chests…
  act unless sneaking); on a V-Cam: its card (owner or operator), else the book. Tablet taps: doors/containers/switches act normally unless sneaking. One pending list per
  player; rights, the monitor and the camera re-checked after the answer; 20 per page.
- **View** (`view.js` effects carried out by `cams_engine.js`): lock Movement/Jump/Sneak (only enabled ones), hide what
  was visible except TouchControls, marker `vcams:view` = `{locked, hud, touch}`; jump / `/vcams:exit` / damage /
  death / respawn / dimension / game mode / camera or monitor gone / de-op / `/vcams:release` end it; a dead or departed
  player keeps the marker (restored at the next spawn). Far cameras: a shared ticking area (`vcams_v1…4`, gate:
  refused → no view), the camera set only once the chunk is
  loaded (short black fades meanwhile; 100 ticks → re-add, 200 → «сигнал потерян»). Actionbar: a steady line + notices.
  A just-removed area name is avoided; when it can't be (a move, a re-add), its add runs 2 ticks later, is cancelled
  if the area was removed meanwhile, and a late refusal ends the waiting views («нет зоны»). A switch the world has no
  slot for moves the viewer's own area; a re-add goes to the area's own place, once per area. The bottom line names
  the owner of someone else's camera. A far view closes after 10 minutes in a row (owner decision 10: `timeCheck` in
  view.js: 30 s before, the steady bottom line becomes «… ∙ скоро закроется» + a chat line; far → far keeps the clock,
  a near camera stops and resets it).

Patterns that worked (§4): logic in pure modules
with no Minecraft imports + unit tests; before-events and command callbacks are read-only → writes, `form.show`,
`addItem` via `system.run`; markers + safety nets for engine-driven actions (test each path separately); spread
per-object polling (hash of coordinates mod N), every tick only while a player watches; one versioned JSON world
dynamic property per object (`{"v":1,…}`, readers for old versions, migrate once); `export const __internals` for
the E2E build only. Logging: `ctx.log` (console.warn — it reaches a player's content log) only for problems (a refused
ticking area, unreadable settings, exceptions, form and give errors); `ctx.info` (console.log) for routine events
(the settings at load, a settings change, a rename, a closed view, a book given).

## Verified facts (inherited from Prank Chest — BDS 1.26.13.1 / 1.26.66.1 / 1.26.70.3, retail Android 1.26.70.3)
- **Script-run commands bypass rights and cheats:** `player.runCommand()` / `dimension.runCommand()` from a script is
  held neither to the player's permission level nor to the cheats setting → every command checks `isAdmin` itself;
  "a real player can type it with cheats off" is proven only by a real client (`run.sh --bots`, or the retail game).
- `isAdmin(p)` = `playerPermissionLevel === Operator` or `commandPermissionLevel >= GameDirectors`; the local world's
  host is an Operator; joiners default to Member.
- Simulated players: Member (1) / command level Any (0), `commandPermissionLevel` writable; a script's `op` does NOT
  make them Operators; `isFirstEvent` is always false; no `playerInteractWithBlock` when they open a chest; world-level
  spawning needs BDS ≥ 1.21.120 (older: `run.sh --smoke`).
- Custom command parser: a `String` parameter can't take `30` (a number) or `1:30` (split at `:`) → Float + unit enum;
  parameters can't change on `/reload` → restart. `/reload` can't load a newly added script file → restart.
- `form.show()` resolves `canceled` / `UserBusy` while the chat is open (always right after a slash command on touch).
- **A client keeps a server's (or an imported) resource pack by uuid + version** — a changed lang under the same version
  shows the OLD texts, and the same version can't be imported again («Обнаружен дубликат набора»). Bump the version for
  every build that leaves this Mac.
- **An import does NOT replace the installed version** (retail 1.26.70.3 / 1.26.71.1, Prank Chest 2026-12-18…21): both
  stay installed, a world keeps the version it names, and both can be active at once → the update steps in the README.
  V-Cams 0.1.0 → 0.1.1 on retail 1.26.71.1 (2026-12-21): the new BP is the last one under Available; removing the old BP
  leaves its RP active ABOVE the new one → remove it by hand; the camera, the items and the inventory survive.
- **Item/block names:** BDS prints the `display_name` value as is in vanilla command feedback (`/give` receipt) →
  the lang key IS the English name (`Security Camera=Security Camera`; ru_RU translates it). No spaces or `=` in a key.
- **Pixel font (retail 1.26.70.3):** ASCII, Latin-1 (incl. U+00A0, «», ·), Cyrillic, "—", "…", "×", "≤", "∙", "■",
  "»" stay pixel; "•", "→", "✔", "✓", "▪", "►" switch the whole element to a thin fallback font.
- A colour code carries across "\n" in a form body (join lines with "§r\n"); no colour codes in button labels
  (#C6C6C6 buttons, green while pressed: §7 grey 1.36:1). Material colours render differently from their documented
  hex — judge contrast only on real screenshots.
- `system.currentTick` persists across restarts; a chunk that is unloaded is not processed.
- Experimental items (e.g. copper gear on 1.21.100 without the experiment): `new ItemStack(id)` works but
  `ItemTypes.get(id)` is undefined and the item vanishes in a container → check `ItemTypes.get` first.
- `menu_category: none` breaks `/give` on item `format_version` < 1.21.120 → give such items from the script.
- An RP file at a vanilla texture path repaints that vanilla texture everywhere (Prank Chest v0.2) → namespaced folders.
- Icon paths are not an API: `textures/ui/mute` and `textures/items/barrier` don't exist (`ui/mute_on` is a crossed-out
  chat bubble, `blocks/barrier`); check every path in Mojang/bedrock-samples.
- BDS ≥ 1.26.5x accepts only NetherNet from real clients (`transport=nethernet`, `server-udp-ports=<LAN IP>:<port>:<port>`
  behind Docker NAT); the bots speak RakNet (`run.sh --bots` sets `transport=raknet`; jsp-raknet patched to RakNet 11;
  bedrock-protocol 3.61.0 knows protocols up to 1.26.60 — bots verified on BDS 1.26.13.1 and 1.26.66.1 only).
- Docker on Apple Silicon: the amd64 image only (arm64/box64 crashes); console input via `tests/e2e/bds-cmd.sh`.
  Changing env (cheats, permission) recreates the container — its log starts over.

## Verified facts — this add-on (do not re-litigate)
Stage 0, 2026-12-12 (`spikes/stage0/`, details and frames in `docs/DESIGN.md` F1–F15). "Retail" = the real game
1.26.70.3 on Android (emulator, touch) against BDS 1.26.70.3; "bots" = bedrock-protocol on BDS 1.26.66.1, cheats off,
players Members.
- Script API 2.1.0 stable has the whole view: `Camera.setCamera/clear/fade`, `PlayerInputPermissions` (11
  categories), `playerButtonInput` (Jump/Sneak, Pressed/Released), `onScreenDisplay.hideAllExcept/
  resetHudElementsVisibility/isForcedHidden` (incl. `HudElement.TouchControls`), `player.inputInfo`. No API for a
  second view / render-to-texture / map pixels in any typings (2.1.0…2.14.0-beta) → no live picture on a monitor.
- `setCamera` from a script works for a Member with cheats off; cameras are per player (two players on two cameras at
  once, each client gets only its own `camera_instruction`). (bots)
- **Retail:** with Movement + Jump + Sneak locked, the touch jump button still fires `playerButtonInput` Jump Pressed
  (Released 3 ticks later), sneak fires Pressed + Released in one tick; the exit works within 1 tick; the joystick
  doesn't move the player; dragging doesn't rotate a free camera. Hiding `TouchControls` too removes the jump/sneak
  buttons → no way out on touch → always keep TouchControls.
- **Retail:** the camera view, the input locks and the hidden HUD survive death + respawn. After a server restart +
  rejoin the locks/HUD were back to normal (bots); a rejoin within one server run too (retail, below). → The engine
  (E2E V8, V10) ends the view at death with world effects only and keeps the marker; the next spawn restores exactly
  what the marker lists — never a blind unlock: a lock that was already off before the view stays off (a
  Movement/Jump/Sneak lock someone else sets DURING the view is lifted with ours).
- Chunks: on `setCamera` the server re-centres the chunk publisher on the camera (`network_chunk_publisher_update`
  with the camera's coordinates) and sends the chunks around it that are loaded — it loads none for a camera.
  Retail with render distance 7: a camera up to ~80 blocks from the player shows the world, 96+ only sky. Scripts see
  blocks only in the simulation area (~4 chunks: `getBlock` → undefined at 76 blocks while the client still draws it).
- **A ticking area (radius 2 chunks) at the camera makes any distance work** (256 and 600 blocks, mobs and armor
  stands drawn, the area ticks); fresh chunks appear in ~2–3 s. `tickingarea` via a script's `runCommand` works with
  cheats off. At most 10 ticking areas per world (shared; the E2E stand uses one: `e2e_area`). Mojang's docs call a
  camera in an unloaded area "not a supported scenario" (MCPE-173523 Won't Fix) → re-check after game updates.
- The player sees their own body from a camera (third-person look).
- **Custom blocks (stage 0b, 2026-12-12; BDS 1.26.13.1 E2E + retail):** block/item `format_version` 1.21.100 loads
  (BDS 1.26.13.1 logs one known quirk line per block — below; the others log nothing); `minecraft:geometry` and `minecraft:transformation` inside permutations work (one model
  per mount, rotation [0, r, 0] — north 0, west 90, south 180, east 270 for a north-looking model, checked visually);
  `placement_position` gives `minecraft:block_face` = the clicked face (wall camera looks away from the wall),
  `placement_direction` with `y_rotation_offset: 180` gives the direction toward the player; a custom bool state
  swaps `material_instances` (monitor on/off); `placement_filter` `allowed_faces: ["up"]` refuses walls; an item with
  the block's id + `block_placer.replace_block_item: true` replaces the block item (2D icon, lang name; `/give`
  feedback prints "V-Cam"); a survival break drops that item. Simulated players place custom blocks with
  `useItemInSlotOnBlock(slot, loc, Direction, faceLocation)` and get the same states as a real touch placement.
- **Retail:** `inputInfo.getMovementVector()` reads the joystick while Movement is locked (forward y≈+0.73, left
  x≈+0.77, right x≈−0.76) and the player stays put → joystick camera switching is possible.
- **Retail:** a rejoin within one server run also comes back with a normal view, full control and HUD.
- Spikes S1–S4 (2026-12-12, `docs/v0.1-SPEC.md` §9): `minecraft:movable` immovable works at format 1.21.100 (pistons
  can't move the blocks); `player.id` of a real (xuid) player is the same after a rejoin, offline bots get a new id
  per join (match owners by id, then by name); `setCamera` yaw 180 N / 0 S / −90 E / 90 W, pitch > 0 = down; the
  actionbar is visible with the HUD hidden but fades after ~3 s, and "·" looks like a dash in the pixel font.
- **v0.1 retail walk (2026-12-12, 1.26.70.3, EN + RU):** a touch placement registers cameras (chat line); the tablet's
  `minecraft:interact_button` with a CUSTOM lang key shows «Watch»/«Смотреть»; the list, the view, the actionbar (the
  Russian line fits on one line), sneak/joystick switching, jump exit, the monitor list and its screen state, a far
  camera at 300 blocks (fade → view; area `vcams_v1` added and removed), the damage exit — all as designed. A far
  camera logs a content-log WARN "Placing the camera outside a loaded and ticking chunk is not supported" while its
  area loads; the view still comes up.
- Simulated players: `interactWithBlock` on our monitor fires NO `playerInteractWithBlock` (the bots cover the tap);
  `useItemInSlot` fires `itemUse`; a teleport to another dimension did not end the view through
  `playerDimensionChange` → the engine also compares the viewer's dimension with the camera's every 10 ticks.
- **BDS refuses `tickingarea add` of a name removed in the same tick** (retail walk, BDS 1.26.70.3, 2026-12-12: a
  far-to-far switch lost both areas) → prefer a free name; re-add a just-removed name 2 ticks later.
- Retail: an **empty-hand tap on the monitor** fires `playerInteractWithBlock` (critique spike C3, spec §10); the
  tablet on a door opens the door, on grass the list (rule B); `adb shell input keyevent` (SPACE, W) does NOT reach the
  game on this AVD → the keyboard/gamepad exit is for the tester. `/vcams:exit` is the proven way out without a button
  (bots: a Member types it, cheats off); the `getButtonState(Jump)` fallback is unverified (nothing has needed it).
- **Retail walk 2026-12-12 (after 2a7d55e/fb88340, EN):** with touch «toggle crouch» on, sneak + a tablet tap on a door
  opens the camera list and the door stays shut; standing, the tap opens the door (rule B both ways); a camera 400
  blocks away shows the world with the steady line within ~1 s; far → near → far switching removes and re-adds the
  area; after the jump exit no area is left. The game's `minecraft://connect/?serverUrl=…&serverPort=…` deep link
  shows an «Online play is not rated» notice (Proceed) — needs the owner's OK, so join through Play → Servers → scroll
  to the bottom → «My servers» → the 19155 entry → PLAY → «Trust and Join» instead.
- **Retail walk of the new texts (2026-12-12, RU + EN, a debug copy of the BP):** the bottom line with another owner's
  name fits on one line on the phone («Камера 1 ∙ Steve ∙ 2 из 2 ∙ прыжок — выход, присесть — дальше»); the far-view
  warning (a 4-line chat message + the line), «10 минут прошли…», «слишком много далёких камер», «ты больше не
  оператор» all render in the pixel font. The game language is switched in the MAIN-menu Settings → Language (the
  in-game Settings have no Language); restore English (United States) after a walk.
- Setting the camera only after the chunk is loaded removes the content-log WARN «Placing the camera outside a loaded
  and ticking chunk is not supported».
- **Spike C1 (2026-12-13):** a block custom component's `beforeOnPlayerPlace` (stable 2.1.0, registered in
  `system.beforeEvents.startup` → `blockComponentRegistry`) DOES fire for our V-Cam placed from its item with
  `replace_block_item: true` (MCPE-187726 did not reproduce) — for simulated players (BDS 1.26.70.3) and a real-client
  bot (BDS 1.26.13.1); `cancel` leaves the block unplaced and the stack untouched (survival). With the V-Cam in hand
  `world.beforeEvents.playerInteractWithBlock` fires first (isFirstEvent true). A bot's click must target a block
  whose network id it sends (`useItemOn` defaults to stone at y −61: set stone there first; the flat world has grass).
- **Retail walk of the V-Book (2026-12-13, 1.26.70.3, the built .mcaddon imported after deleting the old packs from
  Storage; EN + RU):** a new creative world with cheats off gives the host the V-Book by itself (the blue icon, the
  «Read»/«Читать» button); every page renders in the pixel font with its icons (main page, «How it works» 1–4 — long
  pages scroll to their buttons —, recipes with letter grids, settings — labels over ~28 characters wrap onto two lines
  inside the button —, a choice page with the check icon); a touch placement passes the V-Cam's beforeOnPlayerPlace;
  the book tapped on grass opens the book, on the own camera its card (number, position with the dimension, mount and
  direction); renaming through the modal form; the 20-character name in the tablet's list and on the bottom line, which
  stays one line in EN and RU («Front door camera 01 ∙ 1 из 1 ∙ прыжок — выход, присесть — дальше»); the touch jump
  still leaves the view with the first-half-second guard. «Save & Quit» returns to the Play screen, not the main menu.
- **BDS 1.26.13.1 logs «[Blocks] block_definitions | … | blocks/<file>.json | Unexpected version for the loaded data»**
  for every custom block, even a minimal one with only a display name, in a fresh world (bisected 2026-12-13: format
  1.21.80–1.21.100, with or without traits/permutations/components); not on 1.21.100.7, 1.26.66.1, 1.26.70.3. The
  blocks work on 1.26.13.1 (full E2E). `run.sh` ignores exactly that line on 1.26.13.x only.
- A lethal hit (BDS 1.26.13.1 / 1.26.66.1 / 1.26.70.3, E2E V10): `entityHurt` comes before `entityDie` and the
  player's health already reads ≤ 0 → the view is ended by the hit (reason «damage»), detached, as at death.
- `system.runInterval(fn, 2)` + `system.currentTick % 10 === 0` never fires when the interval started on an odd tick
  → count the runs instead (bug found by the E2E, fixed).
- `scene.sh` scenes can't be restarted in place (the console FIFO exists) and a restarted server can't be re-joined
  until the game restarts (playbook §15) — test restarts with BDS + bots, not the scene.
- A Member's custom command with a `PlayerSelector` parameter: `@a`/`@s` are refused by the game itself
  (`commands.generic.permission.selector`) before the callback runs (1.26.13.1 and 1.26.66.1); a plain player NAME is
  refused the same way on 1.26.13.1 but reaches the callback on 1.26.66.1 → `/vcams:book <name>` checks rights itself.
- Bot flake (2026-12-13, BDS 1.26.66.1): two `--bots` runs in a row lost BOTH bots' connections at once (within 23 ms,
  no reason in the server log) while the guest waited for the V6 monitor list; the third run passed 33/33, as did
  1.26.13.1. The bots now record their client `error`/`kick`/`close` in the V6 check's detail. Not an add-on issue.
- **Two V-Cams versions active in one world: BOTH scripts run** (BDS 1.26.71.1, 2026-12-21, 0.1.0 + 0.1.1: both print
  «loaded»; the lower one fails only to register `vcams:cam_rules`; items come from the higher pack). There is no guard
  against it yet (Prank Chest 0.5.2 has one: `versions.js`) → activate the new one, then remove the old one, then open.
- **A Realm runs V-Cams** (v0.1.0, retail 1.26.70.3, 2026-12-19, the Realm's owner = Operator, cheats off): Realm Hub →
  World → the active slot's ⋮ → *Replace World* uploads a local world with its packs; the V-Book, `/vcams:status`,
  `/vcams:exit`, cameras, tablet, monitor, renaming and a far camera (ticking area 1 of 4, 0 after the exit) work there.
- **Packs on a Realm can be switched without replacing its world** (retail 1.26.71.1, 2026-12-22, v0.1.1): Realm Hub →
  World → *Edit world* → Behavior packs → Available → Activate (the RP comes along) → Resource packs: *Shared packs* on →
  the back arrow → *Save changes* (uploads the packs). Then on the Realm: version 0.1.1, both cameras with the given name,
  the monitor, the items in the inventory and a far camera (1 of 4 → 0) all work, also after the Realm closed and
  restarted the world (it saves and stops ~2 min after the last player leaves). The old version goes by itself.
- **«Active packs (0)» on a Realm doesn't mean that its world has no packs** (2026-12-21/22): the hub and *Edit world*
  leave out a version older than the one installed on the device. «V-Cams beta» showed 0 once the emulator had 0.1.1,
  while the Realm's save and a downloaded copy still had 0.1.0 (the Prank Chest session saw the same with its 0.5.1, which
  worked there). What a world really has: Saves → the save's details. From that session, the same night: *Restore*
  switches *Shared packs* off; saving soon after leaving the world can answer «There was a problem…» → OK, back, *Save
  changes* again; a world uploaded with both versions active got the old RP (keys instead of the new texts).
- `adb shell input text` can drop a letter in the game's chat (`/vcams:statu`), and the game answers any unknown command
  with «Cheats aren't enabled in this world.» → screenshot the chat line before Enter (a false bug report, 2026-12-19).
- Bot input flags (`*_raw` in `player_auth_input`) do NOT trigger `playerButtonInput` on BDS 1.26.66.1 (bedrock-protocol
  3.61.0) — test button input on the real client. bedrock-protocol's `update_client_input_locks` flag names are stale;
  the bits are `1 << InputPermissionCategory` (Movement 4, Sneak 32, Jump 64).

## Testing
- `npm test` (unit), `npm run typecheck` (tsc against the pinned typings), `tools/build-mcaddon.sh`.
- `tests/e2e/run.sh` — full suite on BDS 1.26.13.1 (+ restart persistence); `BDS_VERSION=1.26.71.1 tests/e2e/run.sh`
  for the iPad's build (also 1.26.66.1 and 1.26.70.3; about 3 minutes each); `BDS_VERSION=1.21.100.7 tests/e2e/run.sh --smoke` (minimum version); `--nocheats` (the tests
  tagged `{ nocheats: true }` on a cheats-off server); `--bots` (real clients, cheats off). `tests/e2e/run-filter.sh
  "name,…"` hot-reloads a running server (not for new files or changed command parameters).
- Shared resources on this Mac (also used by Prank Chest): take the E2E lock `/tmp/bedrock-locks/vcams-e2e` before
  `run.sh` (see `docs/agents/PROTOCOL.md`); this project's containers are `vcams-bds` (bots on UDP
  19148 — Prank Chest owns 19140) and `vcams-play` (TCP+UDP 19132, the same as Prank Chest's LAN server: stop
  one before starting the other); the client-emu AVD (emulator-5570) and scene port 19155 are one session at a time
  (lock `/tmp/bedrock-locks/emulator-5570`; other add-ons' sessions use it too). Take a lock as `mkdir <lock> && …`,
  never `mkdir <lock>; …` — a held lock must stop the start (2026-12-12: a `;` started a V-Cams scene on 19155 right
  after another session had locked the emulator).
- Never edit `tests/e2e/run.sh` / `tools/playtest/start.sh` while they run (bash reads them as it goes).
- Texts behind states the scene can't reach quickly (another owner, the 10-minute limit, a full pool, a de-op): run the
  scene with a debug copy of the BP — `SCENE_BP_DIR=<copy of src/behavior_pack>` whose main.js appends a
  `scriptevent vcams_dbg:set {…}` hook (set `viewing.farLimit`/`farWarn`, `viewing.pool.budget`, register a camera for
  a made-up owner through `__internals.engine._.register`). Never commit that hook.
- Run order before telling the owner something works: unit + typecheck → full E2E on the played versions →
  `--smoke` → `--nocheats` → `--bots` → the rendering client walk (both languages) → the beta tester.
- Still manual (`QUESTIONS.md`): sounds and their loudness, fun/feel, the iPad/Windows layouts.

## Release (skill §18, §21)
1. Bump the version everywhere at once (BP header + modules, RP header + module, BP→RP dependency, main.js `VERSION`,
   package.json — the build refuses a mismatch); `docs/vX.Y.Z-RN.md` (what changed, tests run, what is unverified).
2. All test layers above; `tests/e2e/.build/forms-*.md` reviewed; the rendering client walk with screenshots looked at.
3. Build; GitHub pre-release `vX.Y.Z-beta` (owner's OK) → `docs/BETA-TEST-ru.md` → fixes (a NEW version for every
   fixed build — devices keep the old pack otherwise) → release (Latest) → merge to `main` (`--no-ff --signoff`).
4. Store kit + changelog (`store/curseforge/`); tell users that a higher version replaces the old one.

## Playtest from another device
`tools/playtest/start.sh` (BDS with BP+RP mounted live from `src/`, creative flat world, cheats, everyone operator;
`ALLOW_CHEATS=false`, `DEFAULT_PLAYER_PERMISSION_LEVEL=member` for the member view). The client's game version must
equal `BDS_VERSION`. Device: Play → Servers → Add Server → this Mac's LAN IP, port 19132.

## Deleted (do not re-add)
- (Nothing yet.)
