# Credits

MotoRush uses CC0, CC-BY and MIT assets. The CC-BY and MIT ones ask to be
credited, and are, under Models; the rest do not, but deserve it anyway.

## Textures

| Asset                      | Source                                          | Licence |
| -------------------------- | ----------------------------------------------- | ------- |
| Asphalt (road surface)     | [Poly Haven — Asphalt Track](https://polyhaven.com/a/asphalt_track) | CC0 |
| Gravel (shoulders)         | [Poly Haven — Bicolour Gravel](https://polyhaven.com/a/bicolour_gravel) | CC0 |
| Rock (slopes, boulders)    | [Poly Haven — Marble Cliff 05](https://polyhaven.com/a/marble_cliff_05) | CC0 |
| Concrete (kerbs, islands)  | [Poly Haven — Concrete Wall 008](https://polyhaven.com/a/concrete_wall_008) | CC0 |
| Setts (islands)            | [Poly Haven — Cobblestone Floor 08](https://polyhaven.com/a/cobblestone_floor_08) | CC0 |
| Turf (terrain)             | [Poly Haven — Leafy Grass](https://polyhaven.com/a/leafy_grass), [Withered Grass](https://polyhaven.com/a/withered_grass) | CC0 |
| Skies                      | [Poly Haven](https://polyhaven.com) — Kloofendal 48d Partly Cloudy, Kloppenheim 06, Belfast Sunset, Kloofendal Overcast, Overcast Soil, Kloofendal Misty Morning (pure sky versions) | CC0 |
| Trees and bushes           | [Poly Haven](https://polyhaven.com) — Fir Sapling Medium, Jacaranda Tree, Island Tree 01 and 02, Tree Small 02, Searsia Burchellii, Searsia Lucida | CC0 |
| Conifer branches (trees)   | [ambientCG — LeafSet019](https://ambientcg.com/view?id=LeafSet019) | CC0 |
| Broadleaf leaves (trees)   | [ambientCG — LeafSet005](https://ambientcg.com/view?id=LeafSet005) | CC0 |
| City facade (brick)        | [ambientCG — Facade018A](https://ambientcg.com/view?id=Facade018A) | CC0 |
| City facade (office block) | [ambientCG — Facade019A](https://ambientcg.com/view?id=Facade019A) | CC0 |
| City facade (glass tower)  | [ambientCG — Facade006](https://ambientcg.com/view?id=Facade006) | CC0 |

### City buildings

The buildings wear photographed fronts, tiled by scaling each box's UVs rather
than the texture, so all five prototypes share one image while carrying their
own number of storeys. Lights in the windows are a separate emissive map
generated to the same grid as the photograph (`makeWindowLightsTexture`), which
is what keeps a lit room behind the glass rather than a glow on the brickwork.
Colour is kept at 1K and the normal and roughness maps at 512: surface detail
on a building two hundred metres away is not worth six megabytes on a phone.

### Trees and turf

The trees are photo scans, up to four million triangles each, photographed from
twelve sides by `tools/bake` with which way every leaf faces. The game draws one
card per tree that turns to face you and shows the right side, lit by its own sun
(`src/render/plants.ts`). If the pictures do not load it falls back to trees
built from leaves, as follows.

Whole-tree cut-outs are not something the CC0 libraries carry, but leaf sheets
are. A couple of dozen photographed leaves are arranged into a clump at runtime
and the clump is cut out as one card (`src/render/foliage.ts`); some seventy
cards make a crown. The verges are four such clumps of grass, weeds and flowers,
instanced by the thousand. Distant copies are thickened as they shrink so a wood
does not thin out to bare twigs, and the sun comes through the leaves.

Each set ships as colour + normal + a packed AO/roughness/metalness map,
downscaled and re-encoded for the web (~3.8 MB total).

## Models

| Asset                 | Source                                                    | Licence |
| --------------------- | --------------------------------------------------------- | ------- |
| Trees, rocks          | [Kenney — Nature Kit](https://kenney.nl/assets/nature-kit) | CC0 |

### Bikes, riders and traffic

| Model | Author | Source | Licence |
| ----- | ------ | ------ | ------- |
| Motorcycle ("Motorcycle") | Silas6 | [sketchfab.com/3d-models/693e83d86e1e4e5b95e4314dbdd95d40](https://sketchfab.com/3d-models/693e83d86e1e4e5b95e4314dbdd95d40) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Rider ("Racer Girl") | Peter_D | [sketchfab.com/3d-models/c64ba6f76a804c7f99563bfcef225f06](https://sketchfab.com/3d-models/c64ba6f76a804c7f99563bfcef225f06) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Sedan | Daniel Zhabotinsky | [sketchfab.com/3d-models/7fd6e15785fa4aa9bfd6e31eb7c97ba6](https://sketchfab.com/3d-models/7fd6e15785fa4aa9bfd6e31eb7c97ba6) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Hatchback | Daniel Zhabotinsky | [sketchfab.com/3d-models/055ff8a21b8d4d279debca089e2fafcd](https://sketchfab.com/3d-models/055ff8a21b8d4d279debca089e2fafcd) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Small hatchback | Daniel Zhabotinsky | [sketchfab.com/3d-models/122a22d210234596ad23623588d0d166](https://sketchfab.com/3d-models/122a22d210234596ad23623588d0d166) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| SUV | Daniel Zhabotinsky | [sketchfab.com/3d-models/2866efdfa943484391ef8313768e074d](https://sketchfab.com/3d-models/2866efdfa943484391ef8313768e074d) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Pickup | Daniel Zhabotinsky | [sketchfab.com/3d-models/6c48c94be8974dc7a5932f697c0ba68f](https://sketchfab.com/3d-models/6c48c94be8974dc7a5932f697c0ba68f) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Van | Daniel Zhabotinsky | [sketchfab.com/3d-models/09d718c9cf72401b8534d265a06a803f](https://sketchfab.com/3d-models/09d718c9cf72401b8534d265a06a803f) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Box truck | Daniel Zhabotinsky | [sketchfab.com/3d-models/3be03b6a43aa41898c9ca806b8787052](https://sketchfab.com/3d-models/3be03b6a43aa41898c9ca806b8787052) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Police car | Daniel Zhabotinsky | [sketchfab.com/3d-models/61766c1e6e1e4b2b803c174f33433a74](https://sketchfab.com/3d-models/61766c1e6e1e4b2b803c174f33433a74) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Bus | Jan Blaha | [sketchfab.com/3d-models/21262813724e401b88333d381c4626f7](https://sketchfab.com/3d-models/21262813724e401b88333d381c4626f7) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

### People

| Models | Author | Source | Licence |
| ------ | ------ | ------ | ------- |
| Thirteen avatars and their animations (Microsoft Rocketbox) | Microsoft | [github.com/microsoft/Microsoft-Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) | [MIT](public/models/people/LICENSE-ROCKETBOX.md), Copyright (c) 2020 Microsoft |

MotoRush is not affiliated with or endorsed by Microsoft. The avatars were
converted for the web by the rocketbox-threejs project before we had them.

### What was done to them

All of these have been changed: `tools/models` takes them apart, thins them, packs
their pictures together, and redraws or drops anything with a name on it. The bike
has been split so it can steer and has gained footpegs; the rider has been given
leathers, boots and closed fists; the bus has been shortened; the people have fewer
bones and some moves of our own.

## Made in-engine

Everything else is generated at runtime with no asset files at all:

- **How a rider sits, leans, punches, runs and falls** — worked out from sixteen
  joints (`src/render/rider.ts`) and put on the model by `src/render/riderbody.ts`.
  Plain bikes, riders and cars are built from primitives if a model does not load.
- **The sun**, drawn into the photographed sky so that it, the shadows and the
  shafts of light agree (`src/render/sky.ts`). Without the photographs, a painted
  dome.
- **Lane markings, billboards, checkered flags** — drawn to canvas
  (`src/render/textures.ts`).
- **All audio** — synthesised with the Web Audio API (`src/audio/audio.ts`).
  There is not a single sound file in the repo.
