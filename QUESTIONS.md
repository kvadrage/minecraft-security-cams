# QUESTIONS — status for v0.1.1

## In-game checklist (only what needs a screen)

### v0.1.1 = v0.1.0 with a new pack icon (released 2026-12-24 before this check: the owner on the iPad / Windows and the beta tester still go through it)

Import `VCams-v0.1.1.mcaddon`, open a world where you are the host, cheats **off**.

**Already proven without a person** (don't re-check by hand):
- unit tests: records, lists, view poses of all 12 placements, the view state machine and its effect order (incl. the
  far-view limit), the ticking-area pool, joystick hysteresis, see-through and interactive blocks, lang files, names,
  text helpers, recipes (no vanilla collision), RP assets;
- E2E with simulated players (BDS 1.26.13.1 / 1.26.66.1 / 1.26.70.3; smoke 1.21.100.7): blocks load, every placement
  state, placement on a wall/floor/ceiling, pistons can't move them, breaking drops the item, registry (owner,
  numbers, unregister on break / an explosion / `/setblock`), lists (own / operator / monitor), the view (locks, HUD,
  marker), each kind of exit (the exit itself after jump; damage, a lethal hit, death, dimension, game mode, the
  camera broken or removed under its viewer, `/vcams:release` — the exact trigger per row is in the spec's exit
  table), far cameras' ticking areas (one re-add per shared area, at its place; a connecting view's checks),
  marker restore (kept through death, restored at the respawn with the HUD; hidden touch controls), the registry and
  the removal of leftover areas (also beyond the budget, in two dimensions) after a restart; `/vcams:exit`
  (script-run); an operator's «All cameras» button; a de-opped operator's view ends; a monitor removed under its
  viewer, or broken while its list is open; a full pool / a full world = no view, with the right message; deferred
  area adds; a switch in a full world moves the viewer's own area; a viewer who leaves takes the area away; the
  far-view limit (shortened: the warning stays the bottom line through a switch, then the exit); the owner's name on
  a guest's bottom line; the «faces a block» warning (stone, double slab, sea lantern yes; grass, glass, carpet,
  copper bars and grates no);
- real-client bots (cheats off, Members): the tablet's real form, the view packets, the damage exit, a real monitor
  tap, a Member's `/vcams:cameras` refused, a Member typing `/vcams:exit`, the tablet on a chest opens the chest; the
  V-Book given at the first join, `/vcams:book` (have one; a selector or another name refused), «Read» in the air,
  the book on stone (the book), on a chest (the chest), on the own camera (its card → a name typed on a real client is
  stored), on someone else's camera (the book); the camera limit stops a real client's sixth V-Cam;
- E2E for the V-Book, settings and names (scripted player): every page for a Member and an operator, the pages
  following each setting, the card and renaming (errors, rights, races, an operator's rename), each setting's effect
  incl. changes on the fly (far-view limit re-timed, places capped, far cameras off, damage off, monitor owner-only,
  cameras per player with real placements), Reset, Status and views closing a view, the automatic book (once; a full
  inventory waits), a view opened within the jump grace;
- the retail game 1.26.70.3 on Android (emulator, touch), English and Russian: placement by touch, the tablet's
  «Watch/Смотреть» button, the list, the view and its actionbar, sneak / joystick switching, jump exit, the monitor's
  list and screen, a far camera (fade, area added and removed), the damage exit; after the v2 rework (2026-12-12): the
  tablet on a door opens the door and on grass the list with «All cameras», an empty-hand monitor tap, far-to-far
  switching (300 ↔ 900 blocks: one area at a time, no content-log warning), the area removed on exit; after the review
  fixes (2026-12-12, EN): sneak + the tablet on a door opens the list (the door stays shut), a 400-block camera, far ↔
  near switching removes and re-adds the area.
- the retail game with the built .mcaddon (2026-12-13, EN + RU): the V-Book given at the first join, every book page
  (main, How it works 1–4, recipes, settings, a choice page), the book on grass (the book) and on the own camera (its
  card), renaming in the modal form, the name in the list and on the bottom line (one line with 20 characters in both
  languages), the jump exit with the first-half-second guard;
- the retail game, the new texts (2026-12-12, RU + EN, a debug copy of the pack with a short limit): the bottom line
  with another owner's name (fits on one line on a phone), the far-view warning (chat + line), «10 минут прошли»,
  «слишком много далёких камер», «ты больше не оператор».

**Only a person can judge** (the beta tester: `docs/BETA-TEST-ru.md`):

V1. **Looks.** A V-Cam on a wall, on the floor and under a ceiling; a V-Monitor on a desk. Do they look like a
    security camera and a monitor at your GUI scale? Do they face the right way (a wall camera looks away from the
    wall, a floor/ceiling camera toward where you stood)?
V2. **The view.** Tablet → a camera: is the picture where the camera's lens is? Is the line at the bottom («Камера 1 ∙
    1 из 2 ∙ прыжок — выход, присесть — дальше») readable and not cut off on your screen?
