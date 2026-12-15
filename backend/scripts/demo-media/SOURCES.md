# Demo media sources

`scripts/demo-story.mjs` uploads these files through the real media upload flow. They are demo
pictures only. None of them shows a real Liwa shop or product.

Every photo comes from the WordPress Photo Directory. All photos there are released under
**CC0 1.0 Universal (public domain dedication)**: https://creativecommons.org/publicdomain/zero/1.0/
The licence was checked per file through the Openverse catalogue (`license: cc0`) on 2026-12-15.
CC0 needs no attribution, but the photographers are credited below anyway.

How the files were processed:
- each photo was re-encoded as a baseline JPEG with Pillow;
- the longest side is at most 1200 px, and each file is at most 300 KB;
- all EXIF, GPS and ICC metadata was removed.

| File | What it shows | Photographer | Source page | Licence |
| --- | --- | --- | --- | --- |
| `dates-heap.jpg` | A heap of mixed-shade dates | Bigul Malayi | https://wordpress.org/photos/photo/3816925785/ | CC0 1.0 |
| `dates-pile.jpg` | Dark reddish-brown dates, piled | Bigul Malayi | https://wordpress.org/photos/photo/7786925772/ | CC0 1.0 |
| `date-palm-clusters.jpg` | Clusters of orange dates on a palm | Shaddam Hossain | https://wordpress.org/photos/photo/3716a167a2/ | CC0 1.0 |
| `honey-bottles.jpg` | Bottles of honey | Gazi Rafsan | https://wordpress.org/photos/photo/88968e9e68/ | CC0 1.0 |
| `coffee-beans.jpg` | Dark roasted coffee beans | 大澤一志 | https://wordpress.org/photos/photo/766958710a/ | CC0 1.0 |
| `coffee-roasting-pot.jpg` | Coffee beans roasting in a metal pot | Carlos Longarela | https://wordpress.org/photos/photo/8067af4d11/ | CC0 1.0 |
| `basket-conical.jpg` | A woven conical basket made of natural fibres | appealdahal | https://wordpress.org/photos/photo/594694c9b1/ | CC0 1.0 |
| `woven-texture.jpg` | Close-up of tightly woven dried plant material | Manjil Aryal | https://wordpress.org/photos/photo/8576819bcf/ | CC0 1.0 |
| `woven-mats.jpg` | Four round woven mats | Tilak Bahadur Karki | https://wordpress.org/photos/photo/3716a0d9ef/ | CC0 1.0 |
| `clay-pots-stacks.jpg` | Stacks of terracotta and black clay pots | Bigul Malayi | https://wordpress.org/photos/photo/671691ab0a/ | CC0 1.0 |
| `clay-pot-handthrown.jpg` | A hand-thrown clay pot | Yam B Chhetri | https://wordpress.org/photos/photo/58167eb678/ | CC0 1.0 |
| `incense-box.jpg` | Incense smoke from a carved wooden burner | Nikita Sawarkar | https://wordpress.org/photos/photo/5066533e22/ | CC0 1.0 |
| `perfume.jpg` | A small bottle of perfume oil | Amimul Ihsan | https://wordpress.org/photos/photo/50062b1927/ | CC0 1.0 |
| `golden-dune.jpg` | A golden sand dune under a blue sky | Miguel Ángel Villar | https://wordpress.org/photos/photo/5696a83292/ | CC0 1.0 |
| `camel-dunes.jpg` | A camel silhouette in the dunes at sunset | salsel | https://wordpress.org/photos/photo/45665573fd/ | CC0 1.0 |

## Generated files

| File | How it was made | Licence |
| --- | --- | --- |
| `liwa-market-reel.mp4` | Made with ffmpeg as a silent 18.5 s slideshow (720×900, H.264, about 1.8 MB, `+faststart`). It pans slowly over six of the photos above: `golden-dune`, `date-palm-clusters`, `dates-heap`, `coffee-roasting-pot`, `basket-conical` and `clay-pots-stacks`, with 0.5 s fades between them. All container metadata was removed. | CC0 1.0 (made only from the CC0 photos above) |

The verification evidence PDFs that the Sidr Honey House story submits are not stored here.
`demo-story.mjs` builds them in memory. Each one is a single plain-text page saying
"Demo verification evidence (synthetic)", so it contains no third-party material.
