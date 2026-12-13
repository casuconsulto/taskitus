# vendored fonts

self-hosted woff2 only — no CDN fonts, ever (external font loads
break spaces in the Muse app). font slugs are the contract's
(ozmos343/themes CONTRACT.md): the slug travels in the casu-theme
cookie, the files stay per-project.

| slug | file(s) | preferred by |
|---|---|---|
| gohu | gohufont-uni-14.woff2 (+ .ttf fallback, LICENSE alongside) | hub, phosphor, playa |
| bigblueterm | bigblueterm-regular.woff2 | bbs |
| shuretechmono | shuretechmono-regular.woff2 | c64 |
| proggyclean | proggyclean-regular.woff2 | gameboy |
| 3270 | 3270-regular.woff2 | helm |
| lekton | lekton-regular.woff2, lekton-bold.woff2 | midnight |
| daddytimemono | daddytimemono-regular.woff2 | paper |
| hack | hack-regular.woff2, hack-bold.woff2 | studio, vhs |
| fantasquesansm | fantasquesansm-regular.woff2, fantasquesansm-bold.woff2 | synthwave |
| mononoki | mononoki-regular.woff2, mononoki-bold.woff2 | terminal |
| heavydata | heavydata-regular.woff2 | lsdj (copied from dashboard/assets/fonts dec 13 2026, material pilot; family "HeavyData Nerd Font") |
| system | (no file — Arial/Helvetica stack) | classic |
| — | symbols-regular.woff2 | fallback only, never selectable |

the nerd-font woff2 files were copied from the dashboard's
vendored set (dashboard/assets/fonts in taskitus, Dec 11, 2026),
which is where the site's font set already lived; each font
remains under its own upstream license. gohufont is WTFPL (see
LICENSE). the DSL editor stays gohufont 14px regardless of theme
font — see the comment at #dslText in index.html.
