// What the masks and the stage share for the glow. The stage renders the scene a second time for the glow, with
// only what shines left in it; `GLOW_PASS` is 1 during that render, and the masks' own shaders read it.
//
// An object takes part in the glow pass in one of two ways:
//   userData.glowSelf = true      its own material draws its glow when GLOW_PASS is 1 (the tentacles)
//   userData.glowMaterial = m     it is drawn with `m` instead (an eye ring: a plain colour, brighter than 1)
// Everything else is drawn black, so it still hides the glow of what is behind it.
export const GLOW_PASS = { value: 0 };
