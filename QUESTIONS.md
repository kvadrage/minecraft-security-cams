# QUESTIONS — status for v0.1.0

## In-game checklist (only what needs a screen)

### v0.1.0 (before it is released — the owner on the iPad / Windows, then the beta tester)

Import `VCams-v0.1.0.mcaddon`, open a world where you are the host, cheats **off**.

**Already proven without a person** (don't re-check by hand):
- unit tests: records, lists, view poses of all 12 placements, the view state machine and its effect order, the
  ticking-area pool, joystick hysteresis, lang files, names, recipes (no vanilla collision), RP assets;
- E2E with simulated players (BDS 1.26.13.1 / 1.26.66.1 / 1.26.70.3; smoke 1.21.100.7): blocks load, every placement
  state, placement on a wall/floor/ceiling, pistons can't move them, breaking drops the item, registry (owner,
  numbers, unregister on break / `/setblock`), lists (own / operator / monitor), the view (locks, HUD, marker), every
  exit path (jump, damage, death, dimension, game mode, camera gone, `/vcams:release`), far cameras' ticking areas,
  marker restore (kept through death, restored at the respawn with the HUD; hidden touch controls), the registry and
  the removal of leftover areas (also beyond the budget, in two dimensions) after a restart; `/vcams:exit`
  (script-run); an operator's «All cameras» button; a de-opped operator's view ends; a monitor removed under its
  viewer, or broken while its list is open; a full pool / a full world = no view, with the right message; deferred
  area adds; a switch in a full world moves the viewer's own area; a viewer who leaves takes the area away; the
  «faces a block» warning (stone yes; grass, glass, carpet no);
- real-client bots (cheats off, Members): the tablet's real form, the view packets, the damage exit, a real monitor
  tap, a Member's `/vcams:list` refused, a Member typing `/vcams:exit`, the tablet on a chest opens the chest;
- the retail game 1.26.70.3 on Android (emulator, touch), English and Russian: placement by touch, the tablet's
  «Watch/Смотреть» button, the list, the view and its actionbar, sneak / joystick switching, jump exit, the monitor's
  list and screen, a far camera (fade, area added and removed), the damage exit; after the v2 rework (2026-12-12): the
  tablet on a door opens the door and on grass the list with «All cameras», an empty-hand monitor tap, far-to-far
  switching (300 ↔ 900 blocks: one area at a time, no content-log warning), the area removed on exit.

**Only a person can judge** (the beta tester: `docs/BETA-TEST-ru.md`):

V1. **Looks.** A V-Cam on a wall, on the floor and under a ceiling; a V-Monitor on a desk. Do they look like a
    security camera and a monitor at your GUI scale? Do they face the right way (a wall camera looks away from the
    wall, a floor/ceiling camera toward where you stood)?
V2. **The view.** Tablet → a camera: is the picture where the camera's lens is? Is the line at the bottom («Камера 1 ∙
    1 из 2 ∙ прыжок — выход, присесть — дальше») readable and not cut off on your screen?
V3. **Keyboard / gamepad** (Windows 1.26.13): Space leaves the view, Shift goes to the next camera; right-click with
    the tablet opens the list. On iPad: the «Смотреть» button, jump/sneak buttons.
V4. **Sound while watching**: do you hear what happens at the camera or around your character? (Unverified: the
    emulator records no sound.)
V5. **Far camera** (200+ blocks): the black «Подключение…» screen, then the view — how long on your device? Mobs move?
V6. **Recipes** (survival): the crafting table and the recipe book show V-Cam, V-Monitor, V-Tablet.
V7. **Two players**: a friend taps your monitor (sees your cameras), uses their own tablet (sees only theirs); while
    you watch, your character stands still where you left it.

## Design questions — answered (the owner's decisions, with dates)

- (2026-12-12) Names: V-Cams, `vcams`, «V-камера» / «V-монитор» / «V-планшет».
- (2026-12-12) All seven recommendations of `docs/DESIGN.md` accepted (far cameras via ticking areas; tablet = own,
  monitor = its owner's, operators all; jump exit, sneak next (+ joystick); exit on damage; recipes; custom models;
  Script API 2.1.0).
- (2026-12-12) Block looks and recipes approved.

## Open questions

- The pack icon is a placeholder (pixel-art camera) — the owner may want another one.
- Cameras/monitors placed by commands or structures aren't registered (v0.1). A `/vcams:claim` in v0.2?
- Q1–Q3 of the design critique (asked 2026-12-12; the recommended defaults are implemented until the owner answers):
  Q1 the tablet on blocks — B (doors, containers, switches act; sneak + tap opens the list); Q2 a time limit for far
  views — none yet (recommended: 10 minutes with a warning); Q3 the operators' tablet — B (own cameras + «All
  cameras»).
