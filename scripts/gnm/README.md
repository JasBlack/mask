# The GNM head in this tool

The Second Skin mask (`src/masks/skin.js`) is Google's GNM head, a head with eyes, teeth and a tongue that can take
any face's shape and 68 named expressions (https://github.com/google/GNM, Apache 2.0; the weights are `google/gnm-v4`
on Hugging Face). `scripts/make-head.mjs` cuts it down to the 4 MB `public/models/gnm-head.bin`.

`points.json` is what ties that head to the tracker. It was made once, by hand-run scripts, and is not made again by
`npm install`:

- `align`: GNM's space (metres) into the tool's head space (cm, MediaPipe's canonical face).
- `points`: where 429 of MediaPipe's 468 face points sit on the GNM head, each as a triangle's three vertices and
  their weights. This is what lets the head be pulled onto the face points of a frame (`src/masks/skinFit.js`).
- `face`: the vertices that lie inside the tracker's own outline of the face. The mask is whole over these and thins
  out round them.

## How it was made

GNM comes with its own landmark model (GLR: 729 points with a known vertex each; the small one is a 33 MB TFLite
file). It runs in a browser with LiteRT.js, but slowly on a processor (about 275 ms a frame on one thread here,
MediaPipe 28), so until 0.10.0 it was not part of the tool. It was used once, as the teacher (since then it is also
what the `close` engine follows heads with, see below):

1. Both trackers were run on the same pictures in a page (GLR through LiteRT.js, MediaPipe as the tool runs it):
   GNM's two demonstration clips (240 frames of expressions, 240 of a head turning through both profiles), two
   stills, and 22 pictures of other faces.
2. `fit-all.py` (with `gnmfit.py`) fitted the full GNM head to GLR's points in every frame: pose, one face shape
   per person, expression. Median distance left over: 1.65 px on the expressions clip, 1.08 px on the turning one.
3. `correspond.py` dropped each MediaPipe point of each near-frontal frame onto that fitted surface and took the
   place it lands most often. 467 of 468 found a place (median scatter 1.35 mm; the two people disagree by 1.4 mm).
   38 wander more than 4 mm (the face outline and the jaw's edge, which MediaPipe draws on the silhouette) and are
   left out, which leaves 429. The inner lip points were taken from open-mouth frames only: with the mouth shut
   half of the upper lip's points landed on the lower lip.
4. The alignment is a least-squares fit of those places to the same points on MediaPipe's canonical face.
5. `region.mjs` ran the tool's own fit over all 263 frames and noted, for every skin vertex facing the camera,
   whether it was inside the tracker's outline of the face. `face` is every vertex that was, in more than a
   twentieth of the frames in which it faced the camera.

## What was measured

How close the head lies to the face, judged by something the fit does not use: where GLR sees its 663 face points.
"Before" is the head placed as every other mask is (the tracker's pose, an average face, the 52 scores); "after" is
the same head pulled onto the frame's face points by `skinFit.js` (`check-fit.mjs`, the tool's own code in Node):

| | before | after |
|---|---|---|
| expressions clip | 2.5 mm | 1.6 mm |
| turning clip | 4.5 mm | 1.8 mm |
| ... turned 55 degrees and more (the Python trial) | 9.0 mm | 3.4 mm |
| two stills | 5.4 mm | 2.3 mm |
| 20 faces it had never seen, one picture each | 2.8 mm | 1.6 mm (closer on 19) |

The fit takes about 2.6 ms a frame in Node. The number of face shape directions (16, 24, 40, 60) made no real
difference, so 24 are kept.

## What this does not tell

The table was made from two people. The 20 other faces say it carries over, one picture each; nothing here says how
it does on a face with a beard, glasses, a child's face, or strong make-up. GLR is a model too: "1.6 mm" is the
distance to where GLR thinks the face is.

## The landmark model in the tool (0.10.0)

The `close` engine runs GLR small in the browser (`src/tracking/landmarks.worker.js`).

- **`glr-webgpu.json`**: the difference between Google's file and the one the tool ships. Through WebGPU, LiteRT.js
  2.6 got a matrix product with its first input flipped wrong (`BATCH_MATMUL` with `adjX`), and the model has four:
  the points were 100 px off and more in a square of 448. (Seen on Chromium's software WebGPU, the only one there was
  to try; whether a real card does the same is not known, and the rewritten steps are right on either.) `made-with/glr-webgpu.py` puts the four another way; then
  WebGPU and the processor agree to 0.007 px, and the processor's answers are what they were. `fetch-assets.mjs`
  applies the difference and checks both files by their sha256.
- **`src/tracking/selftest/`**: a picture of the tool's own head (nobody's face) and the right answers, made by
  `made-with/close-selftest.mjs`. The page tries a graphics card on it before trusting it.
- **`src/tracking/closePoints.js`**: which of the 729 points the head is fitted to, and where the 39 MediaPipe
  points without a place in `points.json` sit on it. Made by `made-with/close-points.mjs`.

## The scripts

`made-with/` holds the scripts as they were run, for whoever makes the table again. They read files that are not in
the repository: the two models' answers on the pictures, saved as JSON by a small page that ran both, and GNM's
`.npz` files and GLR's `metadata.json`.
