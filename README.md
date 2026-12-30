# Mask

Cover yourself in any video or live feed with a tracked 3D mask or a whole character, so you can publish real
footage without showing who you are. It runs entirely in the browser: the video never leaves your computer.

One of the JAS.BLACK tools, at [mask.jas.black](https://mask.jas.black).

## Use it

Everything is on one screen: what goes in and out on the left, the picture in the middle, the fine controls on
the right.

On the left:

- **Source.** `open video`, or drop a video anywhere on the page, or start the `camera`. `mirror` flips the
  picture left to right (on for a camera, off for a video).
- **Character.** Pick one, and `head` (a mask on the head) or `whole body` (a figure from head to foot, strung
  between your own joints so it has your height and reach). Drop a `.glb` on the page to add your own: a head
  model becomes a mask; a rigged character (Mixamo, VRM, Ready Player Me, and most humanoid skeletons) moves with
  your whole body (Meshy's auto-rigged "biped" files included). Your own characters are remembered in this
  browser. `show character` off leaves only the cover. The `scribble` takes a colour (the swatches under
  the characters, or `+` for any colour) and has a choice for the `eyes and mouth`: `cut out` (holes, so your own
  eyes and mouth show), `drawn` (cartoon ones that move with yours) or `none`. The `second skin` lies on your own
  face like a skin of one colour (see "How the second skin lies on your face" below); it takes a colour too, and
  its eyes and mouth are `cut out` or `drawn` (its own eyes and teeth). It fetches its head (4 MB) the first time
  it is chosen. It covers your face only, so it has keys for the rest of your head, `hair and beard`: `bare` (left
  as they are), `flat` (hair, beard, scalp and ears painted in the mask's colour), `smooth` (the same, rounded and
  lit like the mask, so the head reads as one piece) or `dyed` (hair and beard kept, in the mask's colour; scalp
  and ears painted). `tentacle beard` hangs a beard of tentacles from its jaw: they swing with your head and
  wiggle as you talk.
- **Hands in front.** A mask is drawn over the picture, so a hand raised before your face goes under it. With
  `hands in front` on, your real hands are found in every frame and drawn again over the mask, so they pass in
  front of it. It works for a mask on the head, over the real picture and as a `layer` (there the hand's place is
  left in the screen's colour, so the hand of the video underneath shows). It is off unless you turn it on, and
  fetches a hand tracker (8 MB) the first time. Where it finds a hand, the real picture is shown: read "How hands
  come in front" below before you rely on it.
- **Scene.** `camera` keeps the real picture, with the character over you. `stage` puts the character in a
  simulated place (`void`, `studio`, `dusk`), and nothing of the real picture is shown. Drop a 360 picture (2:1)
  on the page to stand in that instead. `layer` shows only the character, exactly where it sits in the picture,
  on a flat `green`, `blue` or `pink`. `export video` then saves two files: `name-layer.mp4`, the character
  alone, and `name-underneath.mp4`, your real video with nothing hidden, written again so the two match frame
  for frame (same size, same constant frame rate, upright) whatever your camera recorded. Put the layer over the
  other in an editor and key the colour out. The sound is on the real video and not on the layer, so it does not
  play twice. `also the video underneath` off saves the layer alone, with the sound in it. If your browser keeps
  only one of the two files, `save layer again` and `save video again` hand each over once more. With the
  scribble's eyes and mouth `cut out`, the holes are left empty, so your own show through. A layer hides nothing
  by itself: where the mask loses your head, the video underneath shows your face.
- **Cover.** What hides the real person under the character: `pixels`, `erase`, `paint`, `blur` or `none`. It
  covers all of a head: hair, beard, a bald scalp, ears, the back of the head in profile. In whole-body mode it
  covers the whole person. `erase` paints in the place as it looks with nobody there, learned as the video runs,
  so it needs a camera that stays put. `hide picture if a head is lost` hides everything whenever a head that was
  just there cannot be found. The scribble and the second skin hide the face by themselves and keep their own
  choice of cover, `none` unless you pick one: your hair and neck stay in the picture (for the second skin, see
  its `hair and beard` keys). (The second skin can only lie on a face that is being read: while yours is not, your
  head is covered in pixels under it.)
- **Save.** `export video` writes the file again with the character on every frame and carries the sound over
  (turn `keep sound` off if your voice matters). `record` saves the picture as you see it while it plays, with
  the video's sound if `keep sound` is on; a camera recording has no sound (the microphone is never asked for).
  Both write MP4 (H.264) at a constant frame rate: export the same as the video that went in, record 30.

On the right:

- **Fit.** Size, place, turn and stretch of a head mask, remembered per mask. Right-click a slider to put it
  back. `fit by points` shows three pins where your own eyes and mouth sit behind the mask; drag each onto that
  part of the mask and it is resized and moved to match. `head outline` draws a wire head, to see whether the mask
  encloses it. The second skin places itself on your face; the sliders move it away from there.
- **Body.** How thick the whole-body figure is, or how big a rigged character is.
- **Tracking.** How far the cover reaches, how many people to cover (four unless you choose), the tracking
  engine (see below), and the tracking points. Under them, while a source runs, a line says how long a frame takes
  on your computer and where the time goes (finding the face, hair labels, hands, the mask, the hair paint, the
  picture): above about 33 ms a frame a camera's 30 pictures a second are not all shown.
- **Picture.** A look for the whole picture, and `glow`: how brightly the character shines and how far its light
  spills (0 turns it off).

The lights by the title: `live` is a source running; `lock` is green while the face is tracked and violet while
the mask is following the head from the body (in profile, or turned away); `rec` is recording. The green line
under the picture says the same in words.

Keys: `Space` pause, `E` export, `R` record, `B` whole body, `V` stage, then layer, `M` mirror, `F` full screen. `guide` in
the top bar is the short version of this section; the key beside it switches light and dark.

## Three tracking engines

`close` is the one the tool starts with on a computer with a graphics card (WebGPU: Chrome, Edge, Safari 26).
MediaPipe finds the faces, and from there Google's own head landmark model follows each head: 729 points in every
frame, each fixed to one place on a 3D head, which is fitted to them. The square of picture it reads is cut out round
where your head was a moment ago, so it does not have to find a face again and again: turned to profile, looking
down, half out of the picture or behind a hand, the head stays locked where the other two let go. Every mask gets
that steadier place and turn, and the second skin its shape and expression too. On 16 test clips the face was lost in
5 frames of 2,054, against 190 with MediaPipe, and a mask slid about half as far on the skin (the second skin, which
already lay closer, a quarter less). It is a 48 MB download, once; MediaPipe follows while it loads. If your graphics card needs more than
45 ms for it, or there is none, the camera and playing videos stay with MediaPipe, and `close` is used for paused
frames and exports, where it may take its time (about a second a frame without a graphics card). The line under the
keys says which of the two it is. The graphics card is tried on a picture with known answers first, and not used if it
gets them wrong.

`mediapipe` is a face mesh (478 points and 52 expressions), a separate body
tracker, and a closer look at small faces. It is small (about 30 MB) and quick, also without a graphics card. Its
weak point is the turn to profile: the face mesh gives up at about 60 degrees, the body tracker takes over, and the
hand-over between two trackers is where it can jump.

`rtmw3d` is one model for the whole person. A person detector (RTMDet) finds everybody in the picture, facing the
camera or not, and RTMW3D reads 133 points from each: body, feet, 68 face points and both hands, with depth. Face
and body come from the same look at the same person, so there is no hand-over and nobody is counted twice, and
the face points are still placed in profile, where the head stays locked. The head's turn and place are fitted to
the face points; expressions are read from their shape (eyes, brows, mouth), rougher than MediaPipe's. It is a 235
MB download the first time it is chosen (the browser keeps it), and it wants a graphics card through WebGPU
(Chrome, Edge; Safari 26): on the processor alone it manages about one frame every two seconds. The segmenter
that finds hair and skin for the cover is MediaPipe's in all three.

Switch between them under Tracking and compare on the same video; the choice is remembered.

## How the cover finds a whole head

A face tracker only knows a face: hair, a beard, a bald scalp and the back of the head are not part of it. So
the cover is three things at once, and each covers what the others miss:

1. **Every pixel labelled hair or face skin.** A segmentation model labels each pixel of the picture as hair,
   face skin, body skin, clothes or background. The cover takes all the hair and face skin, and the skin touching
   them, then widens it a little. This is not tied to the tracked people: anyone whose hair or face it sees is
   covered. In whole-body mode it takes every pixel of a person.
2. **A solid head where the tracked head is.** A skull and jaw in 3D, turned and placed as the head is, and drawn
   where they fall in the picture. It covers a head the model mislabels, and the back of the head in profile.
3. **The face and the body's limbs**, outlined from the tracker's own points.

## How hands come in front

A camera does not say what is in front of what. With `hands in front` on, the tool works it out from two things
that do not depend on each other, and both have to agree before a pixel of the real picture is put back, because
a mistake here shows what the mask is there to hide.

1. **A hand tracker** gives 21 points for each hand: where it is, how the fingers lie, and from its size roughly
   how far away it is.
2. **The segmentation model looks again, at a close-up** of the hand and the face behind it, and labels every
   pixel there: body skin (a hand is that), face skin, hair, clothes. On the whole picture a hand is too small for
   it, and the gaps between fingers are lost.

A hand is shown where the points say hand and the labels say body skin, so the edge is the real edge of the hand
and the mask shows between spread fingers. A finger is never taken wider than a finger is: the labels round off
the gaps between fingers, and what is in a gap is your face. Inside the outline of a face, nothing the labels
call face, hair or background is ever shown. Three checks sit on top:

- If the labels see hardly any body skin where the points say there is a hand, nothing is shown: that is a face.
- If the labels cannot tell this hand from the face (they call the face beside it body skin as well), the hand is
  drawn by its shape alone, no wider than a hand is.
- A hand much further from the camera than the head it crosses is somebody's at the back, and stays behind.

The forearm is a strip from the wrist where the labels say skin or sleeve (and, away from the face, where they
say nothing: a sleeve they do not know), fading out up the arm, because where it ends is a guess. Nothing is remembered between frames: the cut-out is made from the frame it is drawn on, so
it cannot lag behind the hand.

What it does not do: things held in the hand (a cup, a phone) stay behind the mask, and so do gloves. A hand that
the tracker misses for a frame is behind the mask for that frame.

## Why the mask does not flicker off

Filter apps lose the face when you turn, and for the frames it takes to find you again the mask is gone. Five
things prevent that here.

1. **A frame is never shown before its mask.** Each video frame is copied once. The tracker reads that copy and
   the picture is composed from that same copy. If tracking is slow the picture is late, but it is never a frame
   ahead of its mask. Export goes further: it decodes the file one frame at a time and waits for each, so a slow
   computer only makes the export take longer.
2. **A second tracker takes over when the face cannot be read.** In profile or turned away there is no face mesh
   to find. The body-pose tracker still knows where the nose, ears and shoulders are, and the mask follows those
   (the `lock` light turns violet).
3. **Small faces are looked at again, enlarged.** The face tracker cannot see a face much smaller than a fifth
   of the frame. For every head it has not locked, the app crops in on that head and runs the face mesh on the
   enlarged crop, so a face across a room still gets a full lock, with expression.
4. **Losing track is not a reason to remove a mask.** With no evidence at all the mask coasts briefly on its last
   velocity and then stays where it was. A head is let go when it was last seen leaving the picture, or when the
   body tracker reports the picture empty of people; otherwise it is kept.
5. **When it is blind, it hides everything.** With `hide picture if a head is lost` on (the default), any
   frame in which a head that was just there cannot be located is pixelated from edge to edge, and it stays that
   way for as long as anybody is still in the picture, because "not detected" is not "not there". With it off,
   a lost head keeps its mask and a widening patch for 1.5 s and is then let go.

The masks are also closed shells larger than a real head, so there is no angle from which the wearer shows past
the edge.

### What it cannot promise

- A face that has never been detected cannot be covered. Someone only a few pixels tall in the distance, entering
  at the very edge of the frame, or in near darkness may be visible for the frames before either tracker picks
  them up. In testing, people walking in from the far end of a corridor were uncovered until their heads were
  about 10 pixels across.
- More than one person works best when faces are visible: the body tracker tends to follow one body at a time,
  so two people who both turn away at once will often trip the whole-picture hide.
- Someone blurred by fast movement right at the edge of the frame can be missed by all three covers for a few
  frames. With `hide picture if a head is lost` on, those frames are hidden whole; with it off, they may show.
- In full profile the face tracker reports the head turned only about 60 degrees, so a head mask looks three
  quarters on. The cover still takes the whole head.
- `hands in front` shows the real picture wherever it finds a hand before the mask, and its outline of the hand
  is not exact. On the one clip it has been measured on (a cut-out hand laid over a talking head, not a real
  recording of hands) slivers of the real face showed beside the hand and in the gaps between spread fingers:
  0.4% of the face on average, 1.5% in the worst frame, and about a tenth of the hand and sleeve stayed behind
  the mask. With no hand before the face it showed nothing. Leave it off when nothing of you may show.
- It hides the head. Voice, body, clothes, tattoos, the room and the file's metadata still identify people. Turn
  `keep sound` off if your voice matters.
- **Watch every export through once before publishing it.** The note under Save says after an export on how
  many frames the mask fell back to body tracking or the picture was hidden; those are the places to look.

## Making masks

A mask is a 3D model of a head in `.glb` format. Three levels, each building on the last:

| | What you make | What you get |
|---|---|---|
| 1 | A head model, closed, a little larger than a real head | Follows the head at every angle. Enough to hide a face. |
| 2 | The same, with shape keys named like Apple's ARKit face shapes | It blinks, talks and frowns with you. |
| 3 | The same, with an idle animation in the file | Hair, tentacles and so on move on their own (the first animation in the file loops). |

A flat picture wrapped onto the face (the classic "face paint" filter) is deliberately not offered: it keeps the
shape of your face and disappears in profile, so it does not hide anyone. The Second Skin is the nearest thing
here. It stays on in profile and covers the skin, but it keeps the shape of your face on purpose: read its section
below before you use it to hide who you are.

### From a character sheet to a mask

1. **Head-only views.** Image-to-3D tools want the head large and square-on: front, side and back, neutral
   expression, plain background, at least 1024 px. A full-body turnaround leaves the head too small. An image-edit
   model can produce these from one good render of the head.
2. **Image to 3D.** Hunyuan3D, Tripo, Meshy and Rodin all take one or several views and return a textured mesh.
3. **Clean up in Blender.**
   - Keep the head (and beard, horns, hair); cut below the chin. Close any holes: what is open shows the wearer.
   - Face it down the +Y axis in Blender's front view (so it faces +Z in the exported glTF), upright.
   - Aim for under 100,000 triangles and 2K textures; it is drawn every frame.
   - Size does not matter: on import the model is scaled to head size, and Fit does the rest.
4. **Expressions (optional).** Add shape keys with these exact names; the tracker reports the same 52 and any
   that are missing are simply not animated. The ones that carry most of a performance:
   `eyeBlinkLeft`, `eyeBlinkRight`, `jawOpen`, `browDownLeft`, `browDownRight`, `browInnerUp`,
   `browOuterUpLeft`, `browOuterUpRight`, `mouthSmileLeft`, `mouthSmileRight`, `mouthFunnel`, `mouthPucker`,
   `eyeSquintLeft`, `eyeSquintRight`, `eyeWideLeft`, `eyeWideRight`.
   Left and right are the wearer's. `eyeBlink_L`, `EyeBlinkLeft` and `blendShape1.eyeBlink_L` are all understood.
   An expression sheet is the sculpting reference: each drawn expression is a mix of a few of these shapes.
5. **Export** as glTF Binary (`.glb`) with shape keys included, and drop the file on the page.

### Built-in masks

They are generated in code (`src/masks/`), in the same head space an imported model lands in, and are the place
to look for how a mask is driven by expression.

- **Living Satyr** (`living.js`): the character in the owner's picture, alive. Small black eyes bulging from the
  sides of the face, almost no nose, thin pale lips that take the shape of your words, painted pastel cheeks.
  Pearly tentacles grow from beside the nose, fan out past the mouth and snake round the sides of the head; a pile
  of thick charcoal tentacles for hair, horns arching out of it, a long dark curly beard with bright stripes. Every
  tentacle swings and lags when you move your head, writhes on its own, and has light running down it, faster and
  brighter while you talk. The beard hangs from the jaw, so it moves when you speak.
- **Scribble** (`scribble.js`): the face scribbled out with a marker, in a colour you choose. Not 3D: it is drawn
  flat over the picture, over the outline of the face as the head turns (a profile is covered too). A ground of
  dark ink is the one solid shape, and it is what guarantees nothing of the face shows; everything seen on it is
  strokes, a hand's zigzag with turns that poke out past the edge, and loops going round and round. It is one
  drawing per head, nudged eight times a second like hand-drawn animation. The eyes and the mouth are `cut out`
  (holes with a drawn rim, placed on your own eyes and mouth from the face points of that very frame; they close
  whenever your face cannot be read, so nothing is ever shown by guesswork; the mouth's hole keeps the size of your
  mouth at its widest for a moment, so it does not pump with every word), `drawn` (eyes that blink and look
  where yours do, brows, and a mouth drawn from the outline of your own lips in that frame, made larger: it opens,
  closes and rounds with the words, with teeth and a tongue when it is wide) or left out. **Cut out shows your real eyes and
  mouth**: people who know you may recognise you by them. Drawn and none show nothing of the face.
- **Second Skin** (`skin.js`): a skin of one colour that lies on your own face. See the next section.
- **Iridescent Satyr** (`satyr.js`): the first procedural stand-in for the character sheet, everything still.
- **Chrome Helm** (`helm.js`): the simplest closed cover.
- **Paper Bag** (`bag.js`): a drawn face that blinks and talks.

### How the second skin lies on your face

Every other mask is a model of a head placed where the tracker says your head is, and made large enough to
contain it. The Second Skin is a model of *a face* that is given the shape of *your* face and laid on it, so its
lips are where your lips are, its brows where your brows are, and its jaw opens with yours. It is the test of how
close a mask can sit, and the base closer masks can be made on.

- **The head** is Google's GNM (Apache 2.0): a head with eyes, teeth and a tongue that can take any face's
  proportions (24 directions of face shape are used here) and 68 expressions. It comes as bare geometry; here it
  is one colour with a soft shine. `scripts/make-head.mjs` cuts it from 34 MB to the 4 MB the mask fetches.
- **The fit** (`src/masks/skinFit.js`). With the `close` engine 488 of its 729 points are places on this very head,
  and it is fitted to those (`src/masks/closeFit.js`); what is left over, a millimetre or so, is taken up by the skin
  round each point, and lips that meet are closed. With `mediapipe` the tracker reports 478 points on your face in
  every frame. 429 of them have a known place on this head, so in every frame the head is turned, shaped and given an expression until
  those places fall on the points. Your face's shape is gathered over the first seconds and then kept. No extra
  model runs; it costs a few milliseconds a frame.
- **How close.** Judged by a second landmark model that the fit never sees: on 20 faces it had never seen the
  surface lies 1.6 mm from the face (median), against 2.8 mm for the same head placed the way the other masks are;
  on a head turning through both profiles 1.8 mm against 4.5.
- **The mask is the face, not the head.** It is whole over the face and thins out to nothing round it: the skull
  would sit inside your hair, and nothing follows ears or a neck. The model's ears are no part of it (in 0.8.0 their
  fronts were, and on a real camera they stood off beside the head as two see-through fins).
- **Its eyes are as open as yours.** The skin lies 2 mm off the fitted face, as a real mask would, but not at the
  lids and the lips: their edges are the openings, and a thick edge closes them. (Until 0.9.1 it was thick
  everywhere, and the eyes were drawn a quarter to a third less open than the wearer's: squinting, on everybody.)
  Each eyeball is turned until its pupil lies on your own, by the tracker's iris points: looking down at a screen
  from above the camera, the lids come down and the eye has to follow them all the way.
- **Hair and beard** (`Cover.skin` in `src/render/cover.js`). A long beard, a bald scalp and ears are not face, so
  the bare mask leaves them in the picture. The picture's own labels (hair, face skin, body skin, from the
  segmenter that also serves the covers) say where the rest of your head is: whatever hangs together with your
  face, within reach of your head, holes filled. They are made of a close-up of your head, not of the whole picture,
  so the edge follows a big beard and the neck under it stays out. `flat` paints that in the mask's colour. `smooth`
  paints it rounded: the shape is treated as a cushion and lit from the upper left like the mask, so head and mask
  read as one piece. `dyed` paints skin (scalp, ears) and shows your real hair and beard in the mask's colour,
  strands and all (what is below your mouth and outside the face counts as beard, whatever the labels call it). The fill is a flat shape in the picture, not a 3D head: it has no depth, and its
  edge is the segmenter's, soft and a little rounded. It costs about 8 ms a frame on a processor (20 for `dyed`).
  As a layer it is part of the layer. On a stage there is nothing real to paint, so the keys are off.
  While a camera or a video plays, the labels for it are made on a thread of their own and the picture does not
  wait for them: a frame is painted with the newest labels there are, a frame or two old, moved to where your head
  is now. (Labelling is the slowest thing the tracker does; waiting for it on every frame halved the frame rate.)
  The mask itself and the outline of your face are always of the frame shown. A frame you step to, and every frame
  of an export, is labelled for itself. On a computer where the labels take longer than a third of a second to
  come back, they are made the old way.
- **Tentacle beard.** Thirty tentacles in three rows along the mask's own jaw line, in the mask's colour, each
  riding on its own point of the jaw: they follow the chin as your mouth opens, swing and lag as the head moves,
  and writhe more while you talk (`src/masks/tentacles.js`, the same as the Living Satyr's). They hang in front
  of a real beard but do not hide all of it by themselves: use them with `flat`, `smooth` or `dyed`. Their light
  travels down them in the picture; they have no halo (the `glow` slider's second render is not run for them).
- **Eyes and mouth.** `drawn`: the head's own eyes (they look where yours look), teeth and tongue. `cut out`:
  holes, and your own eyes and mouth show through them. The holes are the model's own lids and lips, which lie on
  yours. They close whenever your face cannot be read.
- **What it hides, and what it does not.** It covers your skin: with `drawn` and no cover under it, nothing of
  the face showed in any of 240 frames of pulled faces. On 240 frames of a head turning through both profiles, a
  speck at the tip of the chin showed in 6, all near full profile (under 1% of the face's outline); there the
  lashes of the far eye can stand out past the mask's edge too. With `smooth` or `dyed` under it nothing showed
  in any of those frames. (With the `close` engine, every second frame of the same clip: the edge of an earlobe in 2 of
  120, nothing at the chin. On ten people with beards or a big build, with a `hair and beard` look on: nothing in any of
  400 frames.) It does **not** hide the shape of your face, which is the point of it: your profile, your jaw and your proportions
  are all still there, in one colour, and people who know you may recognise them. With `cut out` your real eyes
  and mouth are in the picture as well. `dyed` keeps your hair and beard as they are, only coloured: they can be
  recognised too. To hide who you are, use a mask that contains the head, or put a cover under this one.
- **When your face cannot be read** (turned away, too far off, the `rtmw3d` engine, which has no such points) it
  cannot lie on anything: it follows the head like any other mask, and your head is covered in pixels under it.
- **Head only.** `whole body` is off while it is chosen: the figure's neck would come through a mask this close.

### How the lips follow your words

The face tracker reads how your mouth is shaped, not only how far it is open: the jaw, the lips rounded for "oo",
stretched for "ee", pressed shut for "m", "b" and "p", the lower lip rolled in for "f" and "v", the corners up or
down, the mouth pulled to one side. The Living Satyr's lips (`src/masks/lips.js`) are rebuilt from those readings
on every frame, so they make the shape of the sound rather than flapping. Normal speech barely opens the jaw, so the
opening is scaled up enough to read. With the `rtmw3d` engine only the jaw, smile and pucker are read, so the lips
are simpler there.

### How the living tentacles work

`src/masks/tentacles.js` can give any mask living tentacles, from a list of resting shapes (where each grows from,
how it curls, its thickness, colours, glow, suckers, how stiff and heavy it is).

- **On the processor**, each tentacle is 12 points with a little physics: the first two ride on the head, the rest
  have weight, keep their length, are pulled back toward their resting shape (firmly at the root, hardly at the
  tip) and are kept out of the head. Waves of writhing are added on top, stronger while the head moves.
- **On the graphics card**, one shader builds every tentacle from those points each frame: a smooth tube that
  swells as a pulse of light passes, a neon stripe down one side, and rows of suckers.
- **The glow** (`src/render/bloom.js`) draws the scene a second time with only what shines, blurs it at five sizes
  and adds it over the picture. Everything else is drawn black in that pass, so a tentacle in front still hides the
  light behind it, and the real background never blooms.

## Run it yourself

```bash
npm install
```

```bash
npm run dev
```

Then open `http://localhost:5420` in Chrome or Edge. `npm install` also copies the tracker's runtime out of
`node_modules` and downloads its model files into `public/`, once: MediaPipe's three (about 30 MB), the
`close` engine's (33 MB, and its runtime from `node_modules`) and the `rtmw3d` engine's two (about 235 MB). `npm run build` writes the
static site to `dist/`. The camera needs `https://` or `localhost`.

## Publish it

It is a static site with no server side. Published, it still does all its work in the visitor's browser: the
page, the tracker and the models are downloaded once (about 31 MB compressed, then kept on the device; another 48 MB for
the `close` engine where there is a graphics card, 235 MB for `rtmw3d` and 4 MB for the second skin's head, each only
if it is chosen), and no video goes back. You can open a video or start the camera
straight away; the picture stays hidden until the tracker is ready.

Every push to `main` is built and published by `.github/workflows/pages.yml`. The repository needs, once:

1. Settings, Pages, Source "GitHub Actions". Custom domain `mask.jas.black`, and once the certificate is issued,
   Enforce HTTPS (the camera needs it).
2. At the DNS host for `jas.black`: a `CNAME` record for `mask` pointing at `jasblack.github.io`.

For the card on jas.black, `design/` has the 1920 x 1008 card, the picture on it, a short loop of the mask
turning, and the entry for the card generator.

`CLAUDE.md` has the rest: the stack, where everything is, the tests, what is and is not verified.

MIT licence with the Commons Clause (see `LICENSE`): free to use, including on commercial work, but not to be sold or built into a paid product. Fonts: Archivo and IBM Plex Mono, SIL Open Font License (`public/LICENSES/`). The `rtmw3d` engine's
models are OpenMMLab's RTMDet and RTMW3D (Apache-2.0), as ONNX exports by bukuroo and RabbitDaisuke on Hugging
Face; they run on ONNX Runtime Web (MIT). The Second Skin's head is made from Google's GNM head model (Apache-2.0,
`public/LICENSES/Apache-2.0-GNM.txt`, which also says what was changed). The `close` engine is Google's GLR landmark
model on LiteRT.js (both Apache-2.0, `public/LICENSES/Apache-2.0-GLR-LiteRT.txt`).
