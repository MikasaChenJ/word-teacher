# WordClass (词课堂)

A local web tool for one-on-one vocabulary tutoring. The teacher runs it on their own computer (Mac or Windows) and shares the browser window over a video meeting; the student studies along.

- **Teacher-only**: no accounts, no database. A small local server (bound to `127.0.0.1`) stores data in a file on the computer, caches word pronunciations and serves the page.
- **Classroom flow**: pre-test → per group of five words (memorize in 24 steps → group review → listen-and-recognize → eliminate game, with a mixed check every three groups) → mixed review of all words → post-test → lesson summary.
- **Students and word books**: a roster with saved progress; the next lesson picks up where the last one stopped (unmastered words first). Import word books from Excel, CSV or JSON.
- **Anti-forgetting reviews**: choose a 5- or 10-review plan at the end of a lesson. The teacher can adjust individual dates and times, and review by "word → meaning" or "meaning → word".
- **Per-word notes** and **PDF worksheet export** (five templates) for every lesson.
- **Backup** export/import, plus an automatic daily backup.
- **Shipping**: Mac (Apple silicon) and Windows 64-bit zips that bundle Node.js — teachers install nothing and double-click a launcher.

The UI is in Chinese (the users are Chinese-speaking teachers and students). Code comments are mostly in Chinese too.

**If you are taking over development, read [`docs/HANDOFF.md`](docs/HANDOFF.md) first**: business rules, algorithms, design decisions, known issues, how to test and how to package.

```bash
npm install
npm run dev             # http://127.0.0.1:5180/
npm test                # unit tests (vitest)
npm run e2e             # headless Chrome walks the whole flow against an isolated test server
npm run package         # build Mac / Windows zips → ~/WordTeacher-release
npm run verify:package  # verify the packages
npm run e2e:package     # run the e2e walk against the packaged production build
```

**Tests must never read or write `~/.word-teacher/data.json`** — that is the user's real student data. See HANDOFF sections 2 and 9.

## Tech

Vite + React 19 + TypeScript (strict), plain CSS with rem units, lucide-react, vitest, oxlint. Local server on Node (no framework). `pdf-lib` + Noto fonts for PDF export, SheetJS for Excel import. No Tailwind, no state library.

## License of bundled fonts

`public/fonts/` contains subsets of Noto Sans SC and Noto Sans (SIL Open Font License 1.1, see `public/fonts/OFL.txt`). `scripts/build-fonts.py` regenerates them.
