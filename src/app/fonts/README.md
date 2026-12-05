# Bundled fonts

**Cormorant Garamond** (Latin subset, variable weight 300–700, regular and italic), by Christian Thalmann.
Licensed under the SIL Open Font License 1.1: https://openfontlicense.org.
Source: Google Fonts (https://fonts.google.com/specimen/Cormorant+Garamond).

It is bundled with `next/font/local` in `src/app/layout.tsx` rather than loaded with `next/font/google`,
so production builds do not depend on downloading it from Google at build time.
