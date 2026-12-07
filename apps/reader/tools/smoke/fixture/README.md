# Smoke fixture (#177)

A small `/resources` tree for [`../mounted-resources.sh`](../mounted-resources.sh):
two valid books (schema v1 and v2) and one invalid book (no pages). The
script adds a font at run time, a copy of the bundled
`noto-serif-hebrew-400-latin.woff2` named `fonts/Smoke_Serif.woff2`, so no
font file is committed twice.
