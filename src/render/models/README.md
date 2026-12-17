# 3D enemy models — sources and licences

`enemies.bin` and `enemies.json` hold the enemy models of the experimental 3D renderer (`?renderer=3d`).
They are **adaptations** of four models from the *Zombie Apocalypse Kit* by **Quaternius** (https://quaternius.com/packs/zombieapocalypsekit.html),
downloaded from the same pack on poly.pizza (https://poly.pizza/bundle/Post-Apocolypse-Pack-jg0We8Clu0).

| Used for | Original model | Author | Licence (as stated on the model page) |
| --- | --- | --- | --- |
| walker, exploder, boss "sandtyrant" | "Zombie" — https://poly.pizza/m/VlXjG0N8Eg | Quaternius | CC0 1.0 |
| runner, bosses "broodmother", "hivequeen" | "Zombie" — https://poly.pizza/m/22K0aSZkHV | Quaternius | CC BY 3.0 |
| brute, bosses "butcher", "roadking", "frostcolossus" | "Big arm" — https://poly.pizza/m/KaVJET0WHx | Quaternius | CC BY 3.0 |
| spitter, bosses "crusher", "doomlord" | "Zombie half" — https://poly.pizza/m/Htcsn9OrXJ | Quaternius | CC BY 3.0 |

Licence texts: https://creativecommons.org/licenses/by/3.0/ and https://creativecommons.org/publicdomain/zero/1.0/

Changes made to the originals (by `dev/models/bake.py` in the source repository):
the meshes were reduced from 4 800–7 800 triangles to about 150, 300 or 1 200 triangles; the palette texture was replaced by one colour per vertex;
one walk or run cycle was sampled into 8 frames of vertex positions (the skeleton is not kept); for some uses the skin colour is replaced at run time by the enemy's colour.

The original model files are not part of this repository. The manifest (`enemies.json`, key `sources`) records the page, licence and SHA-256 of each original file.
The rest of the game's art is drawn by the game's own code.
