# Mask (mask.jas.black)

One of the JAS.BLACK tools. Covers faces in a video file or a live camera with a tracked 3D mask, in the browser.
Called Mask everywhere (renamed from Mask Layer in 0.5.3); the in-app title shows it as MASK. Version in `<body data-version>` (shown only while the
title is hovered).

Repository `JasBlack/mask`. It began as a folder in `JasBlack/ciurlionis-game` and was moved here with its history;
it never shared anything with the game.

## Stack

- Vite 8, plain JavaScript modules, no framework. three.js for the masks.
- MediaPipe Tasks Vision (`@mediapipe/tasks-vision`): face landmarker (478 points, 52 blendshapes, head pose),
  pose landmarker (full), a second face landmarker in image mode for the zoom pass, and the image segmenter with
  the multiclass selfie model (hair, body skin, face skin, clothes, other, background) for the cover.
- For `hands in front` (0.7.0), loaded only when the key is first turned on: MediaPipe's hand landmarker (21
  points a hand, 7.8 MB) and a second image segmenter with the same multiclass model, in image mode, for the
  close-ups round the hands.
- The `close` engine (0.10.0), the one a page with WebGPU starts with (`tracker` pref, `?engine=close`): MediaPipe
  finds the faces, Google's GLR small (`glr-head-small.tflite`, 33 MB, 729 points that are vertices of the GNM head)
  follows them through LiteRT.js (`@litertjs/core`, exact version) in a Web Worker, and the GNM head is fitted to the
  points. Its runtime is copied to `public/litert/` by `fetch-assets.mjs`; the model is Google's file with four steps
  rewritten (see Gotchas). Loaded while MediaPipe already tracks.
- Another tracking engine, chosen under Tracking (`tracker` pref, before 0.10.0 `engine`, `?engine=rtmw3d`): ONNX Runtime Web
  (`onnxruntime-web/webgpu`, WebGPU, else wasm) running RTMDet-nano (person boxes) and RTMW3D-L fp32 (133
  whole-body points with depth per person). Loaded only when chosen; models kept in Cache Storage
  (`mask-layer-models-v1`, a name kept from before the rename). MediaPipe still loads first and its segmenter serves all engines.
- For the Second Skin mask (0.8.0), loaded only when it is first chosen: `public/models/gnm-head.bin` (4 MB), made
  by `scripts/make-head.mjs` from Google's GNM head model (Apache 2.0; `gnm_openxr_head.npz`, 34 MB, downloaded
  into `node_modules/.cache/mask/` and checked by its sha256). No model runs for it: it is fitted to MediaPipe's
  face points by least squares.
- For the Second Skin's `hair and beard` looks while a picture plays (0.9.1): the same segmenter once more in a
  Web Worker (`src/tracking/labels.worker.js`, a second copy of the runtime and of the 16 MB model in memory), made
  the first time a look is chosen with no cover under it. Vite bundles the worker into `dist/assets/`.
- Mediabunny for reading and writing video through WebCodecs (export and record). Not MediaRecorder.
- Nothing loads from another host at run time. The MediaPipe wasm runtime and the models are copied or
  downloaded into `public/` by `scripts/fetch-assets.mjs` on `npm install`; fonts are in `src/fonts/`. ONNX
  Runtime's wasm is bundled by Vite into `dist/assets/`.

## Commands

```bash
npm install        # also runs scripts/fetch-assets.mjs (wasm runtime + models into public/)
npm run dev        # http://localhost:5420
npm run build      # dist/
npm run preview    # serves dist/ on http://localhost:5421 (the tests use this)
node scripts/make-icons.mjs    # the six icon files from public/favicon.svg (needs Playwright)
```

## Folder map

```
index.html                    the page: head (titles, link preview, icons), top bar, left column, stage, right column
src/main.js                   wiring: sources, controls, status line and lights, fit by points
src/family.css                kit/family.css from the JAS.BLACK blueprint, unchanged. Tokens and shared components
src/family.js                 kit/family.js as a module (one difference, noted at the top of the file)
src/mask.css                  what this tool adds: fonts, mask tiles, toggle keys, pins, panels on the stage
src/tracking/landmarkers.js   loads the MediaPipe landmarkers and the segmenter from this app's own files; the
                              hand tracker and the labelling thread (`createLabeller`, `Labeller`) on demand
src/tracking/labels.worker.js the segmenter on a thread of its own: labels the page does not wait for
src/tracking/headTracker.js   heads in three states (face / body / hold), the zoom pass, smoothing, when to let go;
                              the whole body under each head (33 joints, camera space, cm); the segment labels;
                              the hands (`_hands`) and the close-up labelled round each (`_closeUp`)
src/tracking/closeTracker.js  the close engine as a HeadTracker: each head read in the square it was in a frame ago
src/tracking/landmarkModel.js its landmark model from the page's side: a square goes out, 729 points come back
src/tracking/landmarks.worker.js  LiteRT.js and the model on a thread; tries the graphics card on a known picture
src/tracking/selftest/        that picture (the tool's own head, nobody's face) and the right answers (generated)
src/tracking/closePoints.js   which of the 729 points are used, and which vertices they are (generated)
src/tracking/canonical.js     the head space masks are built in (cm; +X wearer's left, +Y up, +Z out of the face)
src/tracking/wholeBody.js     the rtmw3d engine's models: download and cache, detect(), estimate() (133 points)
src/tracking/wholeBodyTracker.js  the rtmw3d engine as a HeadTracker: boxes, matching, head fit, body; async
src/tracking/headFit.js       head pose from the 68 face points (PnP on MediaPipe's canonical face), expressions
src/tracking/face68.js        the 68 points on MediaPipe's canonical face (made once from its mesh), normals, ears
src/body/skeleton.js          the pose joints by name; legs the tracker cannot see eased toward a standing leg
src/body/puppet.js            the whole-body figure made in code, strung between the wearer's joints
src/body/rig.js               drives any humanoid skeleton in a .glb from the tracked body (rest pose measured)
src/render/stage.js           frame copy -> cover -> 3D -> finished picture; on a stage, the simulated place instead;
                              as a layer, the character alone on a flat colour
src/render/cover.js           what hides the real person: segment labels + solid head in 3D + face and limbs;
                              `skin()`: the rest of the head (hair, beard, scalp, ears) in the Second Skin's colour
src/render/rim.js             the outline of a face as far out as its skin goes: for the fill under the Second Skin
                              (`Stage._rim`) and for the paint of its hair and beard, so that both reach as far
src/render/hands.js           hands in front: where the real picture is drawn again over the mask (hand points +
                              the labels of a close-up must agree), and the same as a hole in a layer
src/render/scenery.js         the stages: sky, floor, dot grid, shadows, a 360 picture
src/render/bloom.js           the glow: what shines drawn again, blurred at five sizes, added over the picture
src/render/fx.js              GLOW_PASS, the uniform the masks' shaders read during the glow render
src/masks/                    living.js, satyr.js, helm.js, bag.js (made in code), glb.js (imported models), geom.js
src/masks/tentacles.js        living tentacles for any mask: 12-point physics per tentacle, tubes and suckers built
                              by a shader from a float texture, travelling light
src/masks/lips.js             thin lips rebuilt every frame from the mouth expressions (the shape of the words)
src/masks/scribble.js         the Scribble: a flat mask, the face scribbled out in marker strokes, any colour; the
                              wearer's eyes and mouth found in the picture (`faceFeatures`), cut out or drawn
src/masks/skin.js             the Second Skin: the GNM head in the wearer's own shape, laid on the face every frame;
                              its beard of tentacles, hung on the jaw's own vertices
src/masks/skinFit.js          what lays it there: pose correction, face shape and expression by least squares on
                              the frame's face points (no three.js; runs in Node too)
src/masks/closeFit.js         ... and to the close engine's points: pose for every mask, shape, expression, what is left
src/masks/gnmHead.js          reads gnm-head.bin; which tracker score drives which of the head's 68 expressions
scripts/make-head.mjs         gnm-head.bin from Google's .npz (run by fetch-assets.mjs)
scripts/gnm/glr-webgpu.json   the difference between Google's landmark model and the one shipped (fetch-assets.mjs)
scripts/gnm/                  points.json (where MediaPipe's points sit on the GNM head; the alignment; which
                              vertices are face), how it was made and measured (README.md), the scripts that made it
src/export/exporter.js        frame-by-frame export, live recorder, both constant frame rate
src/storage.js                localStorage under mask-v1.*, imported .glb files in IndexedDB
src/files.js                  the big files (wasm runtime, models) downloaded once and kept in Cache Storage
public/                       icons, og.jpg, site.webmanifest, LICENSES/, .nojekyll (+ mediapipe/, models/: not in git;
                              models/ holds the 235 MB of the rtmw3d engine too)
design/                       the jas.black card (1920 x 1008), the picture on it, a loop, the card generator entry
tests/                        Playwright scripts, see below
.github/workflows/pages.yml   builds and publishes to GitHub Pages on every push to main
```

## Design

