# MotoRush

A Road Rash–style arcade motorcycle combat racer, built with **Three.js**,
**TypeScript** and **Vite**. Eight riders, public roads, and no rules worth
mentioning. Punch your rivals off their bikes, dodge oncoming traffic at
250 km/h, and try not to get pulled over.

![built with Three.js](https://img.shields.io/badge/three.js-r169-black)
![typescript](https://img.shields.io/badge/typescript-strict-3178c6)
![tests](https://img.shields.io/badge/tests-1%2C225%20unit%20%2B%2060%20e2e-success)

## Playing

| Action                  | Keyboard         | Gamepad            | Touch          |
| ----------------------- | ---------------- | ------------------ | -------------- |
| Throttle                | `W` / `↑`        | RT or A            | GAS            |
| Brake                   | `S` / `↓`        | LT                 | BRAKE          |
| Nitrous (hold)          | `Shift` / `N`    | Y                  | NOS            |
| Steer                   | `A` `D` / `←` `→`| Left stick         | ◀ ▶            |
| Punch left / right      | `Q` / `E`        | LB / RB            | ✊ ✊           |
| Punch nearest rider     | `F`              | —                  | —              |
| Racing line on / off    | `L`              | —                  | —              |
| Pause                   | `P` / `Esc`      | —                  | —              |
| Mute                    | `M`              | —                  | —              |

**Holeshot:** hold the throttle as the lights go out for a launch boost. Jump
the start and you lose it.

**Corners:** most of the road is flat out. The quarter turns are not. The
chevrons painted ahead show the line, coloured by your speed now against the
speed to be doing there: green is fine, amber is close, red means brake. Take one
too fast and the tyres let go, and you run wide into the barrier.

**Auto brake** slows you for whatever is coming, even with the throttle held, and is
on until you switch it off in the menu. Holding the arrow into a bend takes you round
it either way, and no further than the inside of it.

**Nitrous:** every bike carries a tank, and it fills itself back up. Hold the
button to burn it - about three seconds from full - and let go to stop. It
refills faster the faster you ride, and in lumps for passing a car with less
than a metre to spare and for a punch that lands. Run it dry and it stays shut
until it is a quarter full.

**Going down:** crash and you tumble — how far depends on how fast you were
going. Your rider gets up and runs back to the bike on their own; hold the
throttle to make them hustle.

**The law:** speeding and brawling build *heat*. Max it out and a patrol bike
comes after you. Stay alongside one for two seconds and you're **BUSTED**.
Outrun them by 185 m, or knock them down three times, and they give up.

**How it ends:** in slow motion, whichever way it does. First over the line sits up and
spreads their arms. A tap, `Enter`, `Space` or `Esc` moves on.

## Running it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production bundle into dist/
npm run preview    # serve the built bundle on :4173
```

### Tests

```bash
npm test           # 1,225 unit tests (headless simulation, node)
npm run coverage   # coverage gate: 80% lines / 75% branches
npm run test:e2e   # 60 Playwright tests, desktop + mobile
npm run test:all   # unit -> build -> e2e
```

## How it's put together

The game is split in two, and the split is the important design decision:

```
src/
├── sim/        Headless simulation. No DOM, no Three.js, no rendering.
│   ├── noise.ts      Seeded noise behind the road, hills, ground and camera
│   ├── centreline.ts Bends turned into points on the ground, and whose ground is whose
│   ├── features.ts   Corners, roundabouts, streets, bridges: where they go, and keeping the road off itself
│   ├── roundabout.ts The shape of the way through a roundabout
│   ├── track.ts      Procedural centreline baked into flat arrays
│   ├── pace.ts       How fast each metre can be ridden, and by what line
│   ├── handling.ts   What a motorcycle will do: pull, brake, lean, and run out of grip
│   ├── engine.ts     Six gears, and the revs in each
│   ├── weather.ts    Which weather a race has, and how slippery it is
│   ├── physics.ts    One step of one bike: all of that, the hill, and what it runs into
│   ├── combat.ts     Wind-up → strike → recovery melee
│   ├── nitrous.ts    The tank: burning it, refilling it, near misses
│   ├── traffic.ts    Recycled car pool + collision resolution
│   ├── ai.ts         Rival and police brains
│   └── world.ts      Orchestrator; step(dt, input) → SimEvent[]
├── between.ts  Draws the race part of the way between two steps, on any screen
├── forecast.ts Picks the next road so that it does not look like the last
├── intro.ts    The film behind the menu: what it is of, and staging it
├── render/     Three.js layer. Reads sim state, never writes it.
│   └── physics/      What a crash looks like, in Jolt: bodies, bikes, cars, clutter
├── audio/      Web Audio synthesis (no sound files)
├── input/      Keyboard, gamepad and touch merged into one input
│   └── assist.ts     What is made of it in a corner: held to the bend, and slowed for it
└── ui/         HUD and screen overlays (plain DOM)
    └── minimap.ts    The road ahead from above: what is on the map, then the drawing of it
```

Because `sim/` is pure TypeScript with no browser dependencies, the entire game
can be played at thousands of frames per second in Node. That's what makes the
[balance suite](tests/unit/balance.test.ts) possible: it plays 36 complete races
with the AI at the controls and asserts the difficulty curve still holds.

**Track space.** Everything is positioned by `s` (distance along the centreline)
and `lateral` (signed offset from it), converted to world coordinates only at
render time. Collisions, AI lane planning and overtaking logic are all trivial
1-D problems in this space instead of awkward 3-D ones.

**Corners.** A quarter turn sends the road off in a new direction, so nothing
about the noise stops it coming back round into itself. `siteFeatures` lays each
layout out on the ground, looks for the first place the road comes too near an
earlier part, turns the last corner before it the other way (or takes it out), and
tries again. Beside the road, `track.ownGround(s, side)` says how far out is still
this bit of road's land rather than the next bit's, and the terrain, trees and
buildings all stop there.

**Roundabouts.** Everybody keeps right, so a roundabout is one-way. The race goes
round part of a real ring; on the way in it loses the left half of the road and
gets it back on the way out (`lanesThrough` in `roundabout.ts`), and `edgeAt` and
`limitAt` take a side because the two are no longer the same. Oncoming traffic
goes round the far side: it still has an `s` and a lane, and `track.oncoming` says
where on the ground that is.

**Bridges.** The valley is cut after everything else about the land has been
decided (`valley.ts`), runs off either side and bends out of sight, and is only
there if the finished road leaves room for it; otherwise that stretch is simply
straight. The verge narrows to a parapet, and nobody goes over it.

**What it costs.** Everything the road features build is static: merged by material,
one group for each feature or each 260 m of expressway, hidden past the fog, and put
on the graphics card by `prepare()` before the race starts. Lamps are places for the
few real lights there are to be moved between, never lights of their own.

**The hour and the weather.** Both come out of the seed, so a whole room rides through
the same ones: golden hour, noon, dusk or night (`palette.ts`), and under any of five
skies (`weather.ts`). At night nearly all the light is lamps. A headlight does most of
the work out of town, and what lies beyond it - paint, signs, studs on the barrier -
throws its light back (`throwBack` in `headlamps.ts`). To look at one on purpose, add
`?offline=1&hour=night&weather=rain` to the address.

**The film behind the menu.** Scenes of six to ten seconds, five or so to a road: a race,
a patrol close behind, a way through the traffic, a fight, nitrous, a jump, and now and
then a crash (`intro.ts`). Each has a place, weather and an hour of its own, and every
third is by night. A road already built can be put at any hour (`setSky` in `view.ts`)
in a frame or two; another road takes a second, so that happens under a fade, and only
once the menu has been left alone. Anybody who asks for less motion gets a painting.

**The last of a race.** `endings.ts` has the finish and the arrest and `aftermath.ts` the
beating. Each says where the camera is, how fast time goes and when to put the word up,
and there is a clock on all of them: whatever goes wrong, the board comes.

**Help in the corners.** It is done to the player's input before the race sees it, so the
simulation, the rivals and everybody else in the room know nothing about it.

**Pictures.** A megabyte of leaves is thirty-eight on the graphics card, so the
card is asked to pack every picture down to a quarter while the loading screen is
up (`packing.ts`), and each one is checked against the original afterwards: one
that comes out badly, or a card that cannot do it, is simply held in full. Load
pictures with `loadPicture`, saying what they are of. Read a normal map by hand
only through `directionAt`, as a packed one has two numbers in it and not three.

**Nothing waits for ever.** The race does not start until every file has come or
been given up on, so everything the renderer fetches goes through `download.ts`,
which stops waiting once the line has been silent for a few seconds, and everything
that can be missing has something to stand in for it.

**Handling.** A bike has so much grip and everything comes out of it. Off the line
that is the limit (0-100 km/h in two and a half seconds), then the engine's power is,
then the air. The brakes take their share of it, so there is less to turn with while
they are on, and the wet takes a fifth to a quarter. Nobody steers sideways: the bars
ask for some speed across the road, the bike leans as far as that takes and no quicker
than it rolls, and the lean is what turns it. A bend is held for you up to what the
tyres will take, and past that you run wide. The long bends of the open road are
cambered, so they can be ridden flat out; a street corner is flat.

**One pace.** `track.pace` is worked out once from the same sums the handling
uses. Rivals and patrols ride to it, traffic drives to a share of it, and the
racing line is coloured by it.

**Crashes.** Who goes down, when they are back up and where is the simulation's
business, because every browser in a race has to agree about it. What happens in
between is `render/physics`: a rider comes off as eleven jointed pieces, tumbles
over the very triangles the road and land are drawn with, gets up from wherever
that was and runs to wherever the bike really is. While they tumble they are leaned
on, no harder than friction could, toward where the race will want them; what is
left over is made up on foot, and then on the road. Nothing is ever moved to where
it ought to have been. Without WebAssembly the older, simpler tumble does the job.

**Determinism.** The simulation is seeded (mulberry32) and runs on a fixed
timestep, so a given seed always produces exactly the same race — which is what
lets the tests assert on outcomes rather than on approximations.

**Events, not coupling.** `world.step()` returns a typed `SimEvent[]` union. The
renderer turns those into sparks and camera shake, the audio layer turns them
into sounds, the HUD turns them into text. None of them can affect the sim, and
adding an event type forces every consumer to acknowledge it.

## Performance

- Road, shoulders and terrain are three ribbon meshes generated once per track.
- Pictures are held packed on the card, at a quarter of the size.
- Trees, rocks, guardrails and lamps are `InstancedMesh` — the whole roadside is
  a handful of draw calls regardless of track length.
- Traffic uses a fixed pool of bodies recycled through a window around the
  player, so draw calls stay constant however long the race runs.
- Quality auto-downgrades (bloom and shadows off, lower pixel ratio) if the
  frame time stays above ~25 ms.

## Deploying

The build is fully static. On Vercel the framework preset is detected from
[`vercel.json`](vercel.json):

```bash
npx vercel --prod
```

## Assets

Assets are CC0, CC-BY or MIT, and every one is credited in
[CREDITS.md](CREDITS.md). The bikes, riders and traffic are built from downloaded
models by [`tools/models`](tools/models/README.md). Road markings and all audio
are generated at runtime rather than loaded.

### Screen art (optional)

Drop `splash.jpg`, `busted.jpg`, `winner.jpg` and `wasted.jpg` into
[`public/art/`](public/art/) and the matching screens use them as backdrops.
Without them the screens fall back to a gradient treatment that stands on its
own — see [`public/art/README.md`](public/art/README.md).
