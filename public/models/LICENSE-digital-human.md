# Digital Human Assets Attribution

- **Base Humanoid Meshes, Formal Attire, Hair, Eyebrows, Eyes, Facial Blendshapes, Skin Textures**:
  Derived from the MakeHuman Community CC0 asset library via [ffunch/vrm-avatar-maker](https://github.com/ffunch/vrm-avatar-maker) (CC0 1.0 Universal Public Domain Dedication).
- **Locomotion & Idle Motion-Capture Clips** (`walk_male`, `walk_female`, `idle_male`, `idle_female`, `strafe_left`, `strafe_right`):
  Derived from [readyplayerme/animation-library](https://github.com/readyplayerme/animation-library) (retargeted to VRM 1.0 `VRMC_vrm_animation` format).
- **Compiled Assets**:
  - `public/models/player-humanoid.glb`
  - `public/models/referee-female.glb`
  - `public/models/animations/humanoid-clips.vrma`
- **Reproducible Compiler**:
  Run `node tools/build-digital-human-assets.mjs` to regenerate all assets deterministically.
