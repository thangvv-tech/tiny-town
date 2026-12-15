# Characters and animation

## Rig family

`kenney-mini-7`: Kenney Mini Characters, 7 joints `root, leg-left, leg-right, torso, arm-left, arm-right, head`,
all rest rotations identity. `pnpm assets:report` compares every skinned asset against `character-male-a`
(joint names/order + inverse bind matrices, tolerance 0.005 rig units, observed max delta 0.0013) and writes
`skeleton.rigFamily`. Reference rig and tolerance are declared in `configs/assets/rigs.json`; generator selects `rigFamily` from `configs/characters/appearance.json`, not from engine constants.

Normalization is non-destructive for skinned assets: a `asset_root` node scales the hierarchy (x1.9), vertex
data, weights, inverse bind matrices and clips are untouched, and meshopt compression is applied without
quantization.

## Modularity (Phase 1 limitation)

The pack bakes face + hair into `head-mesh` and clothes + shoes into `body-mesh`, both textured from one shared
palette atlas. So the generator combines what can be combined reliably:

| `CharacterAppearance` field | Meaning                                                                                                               |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `bodyId`                    | character whose skeleton, clips and `body-mesh` are used (clothes, shoes)                                             |
| `headId`                    | character whose `head-mesh` geometry replaces the body's head (face, hair). Joint lists are re-checked at build time. |
| `bodyTint`, `headTint`      | color multiplied into the material (soft tints; guard = navy)                                                         |
| `accessoryIds`              | glasses / sunglasses / mask / hearing aid, attached to the `head` joint                                               |
| `role`                      | resident, guard, visitor                                                                                              |

Not possible with this pack without new art: independent hair, top, bottom, shoe meshes and free skin/hair colors
(the atlas mixes skin and hair texels; a material tint changes both). These need either a modular pack on its own
rig (e.g. Quaternius Ultimate Modular Characters, pending manual download) or a texture-recolor pass.

Determinism: `generateAppearance(seed, registry, role, appearanceConfig)` seeds a PRNG with the seed plus a hash of config and character pool (ids + versions). Same seed + same config + same pool => same appearance; `restoreAppearance(json, registry, appearanceConfig)` re-validates saved JSON against the registry and selected rig.

Accessories: Kenney accessories are authored at the head joint origin. Renderer uses `mesh.body`, `mesh.head`, `mesh.headBone`, `mesh.faceSocket` and `animations` from `configs/characters/appearance.json`. Current measured socket: y=0.105, z=0.19 rig units. To change rig, configure these names and socket for the new verified asset; clip aliases remain generic fallback rules.

## Animation coverage (verified from the downloaded clips)

| Canonical                               | Clip                                                            | Quality                                                                                |
| --------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| idle                                    | idle                                                            | exact                                                                                  |
| walk                                    | walk                                                            | exact                                                                                  |
| run                                     | sprint                                                          | exact                                                                                  |
| sit                                     | sit (floor-sit pose; seat height handled by interaction points) | exact                                                                                  |
| pickup                                  | pick-up                                                         | exact                                                                                  |
| carry                                   | holding-both                                                    | exact                                                                                  |
| interact                                | interact-right                                                  | exact                                                                                  |
| wave                                    | `authored:wave` (authored in code, arm-right over idle)         | authored                                                                               |
| talk                                    | `authored:talk` (authored) / emote-yes                          | approximate                                                                            |
| eat, drink                              | holding-right                                                   | approximate                                                                            |
| surprised                               | emote-no                                                        | approximate                                                                            |
| stand, sleep, wake, dance, clap, scared | none                                                            | missing -> fallback chain (`stand -> idle`, `sleep -> sit`, `dance/clap -> wave`, ...) |

Sleep in the demo: no lying clip exists, so the renderer lays the character down procedurally (rotate -90 deg about X,
idle at 0.25x) on beds. This is a render-side pose, not a clip, and is labelled as such.

`AnimationController` (packages/character-engine/src/three/animationController.ts): one mixer per character,
canonical `play()` with crossfade + loop control + speed, fallback resolution, `finished`/`loop` events, root-motion
detection with in-place conversion, and `dispose()` that stops actions and uncaches clips/root.
