# Building the models

`public/models/bike`, `people` and `traffic` are made here out of downloads.
Nothing in them is edited by hand, so to change one, change the script and run

    node tools/models/build.mjs <folder of downloads> [detail|bike|cars|rider|crowd ...]

The folder holds each Sketchfab download as `<uid>.glb`; the uids are at the top
of `bike.mjs`, `rider.mjs` and `cars.mjs`, and each one's page is
`https://sketchfab.com/3d-models/<uid>`. The crowd also needs the Rocketbox
avatars and their animations, as `crowd.mjs` says.

What every model goes through, in `lib/`:

- **One set of pictures.** All of a model's materials are packed into one atlas,
  so it draws in one go. The red channel of the roughness picture says what is
  paint, and the paint is stored grey: the game tints it.
- **What cannot be seen is thrown away.** The downloads have engines and inner
  doors. The model is drawn from a hundred sides and only the triangles that turn
  up are kept, before it is thinned to its budget.
- **Metres, on the road, facing -Z.** Vehicles are fitted to the boxes the
  simulation hits them by.
- **Wear goes where it would be.** `lib/survey.mjs` finds where on the finished
  thing each pixel of its picture is, so that scuffs can go on knees and heat
  colours along an exhaust. The rider's leathers are `suit.mjs`, all of it placed
  that way. Road dirt is laid on in the game instead, by the shader.
- **A few meshes, whatever it is.** `paint`, which is what is lacquered; `rest`;
  `glass`; and `far`, one light mesh of the whole thing, for a distance and for the
  shadow. `src/render/fleet.ts` draws every copy of each of those at once.
- **Attributes the shader reads** (`src/render/bodywork.ts`): `_LAMP`, which lamp
  a vertex belongs to; `_PART`, which moving part of a bike it is on; `_AXLE`, the
  height and place of the axle a car's wheel turns about; `_HELMET`, the part of a
  rider that can be another colour.

`detail.mjs` needs no download: it draws the one small picture of leather grain and
dust that is repeated over everything.

`node tools/models/inspect.mjs <file.glb>` prints what is inside a download.
