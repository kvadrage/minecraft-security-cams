# V-Cams

Security cameras for Minecraft Bedrock Edition: put up a **V-Cam** on a wall, a floor or a ceiling, then look
through it from a **V-Monitor** or from anywhere with a **V-Tablet**. See who is at your door, watch the farm from the
mine, keep an eye on the base while you are far away — even hundreds of blocks away.

> **NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.**
> Free add-on. Contact: kvadrage@gmail.com · [Issues](https://github.com/kvadrage/minecraft-security-cams/issues)

## ⚠️ Read this first

- Looking through a camera switches **your own view**: your character stays where it is, can't move, and other
  players see it standing there. Jump to come back. Taking damage ends the view at once (operators can change that).
- A camera far away (more than 32 blocks from you, or in a part of the world that isn't loaded) is kept loaded (a
  *ticking area*) only while someone watches it, so mobs and redstone there keep running during that time. By default
  at most 4 far cameras can be watched at once (a world has 10 ticking areas in total), and a far camera for 10 minutes
  in a row: 30 seconds before, a warning; open it again right away if you need to. Operators change both in the
  V-Book's settings (or switch far cameras off).
- The add-on never changes blocks you didn't place. If it is removed, the view and the controls come back by
  themselves the next time you join. If the game closed while someone watched a far camera, open the world once
  with V-Cams before removing it (or, with cheats on, run `/tickingarea remove vcams_v1` … `vcams_v4` in each
  dimension that had a far camera — e.g. `/execute in nether run tickingarea remove vcams_v1`).
- Stuck in a view (no jump button on your device)? Type **`/vcams:exit`** — it works for everyone, without cheats.
  If the game answers *Cheats aren't enabled in this world*, the command has a typo (e.g. `/vcam:exit`).
- **Achievements are switched off for good in any world that has this add-on** (true for every add-on that isn't
  from the Marketplace). Try it in a new world or a copy.

## Features

- **V-Cam** (crafting table: iron ×3, glass pane, redstone dust) — place it on a wall (it looks away from the wall),
  on the floor or under a ceiling (it looks toward you). Each of your cameras gets a number: «Camera 1», «Camera 2»…
  — or a name of your own (up to 20 characters) from the V-Book.
- **V-Tablet** (copper ×6, diamond, glass pane, redstone dust) — use it anywhere (touch: the **Watch** button; PC: right-click)
  to pick one of **your** cameras. Doors, chests and levers still work while you hold it (sneak to open the list on
  them). Operators also get an **All cameras** button.
- **V-Monitor** (iron ×4, diamond, glass pane, redstone dust) — stands on a desk or a floor; anyone who taps it gets the
  cameras of the monitor's owner. Its screen lights up while someone watches through it.
- **In the view:** jump — leave; sneak or the joystick right — next camera; joystick left — previous one.
- **V-Book** — every player gets one at the first join (`/vcams:book` gives you another if you lost it): how it all
  works (the pages follow the current settings), **My cameras** (each camera's card: where it is, which way it looks,
  **Rename**), the recipes, and what to do if something goes wrong. Tap one of your cameras with the book to open its
  card. Operators also get **Settings**, **Status and views** (who watches what; close someone's view) and **All
  cameras**.
- **Settings** (operators, in the V-Book; the defaults keep the behaviour above): far-view limit 5 / **10** / 20 /
  30 minutes / no limit; far cameras at once 1 / 2 / **4**; far cameras **on** / off; exit on damage **on** / off; who
  watches through a monitor **everyone** / its owner and operators; cameras per player **no limit** / 5 / 10 / 20.
  The first four apply to everyone, the last two not to operators.
- Everyone: `/vcams:exit` (leave the view), `/vcams:book` (a V-Book for yourself). Operators: `/vcams:status`,
  `/vcams:cameras` (every camera in your dimension), `/vcams:release <player>` (end someone's view), `/vcams:book <player>`. All of
  them work without cheats.
- English and Russian.

## Install

Download `VCams-v<version>.mcaddon` from the [latest release](https://github.com/kvadrage/minecraft-security-cams/releases/latest) (betas are
pre-releases: `/releases/latest` skips them). Or build it: `tools/build-mcaddon.sh` → `dist/VCams-v<version>.mcaddon`.
Requires Bedrock **1.21.100** or newer. No experiments, no cheats.

- **Windows, Android, ChromeOS:** open the `.mcaddon` file — Minecraft imports it.
- **iPhone/iPad:** download the file in Safari, open it in the **Files** app (Downloads), tap **Share → Minecraft**
  (if Minecraft isn't listed, tap *More*). Tapping the file alone only shows a preview. Email doesn't work: Gmail
  refuses `.mcaddon` attachments — send the release link instead.
- Then *World settings → Behavior packs → V-Cams → Activate* (its resource pack comes with it). If the import says
  *duplicate pack*, that version is already installed — just activate it. A newer version is installed next to the
  old one, see *Update from an older version* below.
- **Xbox, PlayStation, Switch:** consoles can't import add-ons, but they can join a world hosted on a PC, phone or
  tablet that has V-Cams (the host's game sends its resource pack; both devices need the same game version).
- **Realms and dedicated servers:** apply the packs to the world on Windows/Android/iOS before uploading it to a
  Realm, or switch them on in the Realm's own world: *Realm Hub → World → Edit world → Behavior packs*, then leave with
  *Save changes*; on a Bedrock Dedicated Server put the two packs into `development_behavior_packs` /
  `resource_packs` (or `behavior_packs`) and list them in the world's `world_behavior_packs.json` /
  `world_resource_packs.json`.
- **Removing it:** deactivate V-Cams in the world's settings. Cameras and monitors stay as unknown blocks; a view in
  progress and its controls come back to normal at the next join (see «Read this first» about ticking areas).

### Update from an older version

Minecraft keeps the old version when you import a new one, and a world stays on the version it has. So:

1. Open the new `.mcaddon` with Minecraft, as above.
2. The world's settings (the pencil) → *Behavior packs* → *Available*: activate the new V-Cams, it is at the end of the
   list. If the game asks *Update world?*, choose **Add the pack anyway**. v0.1.0 has a dark blue icon, v0.1.1 a dark
   green one.
3. *Active*: remove the old V-Cams. The game warns about lost data; choose **Just continue**. Your cameras, their
   names and the settings stay.
4. *Resource packs* → *Active*: remove the old *V-Cams Resources* too; it doesn't go by itself.
5. Open the world; an operator can check the version with `/vcams:status`.

Do it in this order and don't open the world in between: without V-Cams the items from it disappear from inventories
and chests, and two versions switched on at once get in each other's way.

## Development

```
npm install                     # typings (tsc only; the game needs nothing)
npm test                        # unit tests: camera records and lists, the view state machine, settings, camera names, the V-Book's pages, lang files, text helpers, recipes, RP assets
npm run typecheck
tests/e2e/run.sh                # headless BDS 1.26.13.1 in Docker: full suite + restart
tests/e2e/run.sh --nocheats     # cheats off
tests/e2e/run.sh --bots         # real-client bots (bedrock-protocol), cheats off
tools/playtest/start.sh         # LAN server for a phone/tablet
tools/build-mcaddon.sh          # dist/VCams-v<version>.mcaddon (refuses an unbumped version)
```

Built with the `bedrock-addon-pipeline` playbook (unit tests, headless BDS end-to-end tests with simulated players,
a scripted player, real-client bots, a real rendering client, a beta tester).

## License

Apache-2.0 — see `LICENSE`.