V3. **Keyboard / gamepad** (the owner on Windows 1.26.13; the gamepad part also on the PS5, BETA-TEST-ru.md item 4): Space leaves the view, Shift goes to the next camera, A and D switch
    cameras (the book promises it); right-click with the tablet opens the list. With a gamepad: does A, which picks the camera in the list, leave the view at once, or
    does the view stay and A then leave it? On iPad: the «Смотреть» button, jump/sneak buttons. (Critique spike C1.)
V3b. **A camera against a block** (critique spike C6; the owner, optional — not in the tester's checklist): a wall camera in a 1-deep notch facing stone, with a lit room
    behind the stone — does anything behind the stone show through?
V4. **Sound while watching**: do you hear what happens at the camera or around your character? (Unverified: the
    emulator records no sound.)
V5. **Far camera** (200+ blocks): the black «Подключение…» screen, then the view — how long on your device? Mobs move?
V6. **Recipes** (survival): the crafting table and the recipe book show V-Cam, V-Monitor, V-Tablet.
V7. **Two players**: a friend taps your monitor (sees your cameras), uses their own tablet (sees only theirs); while
    you watch, your character stands still where you left it.
V8. **The V-Book on a real screen** (iPad, a TV): every page readable in the pixel font, the recipe grids line up well
    enough, the card, the rename field (Cyrillic names too), the settings with the check icon on the current choice.
V9. **A console joining a world hosted on a phone/tablet** (the owner's PS5 → iPad, 2026-12-13): the resource pack
    downloads; the gamepad in the view (✕ leaves, R3 next, the left stick switches); does ✕ that picks the camera in
    the list leave at once? (v0.1.0 ignores jump for the first half second of a view for exactly this.)

## Design questions — answered (the owner's decisions, with dates)

- (2026-12-12) Names: V-Cams, `vcams`, «V-камера» / «V-монитор» / «V-планшет».
- (2026-12-12) All seven recommendations of `docs/DESIGN.md` accepted (far cameras via ticking areas; tablet = own,
  monitor = its owner's, operators all; jump exit, sneak next (+ joystick); exit on damage; recipes; custom models;
  Script API 2.1.0).
- (2026-12-12) Block looks and recipes approved.
- (2026-12-12) The design critique's Q1–Q3, «Да, все три»: the tablet lets interactive blocks act (sneak + tap = the
  list); far views close after 10 minutes in a row with a 30-s warning (near views unlimited); an operator's tablet =
  own cameras + «All cameras», the bottom line names other owners.
- (2026-12-12) «Да, в бету»: the public repo and the pre-release v0.1.0-beta.
- (2026-12-12) Before the beta (DESIGN.md decisions 12–14): a diamond in the monitor's and the tablet's recipes; a
  book with instructions for everyone and settings + tools for operators in this beta (the six proposed settings);
  cameras can get their own names.
- (2026-12-12) The book's design К1–К5 «Да, всё так» (decision 15): the V-Book for every player at the first join,
  renaming from the book, names ≤ 20, `/vcams:cameras` + `/vcams:book`, settings 1–4 for everyone and 5–6 not for
  operators.
- (2026-12-21) The pack icon: the same picture on a dark green background (decision 16), from the next version on.
- (2026-12-24) «Зарелизь на github»: the full release v0.1.1 (Latest), the very file of the beta, before the check on the
  devices; `main` still waits for that check.

## Open questions

- Two V-Cams versions switched on in one world both run (BDS 1.26.71.1, 2026-12-21): port Prank Chest 0.5.2's guard
  (only the newest works, a window tells the operator what to remove) before the first real code update?
- Cameras/monitors placed by commands or structures aren't registered (v0.1). A `/vcams:claim` in v0.2?
