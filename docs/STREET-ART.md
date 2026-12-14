# Street and interior art

Afterlight uses two original sRGB atlases generated with ImageGen and encoded as WebP. Tiles are numbered from zero, left to right, starting in the top row.

## [Eastpoint billboards](../public/textures/eastpoint-ads.webp)

The four-column, two-row sheet contains eight portrait ads. Keep the art full bleed and the lettering inside each tile. [Street fronts](../src/world/street-fronts.js) inset the texture coordinates to keep neighboring posters out of the filtered edges.

| Row | First | Second | Third | Fourth |
| --- | --- | --- | --- | --- |
| Top | Citrus soda | Android | Koi | Headphones |
| Bottom | Visor fashion | Rail travel | Eclipse | Running shoe |

## [Framed prints](../public/textures/bay-prints.webp)

The 1536 × 1024 sheet contains nine coastal illustrations in a three-by-three grid. The interior materials crop each print into the shared room atlas. Keep the grid aligned when replacing art so the same frames and UVs work across buildings.
