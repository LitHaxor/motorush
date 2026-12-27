# Baking plants

`public/plants/` is made here, not drawn. Each picture is a photo-scanned plant
from [Poly Haven](https://polyhaven.com) (CC0) photographed from twelve sides,
because the scans themselves are up to four million triangles each.

    node tools/bake/bake.mjs <folder of downloaded scans> [name ...]

The folder holds one directory per asset, as Poly Haven's 1K glTF download lays
it out. Every plant gives two files: `<name>_c.webp`, its colour with the shade
inside the crown already in it, and `<name>_n.webp`, which way each point faces
(red, green) and whether there is anything there at all (blue).
