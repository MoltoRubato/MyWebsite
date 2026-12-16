# Ryan's World

A walkable pixel-art world that doubles as my portfolio. Instead of scrolling a page, you wander a little four-room apartment, talk to its characters, and play with the things inside it. A website-style header gives you the "normal" way to read about my work.

## The world

Four rooms, connected through doorways with a soft fade between them. The lounge's front door opens onto an island.

- **Lounge** (center). The hub. Home to **Bob** and **Dino**, plus a **guestbook** real visitors can sign.
- **Gym** (north). **Amelia** and **Gojo**. Step up to the heavy bag for the **Combo Trainer**, or help Amelia **re-rack the weights** (a sneaky logic puzzle).
- **Game Room** (west). **Drod**. Sit at the board to play **chess** against real **Stockfish** (with a from-scratch engine as the offline fallback), step up to the **pool table** for **8-ball** or the **Trick-Shot Gauntlet**, pull up a chair for **heads-up poker**. And whatever you do, don't press the red button.
- **Music Studio** (east). **Alex** and **DJ**. A **jukebox**, a two-section **step sequencer** (keys and drums), and a **grand piano** you can actually play.
- **The Island** (through the lounge's front door). A small island on a lake. Outside, the house has the same shape as the rooms inside. You can fish off the dock or take the canoe out. The water is warm enough to swim to the islets. Twelve wisps hide around the island. The campfire is good for marshmallows, and the sundial changes the time of day.

Every place has two views, the island included. 2D is the flat pixel art. 3D stands the same art up as a little diorama, so the walls and furniture get real depth. The TV and the jukebox cast light on the floor while they play. The characters become small rounded figures, drawn as pixel art in their own sprites' colours. The switch in the header flips between the views, and everything plays the same either way.

NPCs wander and do their own thing, and tall objects (TVs, plants, mic stands) draw in front of or behind you correctly via baseline depth-sorting.

## Features

- **Interactive 2D world.** Walk room to room on a full-screen canvas.
- **3D view.** The browser builds each diorama from the same layered room PNGs the 2D view draws, so the two always match. Flip the switch and the room swings out to show its depth, then settles where the 2D view had it. Drag to tilt it and look around. At rest the view draws the room on the art's own pixel grid, so it matches the 2D picture pixel for pixel. People walk across it one room pixel at a time, as they do in 2D. The camera has no perspective, so upright props stay upright and every art pixel stays square. The cast shadows fall on the art's pixel grid. A script builds the 3D characters from the same generator layers as their sprites. The view draws them at the art's own pixel size, outlined in each sprite's ink. They have their own walk cycles, swimming stroke included. Furniture has real sides and legs, built from the same art.
- **The Island.** A pixel-art island drawn at the rooms' own pixel size, with its own day and night. The grass leans when a gust passes, and fireflies come out after dark. Hold `Shift` to sprint. Walk into the lake and you start to swim. In 2D the island turns into a top-down pixel picture with your sprite in it. The lake has ten kinds of fish, and what bites depends on the time of day. The telescope, mailbox, campfire and standing stone open the portfolio windows.
- **A canoe.** Board it at the dock and paddle anywhere on the lake. Eight bottles float out there, each with a note inside. Two islets are worth a landing. The flagged buoy starts a timed lap around the other buoys, with medals for a fast one.
- **Marshmallows and skipping stones.** Sit on the log by the fire and hold a marshmallow in the flame until it turns golden. Down on the beach you can skip stones, and each bounce needs a tap at the right moment.
- **Dialogue with memory.** Animated talking portraits, typewriter text, per-character personality, all about the portfolio. The NPCs remember your session (lose to Drod and he *will* bring it up).
- **Chess vs. Drod.** Play as White, Black, or random, pick your promotion piece, four difficulty tiers. Powered by real **Stockfish** (WebAssembly), with a complete from-scratch engine (legal moves, castling, en passant, checkmate, quiescence search) as the offline fallback. Drod trash-talks throughout.
- **8-Ball vs. Drod.** A physics pool game (ball and cushion collisions, six pockets, full 8-ball rules with groups, fouls, and ball-in-hand), slingshot aiming with a live trajectory guide, and a ghost-ball AI opponent. The table renders in 3D with three.js, and the original canvas table stays as the fallback.
- **Trick-Shot Gauntlet.** 8 set-piece pool challenges testing the fundamentals (straight pots, cuts, side-pocket shots, a bank off the cushion), each with 3 attempts and a ★★★ rating, on the same physics.
- **Heads-up poker vs. Drod.** Real Texas Hold'em. Escalating blinds, min-raise and BB-option rules, all-in run-outs, a Monte-Carlo opponent with a signature bluff, and chip stacks that survive page reloads.
- **Playable grand piano.** Pixel-art keys (RagnaPixel's *Pixel Piano*), real sampled piano (FreePats, CC0) with a synth fallback, DAW-style keybinds on desktop, multi-touch chords and glissando on phones.
- **Step sequencer.** A melody grid (pentatonic keys) over a 5-instrument drum machine with real CC0 one-shots (VCSL), hi-hat choking, a jitter-free lookahead scheduler, auto-saved patterns, and a "Download my beat" button that hands you an audio file.
- **Jukebox.** 18 lo-fi tracks that keep playing site-wide while you explore.
- **Gym Combo Trainer.** Call-and-respond directional punch combos on a pixel-art heavy bag that swings and squashes when you land one.
- **Rack 'em Right.** Amelia's weight-plate logic puzzle. Move the whole stack across three uprights without resting a big plate on a small one (move counter, par, stars).
- **Guestbook with moderation.** A real one. Entries live in Cloudflare KV (rate-limited, honeypotted). New signatures wait for my approval before they hit the page, and I get a push or an email the moment someone signs.
- **Trophy Shelf.** A header panel tracking your whole visit (chess record, trick-shot stars, poker peak, pets befriended) with 28 achievements, several of them hidden. Its Journal tab keeps what you find on the island, so you can reread every bottle note and check your catch.
- **A red button.** It says DO NOT PRESS.
- **Website header.** About / Experience / Projects / Contact / Trophies windows, the map, the 2D/3D switch, and a sound toggle.
- **Map.** Press `M` for a map of the island with the house's floor plan drawn where the house stands. You stand in it as your own sprite. Inside, it opens close in on the house. Zoom out to see the whole lake. Click a room to go there. Fog hides the island until you first step outside.
- **Pixel interface.** One pixel UI kit draws every window and button, in the games and on the island. I cut it from LimeZu's Modern User Interface pack.
- **Animated loading screen.** Title card over a live, animated room scene. Once the first room shows, the 3D view, the island and the sounds load in the background.
- **Dev level editor.** Load with `?dev=1` to show the hitbox overlay. The editor supports free-form collision boxes, depth baselines, door zones, and spawn points (saved to your browser, exportable as JSON).

## Controls

| Action | Keys |
| --- | --- |
| Move | `W` `A` `S` `D` or arrow keys |
| Interact | `Enter` (near an NPC or activity) |
| Switch 2D / 3D | the `2D` `3D` switch in the header |
| Look around in 3D | drag with the mouse, scroll to zoom |
| Island | hold `Shift` to sprint or swim harder · `Enter` boards the canoe · hold `Enter` to reel in a fish · in 3D, movement follows the camera and `Q` / `R` turn it |
| Map | `M` · scroll, pinch or `+` / `-` to zoom · drag to look around |
| Close dialog / overlay | `Esc` |
| Poker | `F` fold · `C` check/call · `R` raise · `A` all-in · `←`/`→` size the raise |
| Pool / trick shots | drag to aim, or `←`/`→` aim, `↑`/`↓` power, `Space` shoots |
| Piano | `A S D F G H J K L ; '` white keys · `W E T Y U O P` black keys · `Z`/`X` octave |
| Dev hitbox overlay | load with `?dev=1` |

On phones and tablets, drag to move and tap the round button to interact. On the island, push the stick past its rim to sprint.

## Technologies

- **Frontend.** HTML5, CSS3, **TypeScript** (ES modules), no UI framework. Bundled with **Vite**, unit-tested with **Vitest**.
- **Graphics.** HTML5 Canvas 2D for the flat view. The 3D view, the island and the pool table use [three.js](https://threejs.org/) with [postprocessing](https://github.com/pmndrs/postprocessing) for bloom. Both load on demand, the first time you switch to 3D or open the pool table.
- **Noise.** [simplex-noise](https://github.com/jwagner/simplex-noise.js) for the island's terrain, the wind and camera shake.
- **Audio.** Web Audio API (jukebox, beat pad). Sound effects are short samples, and each play shifts the pitch and volume slightly. They are recordings of real things. Footsteps and water sounds play quiet and soft, like background ambience. The chess pieces are wooden dice on a table, and the weight plates are cast iron pans.
- **Chess engine.** Official [Stockfish](https://stockfishchess.org/) compiled to WebAssembly (single-threaded, driven over UCI in a Web Worker), with a hand-written alpha-beta + quiescence engine as the offline fallback.
- **Art.** LimeZu-style pixel tilesets. Rooms authored in [Tiled](https://www.mapeditor.org/) and pre-rendered to layered PNGs (base / props / top).
- **Fonts.** Pixelify Sans and Silkscreen, served from the site itself.
- **Hosting.** Cloudflare Pages. `public/_headers` caches the hashed bundles for a year. Each address for art and sound carries a hash of the file, so a returning visitor always gets the current version.

## Project structure

```
MyWebsite/
├── index.html              # entry HTML, loads a single module: /src/main.ts
├── package.json            # scripts: dev / build / preview / typecheck / test
├── tsconfig.json           # strict TypeScript config
├── vite.config.ts          # Vite + Vitest config
├── css/
│   ├── style.css           # world, header, loader
│   ├── fonts.css           # the self-hosted pixel fonts
│   ├── ui.css              # the pixel UI kit (frames, buttons, meters, icons), dialogue, content windows
│   ├── map.css             # the map
│   ├── activity.css        # shared overlay styles + music / piano / guestbook
│   ├── chess.css, pool.css, poker.css, workout.css, rack.css   # one per game
│   └── yard.css            # island HUD: meters, result cards
├── functions/
│   ├── api/guestbook.ts    # Pages Function: guestbook GET/POST over KV + owner notify
│   └── admin/guestbook.ts  # Pages Function: approve/reject queue (key-protected)
├── scripts/                # dev-only: fetch, trim and soften the CC0 sounds, bake the 3D characters, cut the UI kit, build the island's pixel art, patch the room art, draw the map, list the files to preload
├── src/
│   ├── main.ts             # entry: loader screen, wires header/editor → GAME, starts the world
│   ├── game.ts             # main loop: render, input, transitions, intro cinematic, TV, red button
│   ├── content.ts          # portfolio data + per-character dialogue + session-memory reactions
│   ├── progress.ts         # visit tracking, island finds, achievements + toasts (+ tests)
│   ├── preload.ts          # loads the 3D view, the island and the sounds in the background
│   ├── world.ts            # room registry + collision query
│   ├── hitboxes.ts         # free-form collision + depth + door + spawn data
│   ├── asset.ts            # tags each asset address with a hash of the file
│   ├── assets.ts           # image loader + sprite/sheet metadata
│   ├── sprites.ts          # spritesheet drawing (chars, pets, speaker, portraits)
│   ├── entities.ts         # player + NPC behaviour, objects, pets
│   ├── dialogue.ts         # animated portrait dialogue
│   ├── header.ts           # header nav + content windows
│   ├── journal.ts          # the Trophy Shelf and its Journal tab
│   ├── map.ts              # the map (M) with zoom, fast travel and island finds
│   ├── mapgeo.ts           # the map's coordinates and zoom levels (+ tests)
│   ├── collision.test.ts   # walks every room in 8 directions so nothing can trap the player
│   ├── editor.ts           # dev-only level editor (?dev=1)
│   ├── stockfish-engine.ts # Stockfish (WASM) Web Worker bridge
│   ├── sfx.ts              # sample player for sound effects (pitch/volume variation, mute)
│   ├── sfx-mix.ts          # how loud and how bright each sound plays (+ tests)
│   ├── view3d/             # 3D renderer (three.js), loaded on demand
│   │   ├── index.ts        # renderer, lights, camera, post-processing, 2D <-> 3D blend
│   │   ├── room3d.ts       # builds a room diorama from its base / props / top PNGs
│   │   ├── roomgrid.ts     # draws a room at rest on its art's own pixel grid
│   │   ├── models.ts, shapes.ts   # solid furniture, turned shapes and thick cut-outs from the room art
│   │   ├── roomdefs.ts     # per-room walls, lights and mood
│   │   ├── pixels.ts       # bitmap helpers: cut-outs, inpainting, atlas packing
│   │   ├── materials.ts    # pixel-art textures and materials
│   │   ├── actors.ts       # player, NPCs and pets as 3D figures (TV and speaker stay sprites)
│   │   ├── charmodel.ts    # character meshes and colour tones from the baked data (+ tests)
│   │   ├── charpixel.ts    # draws the 3D people as pixel art, outlined in their sprites' ink
│   │   ├── charanim.ts     # walk, run, sit and swim poses (+ tests)
│   │   ├── charrig.ts      # the joints that carry those poses
│   │   └── yard/           # the island scene (terrain, water, sky, trees, canoe, effects) + flat.ts, its 2D view
│   ├── yard/               # island rules (view3d/yard/ draws them)
│   │   ├── layout.ts       # terrain height, paths, landmarks, props, collisions (+ tests)
│   │   ├── fishing.ts      # fishing mini-game state machine + fish list (+ tests)
│   │   ├── walk.ts         # walking and sprinting
│   │   ├── move.ts, collide.ts   # wading, swimming, sliding round rocks and trees (+ tests)
│   │   ├── boat.ts         # the canoe: strokes, drift, landing (+ tests)
│   │   ├── course.ts       # the timed buoy lap
│   │   ├── roast.ts, skip.ts   # marshmallows and skipping stones (+ tests)
│   │   ├── notes.ts        # the notes in the bottles
│   │   └── index.ts        # clock, wisps, interactions, HUD
│   ├── core/               # shared types, constants (TS grid, dir maps), helpers (pick/clamp), move.ts (room collisions)
│   ├── chess/
│   │   ├── engine.ts       # from-scratch rules + alpha-beta + quiescence + FEN/UCI bridge
│   │   └── engine.test.ts  # Vitest perft + rules tests
│   ├── poker/
│   │   ├── eval.ts         # 5/7-card hand evaluator + Chen-style preflop strength
│   │   └── eval.test.ts    # Vitest category/kicker/wheel tests
│   └── activities/
│       ├── base.ts         # shared overlay lifecycle + RAF dt-loop
│       ├── chess.ts        # chess UI (vs. Drod), Stockfish + fallback
│       ├── pool.ts         # 8-ball + trick-shot gauntlet: physics, rules, ghost-ball AI
│       ├── pool3d/         # three.js pool table (renderer, table, textures, environment)
│       ├── poker.ts        # heads-up hold'em: state machine, Monte-Carlo AI, canvas table
│       ├── music.ts        # jukebox + step sequencer (keys + drum kit, lookahead scheduler, recorder)
│       ├── rack.ts         # Rack 'em Right: Amelia's weight-plate logic puzzle
│       ├── beat-util.ts    # beat-pad pattern (de)serialization (+ tests)
│       ├── piano.ts        # playable grand piano: sprite keyboard, sampler + synth voices
│       ├── guestbook.ts    # guestbook overlay (optimistic sign, dev mock)
│       └── workout.ts      # gym combo trainer
└── public/
    ├── _headers            # Cloudflare Pages caching rules
    ├── fonts/              # Pixelify Sans and Silkscreen (woff2) with their licences
    └── assets/             # static art/audio served at /assets/** (rooms, chars, chars3d/ character models, portraits,
                            #   chess, engine/ Stockfish WASM, props/ TV, piano/ key sprites,
                            #   projects/ logos, audio/ incl. piano + drum samples, og,
                            #   sfx/ sound effects, yard/ island models + fish + particles, maps/ the map,
                            #   poker/ gym/ music/ game art, ui/kit/ interface sprites)
```

## Getting started

Visit **[ryanhuang.work](https://ryanhuang.work)**.

Or run locally with [Node.js](https://nodejs.org/):

```bash
npm install
npm run dev        # Vite dev server with hot-reload
# build / preview / quality gates:
npm run build      # type-check (tsc) + production bundle to dist/
npm run preview    # serve the production build
npm run typecheck  # tsc --noEmit
npm test           # Vitest (chess engine, poker hands, 3D characters, room collisions, the island, the map, saved progress)
```

## Guestbook backend (one-time setup)

The guestbook is a pair of Cloudflare Pages Functions backed by KV. `functions/api/guestbook.ts` takes signatures and reads the book. New entries land in a moderation queue instead of going live, and `functions/admin/guestbook.ts` serves a small approval page.

1. Cloudflare dashboard → **Storage & Databases → KV** → *Create namespace* (e.g. `ryans-place-guestbook`).
2. **Workers & Pages →** your Pages project → **Settings → Bindings → Add → KV namespace**. Variable name **`GUESTBOOK`**, select the namespace (set it for both Production and Preview).
3. Same settings page, add environment variables.
   - **`GUESTBOOK_ADMIN_KEY`** (required for moderation). Unlocks the approval queue at `/admin/guestbook?key=<your key>`. Without it that route is a 404.
   - **`NTFY_TOPIC`** (optional). An [ntfy.sh](https://ntfy.sh) topic name. Every new signature sends a push notification that links straight to the approval page.
   - **`RESEND_API_KEY`** and **`GUESTBOOK_NOTIFY_EMAIL`** (optional). The same notification as an email, sent through [Resend](https://resend.com).
4. Redeploy. Until then the API answers 503 and the site shows a friendly "book's at the binders" state (and a local mock in `npm run dev`).

Visitors see their entry right away, marked "awaiting approval". It joins the public book once approved. Entries that were already in the book stay there.

Local end-to-end test: `npm run build && npx wrangler pages dev dist --kv GUESTBOOK --binding GUESTBOOK_ADMIN_KEY=test`.

## Credits

- Chess opponent: [**Stockfish**](https://stockfishchess.org/), the open-source chess engine, compiled to WebAssembly by [Niklas Fiekas](https://github.com/niklasf/stockfish.js). Distributed under the **GNU GPL v3**. The build and its license live in [`assets/engine/`](assets/engine/) (`Copying.txt`).
- Piano keys artwork: [**Pixel Piano**](https://ragnapixel.itch.io/) by **Raphael Hatencia** (RagnaPixel Studio), used with the pack's license. Crediting is appreciated, so, thank you!
- Piano samples: [**Upright Piano KW**](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html) by the **FreePats project**, CC0 1.0 public domain.
- Drum one-shots: [**Versilian Community Sample Library**](https://github.com/sgossner/VCSL) by Versilian Studios / Sam Gossner, CC0 1.0 public domain.
- The room art and furniture come from [**Modern Interiors**](https://limezu.itch.io/moderninteriors) and [**Modern User Interface**](https://limezu.itch.io/modernuserinterface) by **LimeZu**. Both are paid packs, and LimeZu does not allow redistribution. The repo holds only what the site draws, which is the pre-rendered rooms plus small crops for the chess, gym and music games. The island's cream brick, wall boards, floor planks and leaf greens are small crops too. The interface kit in `public/assets/ui/kit` is cut from the UI pack the same way. I drew a few of its glyphs and button colours to match, and the chess board on the game-room table.
- The characters come from LimeZu's **Character Generator**. `scripts/bake_chars3d.py` builds the 3D figures from the generator's layers.
- `scripts/build_pets.py` holds the dog, the cat and the petting hand as pixel art, one letter per pixel, in the room art's outline colours. It writes their 2D sheets, idle frames included, and bakes their 3D figures from four views each. The dog's tail is a part of its own, so she wags in 3D too.
- The island models, the canoe, fish, particles, playing cards and poker chips come from [**Kenney**](https://kenney.nl/) packs, all CC0 1.0. The packs are Nature Kit, Pirate Kit, Watercraft Kit, Fish Pack, Particle Pack, Playing Cards Pack and Boardgame Pack. The island's grass tufts, flowers, pebbles and stone blocks start from Tiny Town, recoloured to the room art's palette. I took it from [Kenney's uploads on OpenGameArt](https://opengameart.org/users/kenney). Kenney's RPG Audio and Casino Audio supply the doors, cards and chips. The Moon Eel is a recolour of a Fish Pack sprite.
- The other sound effects are recordings from [**OpenGameArt**](https://opengameart.org/), all CC0 1.0. Each file in `public/assets/sfx` is a short cut from one of these packs.
  - [Punch](https://opengameart.org/content/punch), [Swish](https://opengameart.org/content/swish-bamboo-stick-weapon-swhoshes) and [Flare ignition](https://opengameart.org/content/flare-ignition) by Iwan "qubodup" Gabovitch
  - [100 CC0 SFX](https://opengameart.org/content/100-cc0-sfx), [100 CC0 SFX #2](https://opengameart.org/content/100-cc0-sfx-2) and [100 CC0 metal and wood SFX](https://opengameart.org/content/100-cc0-metal-and-wood-sfx) by rubberduck
  - [80 CC0 RPG SFX](https://opengameart.org/content/80-cc0-rpg-sfx), [75 CC0 breaking / falling / hit sfx](https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx) and [40 CC0 water / splash / slime SFX](https://opengameart.org/content/40-cc0-water-splash-slime-sfx), also by rubberduck
  - [Wooden dice on a wooden table](https://opengameart.org/content/wooden-dice-on-wodden-table-roll) by Wuzzy
  - [Boardgame piece wobbles](https://opengameart.org/content/boardgame-piece-wobbles) and [Vinyl](https://opengameart.org/content/vinyl) by Aidan_Walker
  - [33 metal clang sounds from cast iron pans](https://opengameart.org/content/33-metal-clang-sounds-cast-iron-pans) by bart
  - [27 Metal Audio Samples](https://opengameart.org/content/27-metal-audio-samples-sfx) by blacklodgegames
  - [10 Book Page Flips](https://opengameart.org/content/10-book-page-flips) and [4 Metal Dings/Rings](https://opengameart.org/content/4-metal-dingsrings) by StarNinjas
  - [Pencil Sounds](https://opengameart.org/content/pencil-sounds) by AntumDeluge, from a recording by NachtmahrTV
  - [Sound effects pack](https://opengameart.org/content/sound-effects-pack) by OwlishMedia, for the footsteps indoors and on the grass
  - [Skippy Fish water sound collection](https://opengameart.org/content/skippy-fish-water-sound-collection) by jcpmcdonald
  - [Fantasy Accessory SFX Library](https://opengameart.org/content/fantasy-accessory-sfx-library) and [Fantasy Weapons and Apparel SFX Library](https://opengameart.org/content/fantasy-weapons-and-apparel-sfx-library) by Vehicle (Jan Schupke)
  - [Beach ocean waves](https://opengameart.org/content/beach-ocean-waves) by jasinski and [Water waves](https://opengameart.org/content/water-waves) by transitking, both cut by qubodup
  - [Fireplace sound loop](https://opengameart.org/content/fireplace-sound-loop) by PagDev, [Catching fire](https://opengameart.org/content/catching-fire) by themightyglider and [Fire crackling](https://opengameart.org/content/fire-crackling) by AntumDeluge
  - [Swishes sound pack](https://opengameart.org/content/swishes-sound-pack) by artisticdude
- The fonts are [**Pixelify Sans**](https://github.com/google/fonts/tree/main/ofl/pixelifysans) by the Pixelify Sans Project Authors and [**Silkscreen**](https://github.com/google/fonts/tree/main/ofl/silkscreen) by the Silkscreen Project Authors, both under the SIL Open Font License 1.1. Their licence files are in `public/fonts`.
- The 3D view runs on [**three.js**](https://threejs.org/) (MIT) and [**postprocessing**](https://github.com/pmndrs/postprocessing) (Zlib). [**simplex-noise**](https://github.com/jwagner/simplex-noise.js) (MIT) supplies the noise.

## Contact

Collaborations, opportunities, or just to say hi.

- **Email**: ryanhuang1234567890@gmail.com
- **LinkedIn**: [kerui-huang](https://www.linkedin.com/in/kerui-huang/)