Built on the JAS.BLACK family blueprint: console layout (top bar; left column 268 px; stage; right column
282 px), tokens from `family.css`, Archivo 800 for the title only, IBM Plex Mono for the rest.

- No `easy | console` switch and no numbered steps: the owner asked for the full console only, with plain panel
  titles. Both columns always show. Do not put them back.

- Do not add colours. Everything in `mask.css` uses the family's tokens; the two literals it has (`#0b0b0c` text
  on green, the LED glow) are the same ones `family.css` uses for those parts.
- Colours drawn into the picture (tracking points green, head outline and pins violet, the fit preview's ground)
  are read from the tokens in `main.js` and handed to the stage with `setPalette`.
- Text that sits on the dot grid has `.on-grid`. Panels on the stage (opening card, guide, fit bar) are `.panel`s,
  so they follow the theme while the stage stays dark.
- Toggles are `.key.toggle` with `aria-pressed`: an LED in the key, lit while on.
- Right-click resets a slider to the `value=""` in the markup (the tool's default), not to what was saved.
  That is the one change from the kit's `family.js`: this tool restores saved settings into its sliders on load.
  The scrubber is exempt (its position is not a setting).
- Icon: `public/favicon.svg` is the master. Change it, run `scripts/make-icons.mjs`, and add `?v=2` to the icon
  links in `index.html`.
- Card: made with the blueprint's `cards/generator/make-card.js` from `design/card-entry.json` and
  `design/card-picture-960x1008.jpg` (the mask, rendered by the tool). `public/og.jpg` is the 1200 x 630 result.

## Deployment

GitHub Pages through `.github/workflows/pages.yml` (Settings, Pages, Source "GitHub Actions"), custom domain
`mask.jas.black` (`CNAME`), DNS `CNAME mask -> jasblack.github.io`, Enforce HTTPS on (camera and WebCodecs need a
secure context). On CI a model that cannot be downloaded fails the build.

Still to do on jas.black (repo `jas-black`): the entry in `site/content.js`, the card
as `site/tools/media/mask.webp`, the icon in `site/tools/icons/`, and the loop from `design/`.

## Tests

All need `npm run build`, `npm run preview`, and Playwright with Chromium available to Node.

- `tests/leak.mjs <video> <out> [fps] [stride] [pose] [mask] [people] [strict]`: the one that matters. Steps a
  video through the app frame by frame; a second, memoryless face detector says where the faces really are; every
  pixel inside each real face outline is compared between source and result. Saves a picture of every frame that
  was not face-locked, for a person to look through (the judging detector cannot see a profile either).
- `tests/export.mjs <video> <out file>`: exports and saves. Check the result with ffprobe (frames in = frames out).
- `tests/camera.mjs <camera.y4m> <out>`: live path with Chromium's fake camera, mirror, record.
- `tests/record.mjs <video> <out file> [seconds]`: plays a video file and records it with the record key. Check the
  file with ffprobe (an audio stream as long as the video) and ffmpeg's `volumedetect` (not silence). `SOUND=off`
  turns `keep sound` off first: no audio stream then.
- `tests/ui.mjs <video> <glb> <out>`: import a `.glb`, fit by points, right-click slider reset, phone width.
- `tests/smoke.mjs`, `tests/make-test-glb.mjs`: pictures of the page; a small model with three shape keys.
- `tests/people.mjs <video> <out> [fps] [every] [max] [head|body]`: on a clip with one person, counts the people
  followed per frame (must be 1) and the frames hidden (must be 0). Run it on a close-up (the comment at its top
  says how to make one): the duplicate-person bug only showed with a person close to the camera.
- `tests/hands.mjs <video> <out> [fps] [mask] [max]`: `hands in front`. Renders every frame without and with it
  and saves both side by side. With `TRUTH=<video>` (white where the hand really is, same size and length) it
  measures how much of the hand the mask took is back in front, and how much is shown that is not hand. The clip
  used so far is made up (a cut-out hand laid over the talking reel by a script, with its matte): there is no real
  footage of hands here. `HANDS=on` before `export.mjs` exports with the key on.
- For the Scribble: `FACE=cut|drawn|none` before `leak.mjs` or `export.mjs` sets its eyes and mouth (`COLOR=#rrggbb`
  its colour, export only), and `COVER=off` before `leak.mjs` runs with no cover under the mask, which is how the
  Scribble is used. `FACE=cut` shows the real eyes and mouth, so the leak test reports them.
- `SCENE=camera|stage|layer` and `SCREEN=green|blue|pink` before `export.mjs` set the scene and the layer's colour.
  As a layer it saves two files, the second next to the first with `-underneath` in its name; `UNDER=off` saves
  the layer alone.
- For the Second Skin (mask id `skin`): `FACE=cut|drawn` sets its eyes and mouth too, and `COVER=off` before
  `leak.mjs` is how it is meant to be judged (it has no cover under it by default). `HAIR=paint|hood|dye` and
  `TENTACLES=on` before `leak.mjs` or `export.mjs` set its `hair and beard` keys and its tentacle beard.
- `LIVE=on` before `leak.mjs`, with `HAIR=...` and `COVER=off`: the labels as a playing picture gets them (made on
  the labelling thread, one frame old, moved with the head). The test waits for every answer and sets the
  labeller `patient`, so it is the case of a quick computer; here a labelling takes 400 ms and the page would
  call the thread slow and label for itself. Without `LIVE` every frame is labelled for itself, as in an export.
- `leak.mjs` marks what it found: the saved picture of a frame that showed real face has the shown pixels in green
  and the judge's face outline in white. Run it over the whole clip, not the first seconds (its last argument
  caps the frames): the Scribble's bare cheek in profile was only in the later turns.
- `ENGINE=close` before the same scripts runs them on the close engine, on the processor here (about a second a
  frame): always for every frame, since the scripts step (a playing picture sits out without a graphics card).
  WebGPU can be had in software, to check that its answers are right, not its speed (12 s a frame): Chromium with
  `--enable-unsafe-webgpu --use-webgpu-adapter=swiftshader --enable-features=Vulkan`.
- `ENGINE=rtmw3d` before `leak.mjs`, `people.mjs`, `export.mjs` or `camera.mjs` runs them on the other engine. Headless here there is no
  WebGPU adapter, so it runs on wasm, about 2 s a frame: keep the frame count small.

## Status

Works (checked in headless Chromium, software rendering, on public sample footage):

- Face lock, body fallback in profile and turned away, zoom pass for small faces, hold and whole-picture hide.
- The cover takes whole heads (hair, beards, bald scalps, the back of the head in profile) and, in whole-body mode,
  whole people, also people who are not tracked. Checked by eye on the test clips, mask off.
- Whole-body figure and rigged characters (Mixamo test models from the three.js examples, and a Meshy
  "biped"), over the camera and on a stage.
- Live at mask.jas.black: Pages from the workflow, custom domain, HTTPS.
  Single person: no dropped mask and no face pixels shown across 528 frames of head turns, also with two of every
  three frames skipped.
- Export: H.264 MP4, constant frame rate, frames in = frames out, sound carried over. (Until 0.6.0 a video at 30
  frames a second came out at 29.97, one frame short every 33 seconds: `steadyRate` took the first standard rate
  within one percent, not the nearest. The owner's reel: 186 frames in, 186 out, was 185.)
- Record: H.264 MP4 at a constant 30 frames a second. With `keep sound` on, a playing video file is recorded with
  its sound (0.6.2, the owner: "the sound didnt stay in recording, even though i selected it"): the sound track
  as long as the picture (8.6 s for 8.6 s), the reel's speech in it at normal speed, a second recording and
  another file too, none with `keep sound` off or from a camera. Picture against sound, measured on a recording
  of the bare picture: each new picture lands within 21 ms before to 90 ms after its sound. (Here the encoder
  manages about four pictures a second, so in between the picture stands still; lip sync at full speed has not
  been seen.) Opus sound here (no AAC encoder in this Chromium); a Mac should give AAC.
- `.glb` import with ARKit shape keys, fit by points, fit sliders and reset, light and dark, phone width.
- Living Satyr (0.5.1, the owner's picture, approved from mockups): tentacles swing, writhe and glow, lips follow
  the words (checked on a talking clip side by side); no face pixels shown across 144 frames of head turns with it
  on (leak test), export frames in = frames out with the glow.
- Scribble (0.6.0, second design: the owner called the first, a flat blob with thin lines on it, bad): marker
  strokes over a dark ground, eyes and mouth cut out, drawn or none. With drawn and with none and no cover under
  it, no face pixels shown: all 288 frames of the head turns (worst 0.19% of the face outline, under the test's
  0.2%), all 240 of the profile clip, all 74 of a talking reel (leak test, `COVER=off`). Cut out shows the real
  eyes and mouth by design, mirrored too, and through a cover. The drawn mouth is the wearer's own lip outline,
  enlarged (the owner: "the mouth movements could be better"; from the expressions alone it stayed a closed line
  through most speech).
  Export frames in = frames out with sound (the rtmw3d engine too: 23 frames of the reel, holes on the eyes and
  mouth from its 68 face points). The colour row and the `eyes and mouth` keys show only for it and are
  remembered; it has its own choice of cover (`underlayFlat`, none by default); fit by points is off for it.
- Layer (0.6.0, the owner: "export the scribble layer against greenscreen", "a layer that i can paste over the
  original"): scene `layer`, the character alone on green, blue or pink. Export of the reel: 186 frames at 30, as
  the original; keyed over the original with ffmpeg (`chromakey`, `overlay`) it lands on the head in
  every frame looked at, the real eyes and mouth in the holes. Works for the 3D masks too (seen, not keyed).
- Two files from one export (0.6.1, the owner: "exports the real video underneath, and the mask layer as a
  separate video"; "the sound should stay on the original at least and the mask layer not, when exporting both
  layers, or it should stay baked in if its all on one layer"): `name-layer` without sound and
  `name-underneath` with it; the layer alone keeps the sound. The reel: 186 frames each at 30, the underneath
  file against the original 46 dB on average and never under 42 (so no frame is shifted). A sideways source with
  frames dropped at random (144 frames, about 23.35 a second): both files upright, 144 frames each, the layer on
  the head in the five moments looked at.
- Hands in front (0.7.0, the owner: "is there a way to real time roto around the hands or other objects so if I
  move them around in front of my face they appear in front of the mask"). Measured on a made-up clip only (a
  cut-out hand and sleeve laid life-size over the talking reel, sweeping across the face, with its matte; 62
  frames at 10 a second, a hand in 34, the Living Satyr): shown in front in all 34, by its shape alone in 2. Of
  the hand the mask took, 90% is back in front on average (what stays behind: the pasted sleeve, which the model
  calls background, and the base of the thumb, where the hand tracker's points are off on this hand). Shown and
  not hand: 0.17% of the picture on average, 0.65% at worst; of that inside the outline of the face 0.37% of the
  face on average, 1.5% at worst (the bottoms of finger gaps, the cheek beside the wrist). With the key on and no
  hand before the face (the reel, 62 frames, leak test with `HANDS=on`): no face pixels shown. Export frames in =
  frames out with it on (186 of 186 each: Living Satyr, Scribble drawn, and as a layer both files; the layer
  keyed over its underneath file with ffmpeg has the hand in front). The rtmw3d engine: shown in 9 of 9 frames
  with a hand (22 frames). The key in the page at desktop and phone width: on, off limits in whole body and on a
  stage, remembered after a reload.
- Second Skin (0.8.0; the owner, on Google's GNM head model: "Can we use this to make the tool way better?",
  "Build head mask", "i want to see if it can mean i can create better masks closer to the face"). The GNM head
  pulled onto MediaPipe's face points every frame. Only two clips of it exist here, GNM's own demo clips (one person
  each, 1280 x 720, 240 frames at 24: pulled faces, and a head turning through both profiles):
  - How close, judged by GNM's own landmark model, which the fit never sees (`scripts/gnm/README.md`): 1.6 mm on
    20 faces it had never seen, against 2.8 for the same head placed the way the other masks are; 1.8 against 4.5
    on the turning clip.
  - In the app: face-locked in 240 of 240 frames of both; what the fit leaves over 1.2 to 1.5 px (median); the
    mask's own update 4.5 ms a frame on the processor. Seen frame by frame: lips, brows, lids and jaw on the
    wearer's, both profiles; with `cut out` the real eyes, teeth and tongue in the holes.
  - Leak test, `COVER=off FACE=drawn`: pulled faces 0 of 240 frames (worst 0.05% of the face outline). Turning:
    6 of 240, all near full profile, a speck at the tip of the chin (worst 0.76%); every third frame with the hide
    key on, 5 of 80 (worst 1.1%). The test flags two more (127, 129) at 100%: a face its judge finds in the blurred
    background of that clip, where the tracker has a ghost too. It is not the mask.
  - Export frames in = frames out: 240 of 240 for `drawn` and `cut out` on both clips; as a layer with `cut out`
    both files 240, and keyed over its underneath file with ffmpeg the mask is on the face with the real eyes and
    mouth in the holes.
  - Face points taken away for 30 frames (as if the face could not be read): the head covered in pixel blocks under
    a loose mask, tight again when they come back.
  - In the page at desktop and phone width: its tile, ready 0.4 s after it is chosen (local), the colour row,
    `cut out` and `drawn` only, its hints, fit by points and `whole body` off, all remembered after a reload. On a
    stage and with `hands in front`: no errors.
- Hair and beard under the Second Skin, and its tentacle beard (0.9.0; the owner, from their own camera: "its not
  good cover for a beard... can you make some variations that would cover fully the beard and face?", "do a
  version with some wiggling tentacles too"). Keys `hair and beard`: `bare` | `flat` | `smooth` | `dyed`, and
  `tentacle beard`; both off by default. Checked on the owner's one picture (a screenshot with the 0.8.0 mask in
  it, played as a still clip: face-locked in 48 of 48 frames) and on GNM's two demo clips:
  - Seen: on the owner's picture `flat`, `smooth` and `dyed` cover the whole long beard, the bald scalp and the ear,
    no hole; on the demo clips the whole head through both profiles (hair, a bun, a ponytail, ears), also mirrored
    and in other colours. The tentacle beard hangs from the jaw, follows the chin as the mouth opens, and moves
    from frame to frame on a still picture.
  - Leak test, `COVER=off FACE=drawn`, 240 frames each: the turning clip with `smooth` and the tentacle beard, and
    with `dyed`: nothing of the face shown in any frame (the only two flagged, 127 and 129, are the judge's ghost
    in the background, see above); the pulled faces with `flat`: 0 of 240 (worst 0.02%). Every third
    frame of the turning clip with `flat` and the hide key on: none of 80 (the ghost in 129 only; bare it was 5).
  - `bare`, with the ears out of the mesh: pulled faces 0 of 240 (worst 0.05%), turning 6 of 240 at the chin's
    tip (worst 0.76%), the same as 0.8.0.
  - Export frames in = frames out: the owner's picture with `smooth` and the beard (48 of 48), pulled faces with
    `dyed` and the beard (240), turning with `smooth` (240); as a layer with `smooth`, the beard and `cut out` both
    files 240, and keyed over its underneath file with ffmpeg the head is covered with the real eyes and teeth in
    the holes.
  - The painted head costs 8 to 9 ms a frame on the processor at 1280 x 720 (`dyed` 23), 22 at 1380 x 1524. With
    the tentacle beard a frame took about 120 ms longer in software rendering (the beard and its glow pass; the
    pass is not run for this mask since 0.9.1).
  - The rtmw3d engine, 12 frames with `smooth` and the beard: head painted, loose mask and beard on it, nothing of
    the face shown. A few pixel blocks of the forced cover stand out past the paint at the top of the hair.
  - In the page at desktop and phone width: the keys only for the Second Skin, the hint for each look, the
    segmenter on only while a look is chosen, a paused video repainted when one is, off limits on a stage, on as a
    layer, remembered after a reload; no errors.
- Open eyes, and the hair labels off the page's thread (0.9.1; the owner, with a screen recording of 0.9.0 on their
  own camera: "its janky as hell and gives me squinty eyes"). Checked on GNM's two demo clips. Nothing here has a
  graphics card, so the frame rate, which is what was asked for, is not among what was checked (see Unverified):
  - The eyes. How far open the mask's eye is drawn against the wearer's own, median of 240 frames: turning clip
    0.96 (0.9.0: 0.66), pulled faces 1.02 (0.76). The pupil against the tracker's iris point: 0.7 and 0.8 px off
    (0.9.0: 4.2 and 5.3, in eyes 34 and 56 px wide). Seen side by side with 0.9.0: irises whole and in place, the
    lips no longer pressed together; with `cut out` the real eyes whole in the holes.
  - Leak test, `COVER=off FACE=drawn`, the same as 0.9.0: `bare` pulled faces 0 of 240 (worst 0.05%), turning 6 of
    240 at the chin's tip (worst 0.76%); turning with `smooth` and the beard none of 240; every third frame with
    `flat` and the hide key on none of 80 (in each only the judge's ghost, 127 and 129).
  - With the labels from the thread, one frame old (`LIVE=on`): turning with `smooth` and the beard (240 frames,
    and 120 on the last build), pulled faces with `dyed` (240), every third frame of the turning clip with `flat`
    (80): nothing of the face shown, the head painted in every frame looked at.
  - Export frames in = frames out, 240 of 240: turning with `smooth` and the beard, pulled faces with `cut out`,
    as a layer with `smooth`, the beard and `cut out` both files.
  - What a frame of 0.9.0 cost here, on the processor, `smooth` and the beard on: the labels 405 ms (the face
    tracker 35), the mask 7, the paint 8, the glow pass 73 and its copy of the canvas into the picture 77.
  - The thread starts on the processor and on the graphics delegate (software GL; labels came back). Here a
    labelling takes 400 ms, so the page gives it up after three and labels for itself: a playing video and
    Chromium's fake camera, every frame painted (43 of 43; 72 of 72 with `hands in front` on), no errors, the
    line under Tracking cleared when the camera stops. Its rules, with made-up answers (14 checks): an answer
    that waited on a busy page does not end it, three slow labellings in a row do, a picture that never came back
    is given up alone and three in a row end it, labels over a second old are not used.
  - Labels moved with the head, with made-up labels: shifted and grown 1.2 times they land where and as large as
    expected, two heads each take their own, a still head gets them untouched.
  - In the page at desktop and phone width: the line under Tracking empty with no source, there while one plays,
    inside its column; the thread made only when a look is chosen with no cover under it; with a cover chosen the
    labels are of the frame itself again; no errors.
  - Nothing else moved: the Living Satyr over 60 frames of the turning clip is the same as 0.9.0 in every frame
    (its glow too); the rtmw3d engine, 10 frames with `smooth` and the beard: head painted, nothing of the face
    shown.
- The rtmw3d engine on wasm (headless, no WebGPU here, about 2 s a frame): profile clip face-locked in 80 of 80
  frames (MediaPipe falls back to the body there), no face pixels shown on the turning clips, one person in all 100
  frames of the close-up (head and whole body), export frames in = frames out (on the corridor clip two faces
  locked in 72 of 120 frames against MediaPipe's 55, body fallback 1 against 22, picture hidden 4 against 6), the
  live camera loop and switching engines both ways. Head turn in profile about 60 degrees at most, like MediaPipe's.

- The `close` engine (0.10.0). Everything here on the processor, every frame waited for: it says what an export gets
  and what a graphics card should get live, not how fast. 16 public clips (2,054 frames; one to four people, webcams,
  selfies, a walk, profiles, heads half out of the picture), old engine against new on the same build:
  - The face not read in 5 frames instead of 190: the talking clip 3 of 240 (107), the walk 0 of 240 (26), the far
    group 0 of 150 (39), women's faces 2 of 206 (7), the close-up 0 of 93 (6), the turn 0 of 72 (5); none on the
    other ten with either.
  - How far a mask slides on the skin, against optical flow of the skin itself, over ten frames, median (15 clips; the
    backlit one has too little to follow): a rigid mask 0.53 times as far as before (0.28 to 0.80, one clip 1.29: a
    head hardly moving, 0.65 to 0.84 mm), the Second Skin 0.74 times (one clip, two people, 1.8: 1.2 to 2.1 mm). From
    one frame to the next it is up to 0.15 mm more on heads that sit still and a half to a third on ones that move.
  - Seen: the Second Skin on the face in full profile both ways, looking down, half out of the picture, on a man in
    profile with sunglasses MediaPipe never found, and nothing of it on the back of a head.
  - Beards and big builds, 14 more public clips (1,008 frames: a long beard under a hat, a huge red one, a white one,
    one dyed blue with a brush over it, a cello player coming into the picture, webcams from below, wide faces, near
    profiles), old engine against new: the face not read in 28 frames instead of 89 (27 of the 28 while the cello player
    is only partly in the picture). A mask slides on the skin, over ten frames, 0.43 times as far as before (a rigid one,
    0.17 to 0.65) and 0.46 times (the Second Skin, 0.23 to 0.85), median of 13 clips; the fourteenth gave no number.
  - Leak test, `COVER=off FACE=drawn`, on the final build. Bare: pulled faces 0 of 80 frames, turning 2 of 120 (0.24%, the
    edge of an earlobe; MediaPipe's engine as in 0.9.1, 6 of 240 at the chin's tip), the red beard 1 of 40 (0.25%, a
    hairline at the jaw). With a look on (`flat`, `smooth`, `dyed`, two also with the tentacle beard) on ten bearded or
    big people, the turning clip, the pulled faces and two people: no face shown in any of 744 frames. Every frame the
    test flagged was looked at: its judge's outline on the wall, or its ghost in the turning clip's background (64; at 24
    a second 127 and 129). Labels from the thread (`LIVE=on`, MediaPipe's engine): 0 of 240 and 0 of 72. The Living Satyr
    and the Scribble: 0 of 24 and 0 of 40 on beards, 0 of 60 each on the turning clip (a build before the last two edits
    to the paint, which they do not use).
  - Export with `dyed` and the tentacle beard: 120 frames in, 120 out, the face read in all. Chromium's fake camera with
    a bearded face: tracked (by MediaPipe, there is no card here), recorded, no errors.
  - Hands in front with a real hand for the first time (a hand with a brush over a bearded face, 40 frames): shown in
    front in all 30 frames in which one was found; the brush beyond the fingers stays behind the mask, as said below.
  - WebGPU in software: the worker's own answers within 0.001 px of the processor's in the page, and the picture with
    known answers passed.
  - In the page at desktop and phone width: the three keys fit, switching both ways, remembered after a reload; asked
    for by itself only on a computer with a real card (six cases with a made-up `navigator.gpu`); no errors.

Known limits:

- The `close` engine: 48 MB more to download, once. A head has to be found by MediaPipe or the body tracker first (the
  man in profile above was bare for his first second or so). Its live speed is unknown (see Unverified); without a
  graphics card the camera and playing videos are tracked as before, so an export can look steadier than the preview.
- A head never detected cannot be covered: people a few pixels tall in the distance are bare until about 10 px.
- In full profile the face tracker reports about 60 degrees of turn at most, so head masks look three quarters on.
- Hands in front is not a roto: the outline is the segmenter's, rounded, so slivers of face show beside the hand
  and between fingers (numbers above). Things held in the hand and gloves stay behind the mask. A frame in which
  the hand tracker misses the hand (the first one as a hand comes in, fast movement) has the hand behind the
  mask. The forearm is a guess from the wrist. Head masks only: not with a whole-body figure, not on a stage.
- The Second Skin keeps the shape of the wearer's face (that is what it is): it hides skin, not who somebody is,
  and with `cut out` the real eyes and mouth are in the picture. Near full profile a speck of the chin's tip shows
  and the far eye's lashes stand out past its edge. Without face points (turned further than the face tracker
  reads, followed from the body, a hold, the rtmw3d engine) it is an ordinary loose head mask over a forced pixel
  cover. The tracker has no signal for a tongue or puffed cheeks, so `drawn` shows neither. Ears, neck and hair are
  not part of it (the `hair and beard` keys paint them, see below). From close up the fill under it (`Stage._rim`) is seen as a flat, slightly darker band round the
  jaw. Head only: no whole-body figure; on a stage it is a face floating at head height. As a layer its edge is cut
  hard and comes out a little wavy at the forehead and the jaw.
- The Second Skin's `hair and beard` looks are flat shapes in the picture, cut by the segmenter's labels: the edge
  is soft and rounded, strands outside it stay, and `smooth` is shaded like a cushion, not like a head (no depth:
  a hand, a hat or headphones are not in front of it or behind it, they are painted over if labelled hair or
  skin, left if not). Somebody else's hair that touches the head is painted along where it is within reach
  (`Track.reach`). `dyed` keeps the real hair and beard, only coloured: recognisable. The mask's own edge can be seen against the paint as a
  line round the face (more as a layer, where it is cut hard). The tentacle beard hangs in front of a real beard
  and does not hide all of it by itself; it is drawn over the body and never goes behind a shoulder (it only
  knows the head). On a stage the looks are off (nothing real to paint there); the beard is on.
- While a picture plays, the paint of the `hair and beard` looks is made from labels a frame or two old, moved with
  the head (0.9.1): it is in the right place, but its outline is the one of a moment ago. With a head turning
  quickly a strand or the edge of an ear can stand out of the paint for a frame. The first frame of a source, the
  frame after a jump in time and frames in which the face is not read are labelled on the spot and take as long
  as every frame did in 0.9.0. On a computer where the labels take over 300 ms to come back, every frame does.
  The tentacle beard has no halo.
- The Living Satyr on GNM's turning clip (first run on it for 0.9.1, 60 frames, every fourth): in one frame near
  profile a speck of cheek shows, 0.37% of the face's outline, over the test's 0.2%. The same in 0.9.0.
- A rigged character's fingers are not driven (MediaPipe's pose model has no finger joints): hands stay in their
  rest pose. The rtmw3d engine reads 21 points per hand; they are not used for fingers yet.
- Several people: the body tracker follows one body at a time; two people turned away at once trip the hide.
- A camera recording has no sound: the microphone is never asked for. Export holds the whole output in memory,
  so very long videos may not fit; with two files the first is handed over before the second is made.
- On a computer with no graphics card, stopping a recording can take minutes: every picture still waiting is
  encoded first (here about one and a half a second while the camera keeps running).
- The Iridescent and Living Satyrs are made in code from the character sheet: stand-ins until the sculpt exists as
  a `.glb`. The living tentacles can be hung on any mask (`tentacles.js`); on an imported head they are not yet.

Unverified:

- The `close` engine on a real graphics card: its speed (the page says it under Tracking), whether half precision is
  good enough there (the known picture decides), and so whether the camera uses it at all: it needs under 45 ms a frame
  for every head together. Safari 26. Two people live. Memory on a small computer (two runtimes, 33 MB of model).
- Hands in front on more than one real recording of a hand (measured on a hand pasted over a video, seen on one real
  clip), on a real camera, with two hands, two people, a head in profile, a bare
  forearm or a real sleeve. Its speed on a graphics card: here the hand tracker and its close-up cost about 450
  ms a frame on the processor. Whether its edge flickers at full frame rate (eight frames in a row looked steady).
- The Second Skin on a child or strong make-up. On a real camera, a graphics card or a phone, and at full frame rate (whether the fit
  trembles at 30 a second has not been seen: every check here stepped frame by frame). Record with it. The rtmw3d
  engine with it beyond 12 frames. The owner has seen it on their own camera (0.8.0: the picture with the beard).
- The `hair and beard` looks on the owner's real beard without the old mask in the picture: the one picture of it
  here is a screenshot with the 0.8.0 mask on the face, so the labels are of that picture (with the mask taken
  out by a hue shift the segmenter called the middle of the beard clothes; whether it does on the real camera is
  not known). Whether the painted edge flickers at full frame rate (the labels are made new every frame and
  nothing is kept between frames; every check here stepped frame by frame). Two people, a hat, glasses, a hand at
  the beard. Their speed and look on a real camera, a graphics card, Safari, a phone. The tentacle beard at full
  frame rate and with fast head movement (its physics is the Living Satyr's, which has been seen moving).
- 0.9.1 on the owner's computer, which is what it was made for. The frame rate: nothing here has a graphics card,
  so what the labelling thread and the missing glow pass give back on a Mac is not known (the line under Tracking
  says it there). The labelling thread on a real graphics card: it has started on the graphics delegate only in
  software GL (5 frames, labels came back). Safari: MediaPipe allows itself an OffscreenCanvas only from Safari 17,
  so older ones should fail to start the thread and label the old way (not seen). The moved labels at full frame
  rate on a real camera (here they were one frame behind, stepped). The eyes on the owner's own face and camera
  angle (from below, looking at the screen): the fix is measured on the two demo faces, and there is no footage of
  the owner without a mask to measure against. Whether the lips still flutter over a beard (the mouth points on a
  bearded face; the thick lips are gone, the points are the tracker's).
- A real camera and a real graphics card (so no real-time frame rate has been measured), Safari, phones. The rtmw3d
  engine on WebGPU has never run here (no adapter headless), so its speed on a real graphics card is unknown. Nor
  has the Living Satyr's glow pass (about 25 ms a frame in software rendering here). The owner's
  own recordings from the live site (camera, Mac) showed the head-only cover was not enough in profile: that is
  what the segmenter cover is for. It has not been seen on a real camera yet.
- VRM and Ready Player Me files: bone naming is handled, but only Mixamo rigs have been run.
- Recording with sound outside headless Chromium: Safari has no `MediaStreamTrackProcessor` (Mediabunny then
  reads the sound through a script processor) and may have no audio encoder, in which case the recording is
  made without sound and the note says so.

## Gotchas

- Start-up (0.5.2). The ways in (open video, camera) work at once; a source opened before the tracker is ready waits
  behind the `#waiting` card, a video held at its start, nothing of it drawn. The tracker starts loading before
  anything else; its files download one after another in the order they are needed (runtime, face, body,
  segmenter) and each part is set up as soon as its file is in. The mask pictures and the fit check wait until the
  tracker is ready (they build the masks, which holds a phone's page for seconds). Measured with a phone-like
  throttle: buttons usable after 0.5 s instead of 90; tracker ready after about 50 s on a first visit (uncompressed,
  software graphics) and 22 s on a second, instead of 90 and 85.
- The runtime and the models are kept in Cache Storage (`files.js`), not left to the browser's cache: Pages says to
  keep files 10 minutes, every deploy changes every file's tag, and phones drop big files. MediaPipe gets the model
  bytes (`modelAssetBuffer`) and the runtime as a blob URL. The runtime is kept under the MediaPipe version
  (`__MEDIAPIPE_VERSION__`, from `vite.config.mjs`): a new release would not run on the old wasm. If a model file
  ever changes at the same path, rename it or bump the cache name in `files.js`.
- MediaPipe's face detector is short-range: a face under about a fifth of the frame is not found in the whole
  picture. That is why `_zoomIn` exists. Do not remove it to save time; it only runs for heads that are not locked.
- The head pose from a zoomed crop was solved for a camera that sees only the crop. `_zoomIn` converts it: depth
  by the ratio of picture heights, offset by where the crop sits, rotation by the angle between the two lines of
  sight. Skipping the rotation tilts masks near the frame edges.
- MediaPipe needs timestamps that only go up. The trackers keep their own clock (`_ts`, one `CLOCK` for the page:
  both engines' trackers feed the one segmenter); never feed it media time.
- A seek resets the tracker (nobody carries over a jump in time). Tests that step frames by seeking must set
  `state.manual = true`, or every frame is tracked from scratch and the test measures the wrong thing.
- A body may reclaim a lost head only within reach for how long it has been lost. Without that limit one mask
  hops between two people as the body tracker alternates between them.
- With `failClosed` (the hide-picture key) a lost head is not let go on a timer while anybody is in the picture.
  Only an established head (seen in 10 frames or more) counts: one seen for a moment and lost is a ghost, dropped
  after 300 ms, and it never hides the picture.
- One person must never become two. Close to the camera the face and the body trackers put the middle of the
  head some way apart, and the body tracker can report one person twice. So: faces and bodies are deduplicated,
  a body is tied to a face by its nose, a new head is only made far from every head already followed, and two
  heads that end up in one place are merged (face beats body beats lost, then the older). Before this, with four
  people allowed, a ghost second head kept hiding the whole picture (the owner's recordings, 0.3.0).
- RTMW3D places every joint, seen or not, anywhere in its crop. With the body out of the picture (a webcam at a
  desk) shoulders and hips lean toward a body standing under the head (`asPose`), unseen arms hang and unseen legs
  stand (`settle`), and the body's distance comes from the fitted head, not from bone lengths. Before that the
  figure filled the frame or reached for the lens.
- Joint depths from the pose model's 3D figure are a guess for joints it cannot see. They are held within 70 cm
  of the body and never nearer than 60% of its distance; unchecked, a knee under a desk came out at the lens.
- Rigs name their spine bones either way up (Meshy: Spine02 is at the hips). `findHumanoid` takes the spine
  from the chain between neck and hips, and `createRig` turns bones parents first by their depth in the tree.
- Tubes must face out. `taperedTube` and the tentacles index each quad (a, a+1, b, b, a+1, b+1), with the ring
  running from the normal N toward B = T x N. Until 0.5.1 both were the other way round: every tube showed its
  inside, lit from behind, which looks like chrome whatever the material. (Iridescence on a dark glossy surface
  still turns it to chrome: dark parts have none.) The Living Satyr carries its own violet surroundings to reflect
  (`env()` in `living.js`); the app's room is white.
- The Living Satyr's skin colours are painted per vertex (`paintFace`), and fade into the hair and the beard over a
  few centimetres: the owner asked for no hard edges. Tentacles that grow out of the face start thin in the skin's
  colour (`flare` < 0, `rootColor`) rather than plugging into it.
- The glow is a second render into the renderer's canvas. `Stage._shine` runs it only after the first render has
  been drawn into the picture, and adds it with `lighter`. Objects shine by `userData.glowSelf` (their shader
  writes its glow when `GLOW_PASS` is 1) or `userData.glowMaterial`; everything else is swapped to black for it.
- Tentacle meshes have no real positions on the processor (the shader places every vertex): `frustumCulled` is off,
  and the resting shape is stored in `position` only so bounding boxes, the thumbnail and coverage checks work.
- The hair cap of the satyr is laid out meridian by meridian down to the hairline, so its edge is smooth. Cutting
  triangles out of a sphere by a threshold gives a stepped edge.
- `renderer.setSize` is changed and put back by `Stage.thumbnail`; call it only between frames.
- `Object3D.getWorldPosition` refreshes the parents' matrices. In `rig.js`, read a bone's position before moving
  the figure, never after: reading it after measures it from the new place, and the figure lands with its head on
  the camera.
- The segmenter runs on a 384 px wide copy of the frame, or of a close-up when only the paint reads it (`segments.box`
  says which part of the picture the labels are of); `Cover._labelled` widens its labels and scales them up.
  It is switched off on a stage and with the cover set to none (`tracker.wantSegments`).
- On a stage a figure is rebuilt at the size the pose model measured (it is built in camera space at the tracked
  distance, which is only right over the picture) and kept as far left or right as in the picture.
- `tracker.update` returns a Promise with the rtmw3d engine (ONNX Runtime answers later) and the tracks with
  MediaPipe. `tick` handles both: while one frame is being tracked newer ones are skipped (`state.busy`), and a
  frame is never shown before its tracks. The exporter and the tests `await` it. `WholeBodyTracker` queues its own
  calls and drops a frame whose answer arrives after a `reset()`.
- ONNX Runtime's wasm runs on one thread. With threads in a cross-origin-isolated page, the Vite-bundled runtime
  never finished starting a session, and GitHub Pages cannot isolate a page anyway.
- Do not set `ort.env.wasm.wasmPaths`: the WebGPU bundle loads `ort-wasm-simd-threaded.asyncify.wasm`, which Vite
  emits into `assets/`. (The `.jsep` files are for the `ort.all` build, not this one.)
- RTMW3D's 68 face points are placed in profile too, the hidden side squashed onto the silhouette. `headFit.js`
  drops points facing away at the fitted turn and fits again, then past 25 degrees refits on the midline, the near
  side and the near ear. Without that a profile came out about 40 degrees.
- Playwright: `route.fetch()` on the 230 MB model crashes the test (the body goes through the protocol). Route
  only documents if a test needs headers.
- The exporter sets `frameRate` (constant frame rate out). For a steady source that is frame for frame; for a
  variable one frames are repeated or left out to keep the rate. Every frame that is written is masked either way.
- Flat masks (`def.flat`, the Scribble) are not 3D. `Stage._flat` draws them on the 2D picture after the 3D render
  and the glow: the outline is the mask's own shapes (`def.shapes`, the face as an ellipsoid; 15% larger while the
  head is followed from the body) taken through the head's `slot.fit.matrixWorld` and the camera, then its convex
  hull, handed to `def.draw(ctx, outline, {...})`. So the fit sliders size and place it, and fit by points is off.
  `def.colorable` shows the colour row, `def.faces` the `eyes and mouth` keys; `def.thumbnail(color, size, face)`
  draws its tile, redrawn when either changes.
- The Scribble's first design was one fat zigzag fill with thin lines over it, redrawn from scratch twelve times a
  second: a flat blob that flickered. What makes it a scribble now: the solid shape is the dark ground (it alone
  guarantees cover, so keep it filling the whole outline), and everything seen on top is strokes of visible width
  with ragged ends; the drawing is made once per head (`drawingOf`, in the space of a unit disc, mapped into the
  outline by how far it reaches in each direction) and only nudged per moment. `STYLE` lists the passes.
- Colours in `scribble.js` are parsed from the hex by hand: `THREE.Color` hands back linear light, and mixing and
  writing that as if it were what is seen made every colour darker and harsher.
- The Scribble's holes (`face: 'cut'`) show the real eyes and mouth: the real frame is drawn again through them,
  over whatever cover there is. They are placed from this frame's own face points (`faceFeatures` with `exact`,
  through the head as tracked, not the fit) and are only open while those exist (`slot.holes` eases them); from a
  pose alone (profile, body, hold) nothing is cut. On a stage, or with the whole picture hidden, the face is drawn
  instead. The drawn face is placed from the pose through the fit, so it moves with the mask and is steadier.
- A mask drawn flat keeps its own cover setting (`prefs.underlayFlat`, shown in the same keys): pixels around a
  scribbled face look bad, and the scribble hides the face by itself. `selectMask` swaps the setting in.
- The Scribble's shape (`FACE_SHAPE`) reaches back to the ears and under the chin. It is an ellipsoid, and what
  it covers in profile is its depth: 3 cm shallower, the cheek in front of the ear was bare (1 to 4% of the face
  outline on the turning clips). Do not trim it to look neater from the front; the front does not change.
- The drawn mouth (`drawLips`) is the inner lip ring of this frame's own face points, taken from where the head
  really is (`head` view) to where the mask is (the fit), and stretched about the corners (1.3 across, 1.9 up and
  down). Not the blendshapes: `jawOpen` is smoothed and small in speech. Without face points (profile, body) the
  old mouth from the expressions is drawn. The cut-out mouth's hole holds its largest recent size in cm
  (`slot.flat`, grows in 0.04 s, shrinks in 0.9 s), so the hole stays put and the mouth moves inside it.
- Scene `layer` (`settings.keyColor`): no frame and no cover are drawn, only the key colour, the 3D render, the
  glow and the flat masks with `open` holes (nothing drawn through them). `exportFile({ layer })` names the file
  `-layer`. `exportUnderneath` writes the real picture the same way (same `process` path, size and rate), which
  is what makes the pair match on a phone's variable frame rate; it is the one place the tool writes an unmasked
  picture, and only in this scene. With both files the sound goes on the underneath one only (`both` in
  `runExport`). Two downloads in a row: a browser may ask, or keep only the first, hence the `#save-again` keys.
  The layer only fits its original if the frames match one for one, which is why `steadyRate` must pick the
  nearest rate. A glow is added light, so on a
  key colour it should leave a halo an editor will not key cleanly (not tried). `screenHint` warns when a
  colourable mask is within 55 degrees of hue of the screen.

- Sound in a recording (`soundGraph`, `applySound` in `main.js`). The video element's sound is taken through Web
  Audio (`createMediaElementSource`): a tap for the recorder, a gain for the speakers. A browser allows one such
  source per element and it is for good, so it is made on the first recording that needs it and kept. A muted
  element sends silence into the graph, so while a recording with sound runs the element is unmuted and the
  `sound` key turns the speakers' gain instead; at any other time the key mutes the element as before.
- `LiveRecorder` and sound. (1) `stop()` pauses the sound first: the pictures still waiting on the encoder can
  take seconds, and what was heard meanwhile was being added to the end of the file (20 s of sound on a 7 s
  recording). (2) With sound the clock starts at `output.start()`, where Mediabunny's sound clock starts, not at
  the first picture. (3) The recorder draws each finished picture onto its own canvas, the tape, and the encoder
  reads that: a slot that had to wait is given the picture that was showing at its moment. Until 0.6.2 it was
  given the next one, so on a slow computer a picture was in the file up to a second before its sound.

- Hands in front (`hands.js`, `HeadTracker._hands` and `_closeUp`; 0.7.0, the owner: "is there a way to real time
  roto around the hands ... so if I move them around in front of my face they appear in front of the mask").
  It is the one thing in the tool that puts real pixels back over a mask, so two independent things must agree
  first: the hand tracker's 21 points and the segmenter's labels (body skin, not face skin). Keep it that way, and
  keep the key off by default. What was tried and why it is built as it is:
  - The labels of the whole picture (`tracks.segments`) are no use here. They are made from the frame squeezed to
    256 x 256; with a hand across a face the whole upper face came out body skin and the gaps between fingers
    were gone, so the real face showed round and between the fingers.
  - The same model on a close-up tells them apart (`_closeUp`), but only if it sees what the hand is in front of:
    a fist filling the close-up was labelled face skin. So the square takes in the face the hand is at and is
    never under three times the hand's reach. A hand with no head near it gets a close-up of the hand alone, is
    then often doubted (`AGREE`) and not shown, which costs nothing: there is no mask there.
  - `believed`: the labels are trusted for the hand's edge only while the face points of that frame that lie
    beside the hand are still labelled face (`CONFUSED`). It asks every face point; asking one in six left under
    eight to ask, and every third frame fell back to the shape alone. Not believed (or no face points: profile,
    body, hold): the hand is drawn by its bones and palm, as wide as a hand is (`tight` in the report).
  - The labels round off the gaps between fingers: to them a gap under about 1.5 cm is hand, and what is in the
    gap is the face. So a finger is cut no wider than a finger is (`WIDTHS` plus `FINGER_EDGE`), whatever the
    labels say. With a flat 1.4 cm round every bone the face showed in every gap (0.53% of the face outline on
    average on the test clip, 0.37% after). A wider reach (2 cm) was worse on every count.
  - Inside the outline of a face the hand crosses (`noFaces`), "background" is never shown: there it is a face the
    labels missed or a sleeve they do not know. So the palm's fill and the forearm's strip are cut twice: by the
    labels that name a hand or a thing on it (`worn`, `sleeve`) everywhere, and by the wider ones (`solid`, `arm`)
    only outside the faces.
  - The forearm's strip takes skin, clothes and (outside faces) background, not "other": that is a cap or glasses,
    and a piece of the cap was shown. The test clip's pasted sleeve is background to the model; a real one should
    be clothes (not seen). A neck is body skin too: within reach of the hand it is shown.
  - What is still shown of the face: the cheek right beside the wrist where the labels bleed, and the bottoms of
    finger gaps (`tests/hands.mjs` counts it: "inside the outline of the face").
  - A hand's distance comes from its size (`z`), a head's from the fit. A real hand before a selfie face is large:
    `BEHIND` compares the two as a ratio (1.6), an absolute margin in cm called every hand "behind".
  - MediaPipe's interactive segmenter (the "magic touch" v2 task, 30 MB) cuts a hand out beautifully from strokes
    along the finger bones, and takes about 7 s a call on a processor: not for a live picture. It would be the way
    to a slow, fine outline for exports. The old `magic_touch.tflite` selects the whole person: no use.
  - Nothing is kept between frames (no lag by construction). A frame in which the tracker misses the hand has the
    hand behind the mask.
  - As a layer the matte is punched back to the key colour (`Hands.punch`), so the hand of the video underneath
    shows after keying. On a stage and with a whole-body figure the key is disabled.
  - `tracker.wantSegments` does not depend on the key: hands bring their own close-ups (a second `ImageSegmenter`
    in image mode, `engines.hands.close`), so with the cover off the whole-picture segmenter stays off.

- The Second Skin (`skin.js`, `skinFit.js`, `gnmHead.js`, `scripts/make-head.mjs`; 0.8.0). What is not obvious:
  - Every other mask is placed by the head pose. This one is fitted in the picture: `SkinFit.step` moves and
    shapes the head until its 429 known places (`scripts/gnm/points.json`) fall on this frame's face points, seen
    through `view.root` (the pose as tracked). The mesh's own matrix is the correction of that pose, and it hangs
    under `slot.fit` like any mask, so the fit sliders move it *away* from the face (the fit panel says so) and
    fit by points is off.
  - The shape of the face does not change, so it is gathered: each frame's equations are added up with that
    frame's own unknowns (pose correction, expression) solved out of them, every frame for the first 120, every
    third until `LEARN_FOR` (900), then held. A new head starts again. Expressions are pulled toward the
    tracker's scores (`SCORES`, `fromScores` in `gnmHead.js`) before the points speak: what no point sees (the
    inside of the mouth, the eyes' direction) follows the scores alone. Only points whose surface faces the camera
    are used; one bad point pulls less (Huber).
  - No face point lies under the jaw or before the ear, so the fit does not pin the mask's rim there. Three things
    make it hide the face all the same: the skin is pushed 2 mm off the fitted face (`THICK`), the mask is solid
    1.2 cm past the face (`SOLID` in `make-head.mjs`), and under it `Stage._rim` fills this frame's own face
    outline in the mask's colour. Before the three the leak test showed 2 to 3.6% of the face in most frames.
  - `_rim` (its outline is made in `rim.js`) reaches further toward the chin as the head turns from the lens (`RIM_CHIN`, `RIM_TURN`): in profile
    the underside of the jaw comes into view. From the front that reach stood under the chin as a flat band, which
    is why it goes by the turn. A larger reach (0.1) changed nothing: the speck left is the chin's tip, which the
    tracker's outline ends before.
  - The mask is the face, not the head (`cover` in `gnm-head.bin`, the fourth number of each vertex colour). The
    whole GNM head looked wrong on a person: a bald skull inside the hair, the model's ears standing off the real
    ones, a neck cut off. The edge fades (the skin's material is `transparent`); as a layer it is cut instead
    (`view.solid`, `alphaTest`), because a faded edge on a key colour does not key.
  - Vertex colours are light, not what is seen (three.js): an iris written as it should look came out pale and
    dead. The clear front of the eye is drawn black and additive, so only its highlight is added.
  - The eyeballs are turned in `skin.js` from the eye-look scores; GNM's own joints are not used.
  - `gnm-head.bin` is kept in Cache Storage under `models/gnm-head.bin?v=2`. When its layout changes, raise
    `VERSION` in `make-head.mjs` and that key together. `makeHead` skips the work when the file's `stamp` (the
    version, the source, the constants and `points.json`) is unchanged.
  - In `make-head.mjs` the distances over the skin are relaxed in a Float64Array. In float32 a stored sum compared
    as shorter than itself for ever and the script never ended.
  - While the head is being fetched (`def.ready === false`) `selectMask` holds the pixel cover on, and while a
    track has no face points the stage forces it (`loose`): a face is never bare because this mask is not there.
  - GNM's own landmark model (GLR) is not used at run time: 275 ms a frame on one thread. It was the teacher for
    `points.json` and the judge of the numbers.
  - GNM has a UV layout (`triangle_uvs`, `quad_uvs` in the .npz). It is not carried into `gnm-head.bin`. A painted
    texture on this head, or a sculpt bound to its surface, is the way from here to masks made on it.
  - `tracker.update(frame, w, h, timeMs)`. A script that leaves out the size gets `sizePx` NaN, and the first time
    a cover is forced a canvas 0 wide ("drawImage ... a width or height of 0"). That was a scratch script's bug,
    not the app's.

- Hair and beard under the Second Skin, and its tentacle beard (0.9.0; the owner, with a picture from their own
  camera, a long beard and a bald scalp bare round the mask: "its not good cover for a beard... can you make some
  variations that would cover fully the beard and face?", "do a version with some wiggling tentacles too").
  `settings.skinHair` ('off' | 'paint' | 'hood' | 'dye'; the keys say `bare`, `flat`, `smooth`, `dyed`) and
  `settings.skinTentacles`; both off by default, shown only for a `tight` mask.
  - `Cover.skin` works on the segmenter's labels at their own size, in plain arrays: no `ctx.filter` (Safari has
    none). Hair and face skin, plus a very little body skin touching them (`SKIN_NECK`), are kept only where they hang
    together with a tracked face (a flood fill from the face's outline) within `Track.reach`, so somebody else's hair,
    or anything else labelled hair further off, is left alone. The outline is the one `_rim` fills (`rim.js`): with a
    tighter one of its own a sliver under a turned chin was bare as soon as the neck was no longer painted along.
  - Holes in that shape are filled. The segmenter labels patches inside a beard as body skin or clothes; a hole
    there showed the picture through the paint. (On the owner's picture, which had the old violet mask in it, that
    hole looked like a fault of the mask itself: a depth prepass, an alpha remap and a cut under the jaw were all
    written against it in `skin.js` and all thrown away. Look at the labels as a picture first.)
  - `smooth` (`hood`) is a cushion: the matte blurred three times is the height, its slope the normal, lit from
    the upper left like the stage's key light. It is a picture trick, not a 3D head, and has no depth.
  - `dyed` paints skin and only dyes hair and beard (the frame, with the mask's colour laid on in blend mode `color`,
    lifted with `screen`). Dyeing skin too showed the real scalp and ear in violet: recognisable skin. (What counts as
    beard: see the `close` engine, beards. With no beard there, what is labelled face under the jaw shows, coloured.)
  - While it is drawn `_rim` is not (`Stage._hair` returns true): the painted shape takes in the face's outline,
    and the rim under it showed as a band round the jaw. Without labels (`tracks.segments` missing) `_hair`
    returns false and the rim is drawn as before.
  - `tracker.wantSegments` is on for it in the camera and layer scenes (`syncBody`). A script that sets
    `stage.settings.skinHair` itself must set that too, or nothing is painted. A paused video is tracked again
    when a look is chosen (`setSkinHair`), since its tracks had no labels.
  - The ears are out of the mask's mesh (`make-head.mjs`, version 3; cache key `?v=3`). The skin at each ear's root
    stays: cutting that ring too left the cheek before the ear bare in profile (14 of 240 frames of the turning
    clip, up to 1.3% of the face's outline). And `_rim` reaches toward the seen ear with the turn (`RIM_EAR`, away
    from the nose's tip), like `RIM_CHIN` toward the chin: without it 13 frames, with it the 6 at the chin's tip
    that 0.8.0 had.
  - The tentacle beard (`jawRoots`, `beardSpecs`, `grow` in `skin.js`): each tentacle's root is the solid skin
    vertex nearest a place on a hand-drawn jaw line (`JAW`, three `ROWS`). Picking roots by the surface's normal
    put them under the lip. Every frame each tentacle's resting shape is moved by its own vertex's displacement
    (expression and learnt face shape), so the beard rides the chin; it hangs under `mesh`, which carries the pose
    correction. Its specs are white: the tube material's `color` is the mask's colour, and `tint` rewrites `aGlow`
    with a lighter one, so a colour change costs no rebuild. It is made the first time the key is on.
  - The beard has no halo (0.9.1): `grow` turns `glowSelf` off on its meshes, so the glow pass is not run for this
    mask. Its travelling light is in the first render already (the tentacle shader adds it as emissive). In 0.9.0
    the pass ran (a second render of the scene, five blurs and a second copy of the canvas into the picture, every
    frame): about 120 ms a frame in software rendering here, one of the things that made the owner's camera slow.

- Squinting eyes and a slow picture (0.9.1; the owner, with a screen recording of 0.9.0 on their own camera, the
  `smooth` look and the tentacle beard on: "its janky as hell and gives me squinty eyes"). The recording: about 15
  new pictures a second, unevenly (50 to 67 ms apart, some 160), 10 to 12 with `hands in front` on; the mask's eyes
  slits in nearly every frame, half of each iris under the upper lid, the lips pushed together.
  - The squint was the skin's thickness (`THICK`, 2 mm along the normal, there to hide the face's rim at the jaw).
    The edge of a lid faces straight down or up, so each lid came 2 mm into the eye: the head at rest went from
    8.0 mm open to 4.6, and the lips overlapped by a millimetre. Now the thickness is none at the rim of an eye or
    of the mouth and comes in over `LID_THIN` / `LIP_THIN` cm along the skin (`thickness()` in `skin.js`, made once
    from the `inner` triangles: skin joined to a socket or to the inside of the mouth is a rim). The fit was never
    wrong: the eye opening of the fit's own points matched the wearer's (0.96 and 1.02), and the check of 0.8.0
    measured those points, not the mesh as drawn. Measure the drawn mesh.
  - The eyeballs went by the tracker's look scores, 20 degrees at most. With the camera below the face and the
    wearer looking at the screen, the lids (fitted) came down further than the eye (scored) turned. Now each ball
    is turned until its pupil is on the tracker's iris point of that eye (473 the wearer's left, 468 the right):
    the line of sight through the point is cut with the ball (`gazes()` gives each ball's radius to the pupil and
    its resting tilt, 6.7 degrees down). Eased over `EYE_EASE`, limited (`EYE_SIDE`, `EYE_UP`, `EYE_DOWN`), both
    eyes given the same up and down, and an eye seen from the side falls back to the scores (`facing`). The mesh's
    matrix is set before the eyes are turned for this (it was set last).
  - What a frame cost in 0.9.0 with a look on, in the order found: the segmenter on every frame on the page's
    thread (on a processor 405 ms against 35 for the face tracker; it is by far the slowest model), the glow pass
    for the beard, the paint itself (8 ms). So:
  - Labels for the paint are made on a thread of their own (`labels.worker.js`, `Labeller` and `createLabeller` in
    `landmarkers.js`, `HeadTracker._loose` and `_follow`). The rules, each there for a reason:
    - Only when the paint is all that reads the labels (`tracker.looseSegments`, set in `syncBody`: a `tight` mask,
      a look chosen, no cover under it) and only for a frame that came in `live` (`tick`, while the camera runs or
      a video plays). A cover hides somebody, an export and a stepped frame must be exact: those are labelled on
      the page's thread as before, and so is every test that calls `tracker.update` without `{ live: true }`.
    - Only while every head has face points this frame. Somebody followed from the pose alone is covered by the
      forced pixel cover, which goes by the labels: those are of the frame itself.
    - What is handed on are the newest labels, moved to where each head is now (`_follow`: each place goes with
      the nearest head, shifted and scaled by how that head has moved and grown since the labels' frame). The
      outline of the face in `Cover.skin` and the mask are of the frame shown, so a late label never shows a face.
    - No labels yet, or older than `STALE` (the face was not read for a while): that one frame is labelled on the
      spot. A picture out for longer than `STUCK` is given up alone (`Labeller.lost`, the next frame goes out);
      three of those in a row with no answer between them and the thread is (`broken`).
    - A labelling that takes over 300 ms on its thread, three times in a row (`Labeller.slow`): the thread is given
      up and terminated. It goes by the time on the thread itself and by answers in a row, not by how long an
      answer was on its way: an answer waits while the page is busy (the models of `hands in front` being set up,
      the computer asleep), and that says nothing about the thread. Both rules were first written without that
      (the round trip evened out, one stuck picture): one stall of the page would have ended the thread for good
      and brought 0.9.0's speed back with nothing to show for why. Here
      (no graphics card) a labelling takes 400 ms; labels a second or two old were painted beside the hair, and a
      limit that dropped them painted the head in one frame of three. On such a computer it is 0.9.0 again: slow,
      and right. `patient` switches that off for a test that waits for every answer (`LIVE=on`).
    - Labels made on the page's thread are kept in the tracker's own array (`_own`). They used to be written into
      whatever `this.segments` held, which would now be the labeller's.
    - The worker is a module worker (`{ type: 'module' }`, which Vite needs to bundle its import). MediaPipe loads
      its runtime with `importScripts`, which a module worker has not got, and then asks for `self.import`: the
      worker defines it (fetch the loader, indirect `eval`). The runtime's blob URL made by the page works in the
      worker. The model's bytes are read from Cache Storage again and transferred.
    - It has its own clock (MediaPipe's times must only go up, per task): not the page's `CLOCK`.
  - The line under Tracking (`timed()` in `main.js`, `#timing`): what a frame takes and where it goes, from
    `tracker.stats`, `stage.report.ms` and the clock round `stage.render`. It is there because nothing here has a
    graphics card: the owner's computer is the only place the real numbers exist. With the graphics delegate each
    part's number is where the page waited for the card, not what the card worked on.

- The `close` engine (0.10.0; the owner: "i want more perfect tracking, less drop outs, ability for masks to stick to
  skin better"). What is not obvious:
  - LiteRT.js 2.6 was wrong on WebGPU for `BATCH_MATMUL` with `adjX` (on the software adapter, the only one here; a
    real card is not known). No error: the points were 100 px off and more in the model's 448, on every picture,
    while the processor had them right. Found by
    making the network answer from halfway and comparing step by step; `scripts/gnm/made-with/glr-webgpu.py` puts
    those four steps another way. Full instead of half precision changed nothing. When LiteRT.js is updated, run Google's own file against the processor before dropping the patch.
  - The worker tries a graphics card on a picture with known answers (`check()`), at its own precision, then in full,
    then leaves it for the processor. Do not take that out: a wrong card is silent. `close-selftest.mjs` makes the
    picture and the answers again if the model changes.
  - Without a graphics card, or with one that needs over `LIVE` ms, it rests while a picture plays (`resting`,
    `_awake`) and MediaPipe tracks alone; paused frames, stepped frames and exports are read with it all the same. So
    an export can hold on where the live picture let go.
  - The square is cut out where the head was a frame ago, and that is why it lets go so rarely. No face detector is
    asked. MediaPipe is still needed for finding a head and for the expression scores.
  - `_match` adds MediaPipe's own matches to the map it is given, so the heads this model holds are kept apart in
    `held`. Before that no frame used the model and nothing said so.
  - Every mask gets its pose; only the Second Skin gets its shape and expression (`skin.js`, `follow`). What the fit
    leaves over is taken up by the skin round each point (`spread`), without which the lips had a slit when shut;
    lips are closed when MediaPipe's own lip gap says so (`lipSeam`).
  - `_rim` does not reach past the outline for it: with the jaw in the right place that reach was a spike below the
    chin.
  - It follows heads from behind too (`Track.facing` below 0), which nothing did before, with face points all the
    while. A mask that is a shell was looked into there: eyeballs and teeth on the back of a head, the fill of `_rim`
    across the neck. Now an unseen head and neck inside the Second Skin hide what is behind them (`solidHead`, made
    only then; the neck any thicker cuts off the mask's own jaw), `_rim` and the holes of `Cover.skin` are left out,
    and away from the lens `_rim` goes by the fitted head's outline (`close.mesh`) alone: MediaPipe's stood out as a fin
    where the two read the turn differently. The numbers were all good while this was wrong: look at the pictures.
  - Heads measure about 8% larger than MediaPipe's one-size face says, so every mask is that much larger.
  - Beards and big builds (the owner: "i want all of this to work super well for big bearded people"). Checked on 14
    public clips cut to 5 seconds, never in the repo. What came out of it:
    - The segmenter calls a beard FACE SKIN, sometimes hair when it is long and dark. So `dyed` painted a red beard as a
      flat patch. A beard is now known by its place: below the mouth, outside the face's outline (`SKIN_CLEAR`).
    - The model sees 256 x 256 of whatever it gets. Of the whole picture the edge round a beard came out in lumps, the
      neck was taken along, and hair of somebody beside them ran into it. For the paint alone the labels are now of a
      close-up round the heads (`HeadTracker._box`), only while every head has face points and nothing else reads them.
      It stays put until a head nears its edge.
    - `Track.reach` is narrow before the face and wide behind it, by the turn (a bun is 1.9 head sizes back).
    - Body skin is only taken along where it touches face skin. Where it touches hair it is a hand in it, which was
      given a line of paint along its fingers.
    - The roots of the cut-out ears stood off as nubs below the ears of broad faces: `earRoots` lays them flat, and the
      strip of skin behind the hole, a thorn beside the cheek from some angles, is faded out (`behindEar`).
    - `_rim` fills the fitted outline and, toward the lens, MediaPipe's too (`RIM_OTHER`): with the fitted one alone the
      jaw leaked, up to 1.07% of the face in a quarter of the frames of the pulled faces.
    - The judge of the leak test is less sure of a bearded profile than the tool: twice its outline ran out over the wall
      (20% and 17% "shown"), and on a third clip its tip did in 20 of 40 frames (0.5%). Look at the saved picture before believing a number.
  - The gnm-v4-lite model (Hugging Face, `sayakaaiart/gnm-v4-lite`) was tried and left: the same landmark model in another
    format, slower here on the processor (1002 ms against 750), with a larger runtime. Its half-precision file needs a
    card with f16, which nothing here has.
  - LiteRT.js loads its runtime with `importScripts`, which a module worker does not have: `start()` defines it.
  - Meta's Spark, and Sparkle (the recovered Spark AR editor): Sparkle has no licence and carries Meta's own files, so
    nothing was taken from it. The landmark model and head are Google's (Apache 2.0).

- **Family eye** (Dec 2026): the animated JAS.BLACK eye in its key tile (34 px, eye 25 px; 32 / 24 on phones) is the last key on the right of the top bar. It opens the family menu: Updates sign-up (POSTs to `https://jas.black/subscribe.php` with `from=mask`, then Kit from the browser), Ko-fi, jas.black. Top-bar keys are 34 px with 10 px type, and the fullscreen and theme icons are the shared SVGs. An iOS-only script after the viewport meta stops focus zoom on inputs. Typing in the menu never reaches the shortcuts (the wrap stops key events).
