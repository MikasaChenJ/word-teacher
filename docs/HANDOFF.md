# WordClass — developer handoff

> Updated 2026-11-27. Start with the [Chinese project overview](../README.md) for the user workflow and stack. This document contains the developer handoff and implementation details.
> The UI text is Chinese. Words in quotes below ("会/不会", "掌握/未掌握", …) are the Chinese labels the user sees.

## 1. What this is

A **local web tool** for one-on-one vocabulary tutoring. A teacher operates it in their own browser and shares the window over a video meeting (Tencent Meeting) to teach one student.

- One user (the teacher). No login, no database. A small **local server bound to `127.0.0.1`** stores the data in a file, caches pronunciations and serves the page (section 9).
- Desktop only: **Mac (Apple silicon) and Windows 64-bit**. Teachers receive a zip that bundles Node.js and double-click a launcher (section 10).
- It re-creates the **classroom flow** of a reference project (a SaaS with a backend, "word-coach") with a local server and teacher-managed review scheduling. Algorithms that were copied from it are marked "copied" below.
- The user is already using it for real: `~/.word-teacher/data.json` holds real students, a real word book (imported from the user's Excel file, 496 entries) and lesson records. **No test, script or experiment may touch that file** (section 2).

## 2. Commands and testing rules

```bash
npm install
npm run dev              # http://127.0.0.1:5180/
npm test                 # vitest unit tests (+1 skipped real-wordbook test)
npm run typecheck        # tsc -b
npm run build            # type check + production build
npm run e2e              # headless Chrome walks the whole flow (~120 checks); starts its own isolated test server
npm run package          # build Mac / Windows zips (section 10)
npm run verify:package   # verify the zips (42 checks)
npm run e2e:package      # the same e2e walk against the packaged build (production + bundled Node + CSP)
npm run shots -- 1600 900 training eliminate   # screenshots of preview pages → e2e/shots/
npm run shots:app        # screenshots of the roster / student / word book pages
```

- **Address and port are fixed: `127.0.0.1:5180`** (no automatic fallback). The unfinished lesson lives in the browser's `localStorage`, which is tied to origin; a different port or `localhost` would not see it. `WT_PORT` exists only for automated tests.
- **Tests must be isolated.** Automated tests start their own server with `WT_PORT` + `WT_DATA_DIR` (a temp dir) and **never connect to port 5180 or read/write `~/.word-teacher/data.json`**. `e2e/test-server.mjs` does this and checks at the end that the real data file's fingerprint is unchanged. Server unit tests use temp dirs only.
- `npm run e2e` does not touch the user's real pronunciation cache; `COLD=1 npm run e2e` empties `~/.word-teacher/audio` to test the "not cached yet → browser speech fallback" path.
- Validate the importer against a real word list: `WT_REAL_XLSX=<path> WT_REAL_ENTRIES=<n> WT_REAL_ROWS=<n> npx vitest run tests/real-wordbook.local.test.ts` (skipped by default). Count the expected values independently of the parser (e.g. read the xlsx XML with a separate script).
- Run one test: `npx vitest run tests/lesson.test.ts -t "mix"`. **Never pass `--root /` to vitest** (it scans the whole disk).
- The headless browser cannot hear audio, so e2e measures when the playback function is called, not device latency.

## 3. Decisions confirmed by the user

| Topic | Decision |
|---|---|
| Form | Local, teacher-only, remote teaching over video meeting |
| Flow | Pre-test → [memorize (5 words, 24 steps) → group review → listen-and-recognize → eliminate game → (mixed check)] × each group → mixed review of all → post-test → summary |
| Word layout | **One word per row, vertical, scrollable**, white capsule rows (section 6) |
| Step counter | **Never show the "steps left"**; the footer shows only "group i / n" |
| Pause button | Not wanted for now |
| Memorize step | The teacher **clicks the word card** that is highlighted next (not a "next" button). The next card has a **subtle glow** |
| Pre/post-test | The teacher marks each word by hand (know / don't know; mastered / not mastered) |
| Students | Roster with progress and history per student; pre-test **continues from where the last lesson stopped** (rules in section 8) |
| Word-book import | Excel / CSV / JSON. Same word with different part of speech = **separate rows** (the user's sheet does this on purpose); same word + POS + meaning duplicates are merged |
| Progress write time | Written only when the lesson reaches the summary and the teacher clicks "完成". Leaving or abandoning a lesson records nothing |
| Toolbar | **Scissors** (jump to next stage), **shuffle**, **play**. The reference project's "千词" mode is not built. No "nine-grid" cycle check |
| Lesson length | 30 min or 1 hour, chosen before the lesson. Remaining time is **a hint only**: ≤5 min turns orange, overdue turns red; it never interrupts or ends the lesson |
| Backup | No export prompt after class. Manual export/import (top-right "备份" on the home page) + an automatic daily backup |
| Platform | Desktop Mac + Windows, Chrome/Edge |
| Delivery | **Bundle Node.js**. Mac: **Apple silicon only** (no Intel build, user said so). Windows: 64-bit |
| Data location | A file in the user's home: `~/.word-teacher/data.json` (Windows: `C:\Users\<name>\.word-teacher`) |
| Undo | Yes (button + ⌘Z / Ctrl+Z); scissors asks for confirmation |
| Style | Modern, clean, "not AI-flavored". Follow the user's classroom screenshots (section 6). **No emoji or icons on text buttons** (icon-only buttons are fine) |
| Stack | Vite + React + TypeScript, plain CSS + CSS variables. **No** Tailwind, **no** Zustand |
| Testing | The user tries it in a browser. The assistant may use headless Chrome for screenshots and click-through (`npm run e2e`) against isolated servers |

## 4. Classroom algorithms (the core — read before changing)

### 4.1 Grouping
Words marked "don't know" in the pre-test form the learning queue `queue` **in their original order**, **5 per group** (the last group may be smaller). `groupIndex` is 0-based. Code: `src/lesson/flow.ts`.

### 4.2 The 24-step memorize sequence (`sequence.ts`, copied)
`buildTrainingSequence(n)` returns the click order for a group; numbers are positions in the group (1-based):

| Words in group | Steps | Sequence |
|---|---|---|
| 1 | 1 | 1 |
| 2 | 4 | 1,2,1,2 |
| 3 | 9 | 1,2,1,2, 3,2,1,2,3 |
| 4 | 16 | 1,2,1,2, 3,2,1,2,3, 4,3,2,1,2,3,4 |
| 5 | 24 | 1,2,1,2, 3,2,1,2,3, 4,3,2,1,2,3,4, 5,4,3,4,5,2,1,2 |

Pattern: start with `1,2,1,2`; each new word k walks back down to 1, passes 2, and walks forward to k. The 5th word is the exception and ends with `5,4,3,4,5,2,1,2` (only when the group has exactly 5 words). The reference project once had a bug repeating "1,2,2,1" for groups under 5; this version is the fixed one.

### 4.3 Click visibility (`visibility.ts`, copied)
**One global "active card"**: `{ activeCardId, clickCount }`. Clicking the same card increments the count; clicking another card restarts at 1, and the previous card returns to English-only.

| Click count | Shows |
|---|---|
| 0 | English only |
| 1 | English only, row highlighted (selected) |
| 2 | English + phonetic + Chinese meaning |
| 3 | Hidden (dashed box with `···`) |
| 4, 5, 6 … | cycles 1→2→3 |

`n ≤ 1 → english`; otherwise `(n-2) % 3` maps to `english-meaning / hidden / english`. **Every click plays the pronunciation.**

### 4.4 Stage rules

**Pre-test** (`stages/Pretest.tsx`): continuous infinite-scroll list (initially renders 30 words and appends 30 more as the teacher scrolls near the bottom or marks near the end, incrementally prefetching newly revealed voices). Clicking a word plays it and shows the meaning on even clicks. Each row has ✓ (know) / ✗ (don't know) buttons with a synthesized tone (880 Hz / 196 Hz). **"Auto select" applies across all pre-test words**: keep the first 5 ✗, and if fewer than 5, fill up from the unmarked words in order; ✓ marks are untouched (`pretest.ts`). At least one ✗ is needed to start. Words from earlier lessons that were unmastered carry the note "上次未掌握".

**Memorize** (`stages/CardStage.tsx`): `targetIndex = sequence[step] - 1`; that row gets `is-target` (orange glow, `breathe` animation). **Selected = solid green with white text; target = light row with orange glow; they must be clearly distinguishable** (user requirement). Clicking the target plays, updates visibility, `step + 1`, and is pushed on the undo stack. **Clicking a wrong card only plays and changes visibility; it never advances.** After the last step the stage auto-advances to group review after ~500 ms (only if the last action was `click-card`, so undo does not bounce forward). No step counter, no progress bar, no "continue" button and no scissors here. Shuffle changes only the display positions, not the sequence. **The speaker button in this stage replaces the teacher's hand: each press does exactly what clicking the highlighted word does** (same sound, visibility, step).

**Group review**: same component, no target, free clicking, rules as 4.3. Has scissors and a "next" button. The speaker button here reads the words one by one in on-screen order (wraps around; resets on shuffle; the row just read gets a green ring).

**Listen-and-recognize** (`stages/Listening.tsx`): the student closes their eyes. Rows show English only; clicking plays and expands the meaning, **one expanded row at a time** (`openId`); clicking again collapses. Shuffle, scissors, speaker button (sequential) available.

**Eliminate game / mixed check / mixed review of all** (one component `stages/Eliminate.tsx`, state machine `eliminate.ts`, copied). Every word is in one of four boxes: `pool` → `judging` → `correct` / `wrong`.

| Action | Rule |
|---|---|
| Click the word text | Plays only |
| Click the arrow (1st time) | Put into `judging`: **shows the meaning and plays**. Only `pool` words can be placed; **only one word can be judging**; other arrows are disabled. The arrow stays at the same place at the row end |
| Click the arrow (2nd time) | Judged correct and removed; the rows below move up |
| ✗ | When a word is judging, ✗ appears **to the left of the arrow** (the arrow doesn't move). Clicking ✗ marks it wrong, it goes to "retry wrong" and leaves the list |
| Retry wrong | All `wrong` words go back to `pool` |
| All correct | The list is replaced by "N words all correct"; "recheck" puts everything back into `pool` for another round |
| Continue | Only possible when **all correct** (`canLeaveRound`) |

- **Design goal: the teacher's hand stays in one spot.** The list is **top-aligned** (`.word-list.is-top`); after a word disappears the next one takes the first row and its arrow stays put. **Do not vertically center it** — centering makes the first row drift as the list shrinks (e2e checks this).
- Mixed check and mixed review **shuffle** the words with seed `groupIndex + 7` (stable across reloads). This is new; the reference project doesn't shuffle (open question, section 12).

### 4.5 Mixing rules (`flow.ts`, aligned with the reference project)
- Groups are in segments of 3. For `groupIndex % 3 !== 0` (groups 2, 3, 5, 6, 8, 9 …) a **mixed check** follows the eliminate game.
- The mixed words are all words **from the segment's first group up to the current group**: after group 2 → groups 1–2 (10 words), after group 3 → 1–3 (15 words); group 4 starts a new segment and doesn't mix; after group 5 → groups 4–5.
- After the last group (and its mixed check): more than 1 group → **mixed review of all learned words**; exactly 1 group → straight to the **post-test**.

| "Don't know" words | Path |
|---|---|
| 3 (1 group) | group 1 → post-test |
| 10 (2 groups) | group 1 → group 2 → mixed(1–2) → mixed all → post |
| 17 (4 groups) | group 1 → group 2 → mixed(1–2) → group 3 → mixed(1–3) → group 4 → mixed all → post |

"Group N" = memorize → group review → listen-and-recognize → eliminate game. Full assertions are in `tests/lesson.test.ts`.

### 4.6 Post-test and summary
- Lists all learned words, **English only by default**. Clicking a row plays it and shows the meaning (one row at a time, `openId`); mark mastered / not mastered. **"Auto select" marks all unmarked words as mastered.** Every word must be marked before "提交".
- The summary shows count, mastered, mastery rate, time, and lists unmastered words. After the post-test, if there is time left, **"返回继续学习" (continue learning)** starts another round (section 11.1). "完成" writes the result (section 8).

### 4.7 Undo
Undoable actions push the previous snapshot on `past` (max 50): marks, auto select, a correct memorize click, stage changes (`next`), eliminate place/judge/retry/recheck, post-test marks. **Not on the stack**: plain visibility clicks, wrong clicks, shuffle, paging, expanding meanings, clearing the selection. `pretestWords` never changes during a lesson and is kept out of snapshots. Undo is disabled inside text fields (notes).

### 4.8 Clicking blank space clears highlights
A global click listener (`LessonScreen`, helper `lib/blank-click.ts`) dispatches `clear-selection` when the click is outside rows, buttons, inputs, the footer, dialogs and the note sheet. It clears the active card (pre-test, memorize, review) or `openId` (listening, post-test). It does **not** clear the eliminate game's judging word (that is game state, not a highlight). It is not undoable and does not affect the 24-step progress.

### 4.9 Unfinished lesson storage
The whole `LessonState` is written to **browser** `localStorage['wt:v1:active-lesson']` on every change (`useLesson.ts`) — the **only data still in the browser**. After refresh / closing the window / "返回", the student page shows "继续上课". Switching browsers or clearing site data loses an unfinished lesson (finished lessons are unaffected). State is plain JSON (no Map/Set); bump `version` and write a migration if the shape changes. Only one unfinished lesson is kept; starting a new one asks to discard the old one. Two windows teaching at once overwrite each other.

### 4.10 Lesson time
`remainingMinutes = durationMinutes - floor((now - startedAt) / 60000)`, refreshed every 10 s. Display only; never used in flow decisions.

## 5. Code structure

```
src/
  lesson/        pure logic, no React, fully unit-tested
    types.ts       Word, Stage, stage labels
    sequence.ts    24-step sequence (copied)
    visibility.ts  click visibility (copied)
    shuffle.ts     seeded display order (copied)
    eliminate.ts   eliminate-game state machine (copied)
    pretest.ts     page size 30, auto select (copied)
    flow.ts        grouping, mixing segments, stage transitions (new, rules aligned with the reference)
    reducer.ts     LessonState + actions + derived values + undo + multi-round ("earlier") totals
    useLesson.ts   React wiring: useReducer, autosave, auto-advance, pronunciation preload
    preload.ts     wordsToPreload: which words to prefetch now
  audio/         index.ts playback engine, preloader.ts prefetch queue, voices.ts picks an English speech voice
  components/    StatusScreens, Ribbon, Panel (lesson panel), AppShell (roster pages), Dialog, WordRow (capsule row),
                 StageFooter, ActiveLessonBanner, ReviewSchedule (anti-forgetting "next" card + schedule table)
  stages/        one panel per stage: Pretest, CardStage (memorize + review), Listening, Eliminate (+ mixed), Posttest, Summary
  screens/       HomeScreen (students / word books tabs), StudentScreen, LessonScreen, ReviewScreen
  data/          types, actions (reducer shared with the server), progress (word picking / results), review (anti-forgetting),
                 schema (strict validation + backup format), api-client, controller (React-free: optimistic updates, migration),
                 useAppData, useToday, backup, storage (legacy browser data, migration only), format
  wordbook/      parse.ts (table → entries, pure), read-file.ts (xlsx/csv/json; xlsx loaded lazily)
  dialogs/       ImportDialog, BackupDialog, NewStudentDialog, TextDialogs, ReviewSlotDialog, ExportDialog
  notes/         NotesContext (provider + slide-in note sheet)
  export/        sheets.ts (worksheet content, pure), pdf.ts (pdf-lib), download.ts (fonts, zip, save)
  lib/           platform.ts (undo shortcut label), blank-click.ts
  demo/          wordbook.json — sample book (Unit 1, 58 words, generated with the importer)
  preview.ts     dev-only fake states: `?preview=<stage>` (does not write localStorage)
  index.css / lesson.css / app.css
server/          local server: Vite middleware in dev, bundled `server.mjs` when packaged; both share api.ts
  api.ts  api-plugin.ts  data-store.ts  voice-store.ts  fs-utils.ts  standalone.ts  static.ts  open-browser.ts  log.ts  *.test.ts
scripts/         package.mjs, launchers.mjs, verify-package.mjs, e2e-package.mjs, build-fonts.py (+ tests)
tests/           lesson, preload, data, schema, controller, wordbook, export, platform, real-wordbook.local, helpers
e2e/             walk.mjs (full click-through), test-server.mjs, shoot*.mjs, seed.mjs; uses playwright-core + the local Chrome
public/fonts/    Noto Sans SC / Noto Sans subsets + OFL.txt (PDF export)
```

**Key design rules**
- **All classroom rules live in `src/lesson/`.** Components dispatch actions and read derived values (`targetIndex`, `canNext`, `nextLabel`, `eliminateWords`, `displayCards`, …). Change the logic layer and its tests first, then the UI.
- The `next` action performs every stage transition; `flow.ts` decides the destination. The primary button label comes from `nextLabel(state)`, its enabled state from `canNext(state)`. Scissors = confirm, then `next`.
- Pronunciation is called from components (`playVoice`), not from the reducer, so the reducer stays pure.
- Entering a stage resets `card`, `seed`, `openId` and `eliminate` (`enterStage`).
- Preview pages: dev server `?preview=pretest|training|review|listening|eliminate|segment-mix|all-mix|posttest|done`. In `all-mix` the `groupIndex` sits on the **last** group.

## 6. Visual spec (built from the user's screenshots)

White page + one big mint rounded panel (`--mint #c9f1e5`). In the panel: outlined "返回" pill top-left; a trapezoid ribbon title top-center; student name, "撤销", "课程还剩 N 分钟" top-right; a centered vertical word list that scrolls internally; a centered footer with stats and buttons. No platform top navigation; no copying of other products' logos.

- **Units**: everything in `rem`; `:root { font-size: clamp(11px, 1vw, 20px) }` (1rem = 16px at 1600 px width). Keep using rem.
- **Ribbon colors** (`Panel.tsx` `RIBBON`): memorize and listening = green gradient with white text; pre-test, group review, post-test, summary = white-to-mint with green text; eliminate / mixed = amber gradient.
- **Word row** (`WordRow`): **all stages share the same white capsule**; gray number + English ~2.5rem; with a note ("上次未掌握") the capsule has two lines. Static = English only; opened = phonetic and meaning (right-aligned, small gray POS). States: **selected = solid green (`--green-solid #1dab80`) with white text**; **target = orange ring + slowly breathing glow, only on unselected rows**; hidden = `···`. **No color transition on the selected state** — white text turning white-on-white for a moment looked like the text vanished. The older "wide tall rows" variant was removed at the user's request; do not bring it back.
- **List scrolling**: `.stage-body` starts below the ribbon (`margin-top: 5.8rem`) with `overflow-y: auto` and `grid-template-rows: minmax(min-content, 1fr)` + child `margin-block: auto` (centered when short, scrollable to the top when tall). **Don't switch to `align-content: center`** — it clips the top of tall content. After marking, `scrollIntoView({ block: 'nearest' })` keeps the next unmarked word visible.
- **Footer**: pre/post/eliminate = stats + yellow "自动选择" + green primary button; memorize/review/listen = "1 / 2" + wide capsule tool buttons (shuffle, speaker, scissors). **Text buttons carry no icons.**
- **Roster pages** (`AppShell` + `app.css`): same mint panel; list items are rounded white rows (`.s-row`), content in white cards (`.card`). Management-page buttons are flatter and lighter than the classroom ones (soft shadow, no hard drop shadow). Student page layout: "start lesson" + "next review" side by side → anti-forgetting schedule → progress → recent lessons (3, expandable) → notes → settings.
- **Eliminate game**: a column of "paper boxes" on the right (yellow count before any judgment, then green "correct" and red "retry wrong").

## 7. Pronunciation (rebuilt in round 2 — read before touching)

**Why**: Youdao's `dictvoice` endpoint sends no cache headers and takes 1.5–3.5 s for the first byte on every request. The browser can't cache it, so every click waited 1–2 s. The first "preload" created detached `Audio` elements that were not the same request as the real playback, so it did nothing. The reference project caches in a Service Worker, but opaque responses are counted as very large in storage quota, so it was not copied.

**Now**
1. **Server** (`server/voice-store.ts`): `GET /api/voice?w=<word>` reads `~/.word-teacher/audio/<sha1(word)>.mp3`; on a miss it downloads from Youdao (one retry; concurrent requests for the same word download once; too-short bodies are not stored so "no such word" isn't cached). Over 300 MB the least recently used files are deleted (hits refresh the time). `GET /api/voice/stats`, `POST /api/voice/clear` (needs `x-wt: 1`).
2. **Front end** (`src/audio/index.ts`): decode into memory with Web Audio (max 80 buffers, ≈0.2 MB each, LRU) and play synchronously on click (≈0 ms measured).
3. **Fallback**: if the buffer isn't ready within **250 ms**, speak with the browser's speech synthesis while the download continues; next time it is the real voice. Disk hits take a few ms, so cached words almost never fall back.
4. **Prefetch** (`useLesson.ts` + `lesson/preload.ts`): current page (30) in the pre-test; then the current group and the next 3; a whole segment for mixed checks; up to 60 for the final mix and post-test. A new prefetch replaces unstarted old tasks; 3 downloads at a time. **Only used words are cached — never the whole book.**
5. **Capacity**: ≈19 KB per word on average (median 11 KB). 461 words ≈ 9 MB, 10 000 ≈ 190 MB, 50 000 ≈ 950 MB. Memory only holds a few dozen words.

`server/voice-store.test.ts` covers hits, de-duplication, retry and eviction order.

## 8. Students, word books and progress

### Data
Everything is in **one file `~/.word-teacher/data.json`** (`AppData`, `src/data/types.ts`), read and written by the local server.

```ts
AppData {
  version: 1
  wordbooks: { id, name, importedAt, words: Word[] }[]
  students:  { id, name, note, wordbookId | null, createdAt }[]
  progress:  Record<`${studentId}:${wordbookId}`, Record<wordId, 'known' | 'learned' | 'unmastered'>>
  notes:     Record<`${studentId}:${wordbookId}`, Record<wordId, string>>   // ≤ 2000 chars each
  history:   LessonRecord[]    // id == lesson id; known/studied/mastered/unmastered are word-id lists
  reviews:   ReviewTask[]      // anti-forgetting tasks (section 11.2)
  prefs:     { lastDuration: 30 | 60 }
}
```
- Status: `known` = knew it in the pre-test; `learned` = studied and mastered in the post-test; `unmastered` = studied, not mastered; **no entry = never seen**. Progress is per student **and** word book (switch and switch back: progress is kept).
- Every change is the pure `dataReducer(data, action)` (`src/data/actions.ts`), used by both the front end and the server (unit-tested). The server validates the whole result with `validateAppData` (`schema.ts`) before writing and keeps only known fields.
- `controller.ts`: a change is applied to the UI immediately (same reducer), then sent to the server, whose answer is authoritative. On save failure the UI reverts to the last server-confirmed state and shows a message (**an unsaved change must never linger**). `dispatch` returns whether it saved; "finish lesson" uses that to decide whether to drop the unfinished lesson.
- **Legacy**: older versions stored data in browser `localStorage` (`wt:v1:data`). On first start, if the server has no data file and the browser has legacy data, it is migrated once (the user is told; the browser copy is **not deleted**, only flagged `wt:v1:data:migrated`). If both have data, the server wins; no merging.

### Word picking (`buildPretestWords`)
1. Words that were **unmastered** first, in book order, noted "上次未掌握", **ignoring the unit filter**.
2. Then **never-seen** words in book order; the teacher may filter by unit (an entry counts if it appears in any selected unit).
3. `known` and `learned` words never appear again.
4. Words marked "don't know" in the pre-test form the lesson's learning queue.

### Writing results (`applyLessonResult`)
- **Only when `stage === 'done'` and the teacher clicks "完成"**: "know" → `known`; mastered in the post-test → `learned`; not mastered → `unmastered`; plus one `LessonRecord`. Multiple rounds ("continue learning") are summed with `lessonTotals()`.
- **Idempotent**: record id == lesson id, so submitting twice records once.
- Leaving or abandoning a lesson records nothing (it avoids conflicts with undo: an earlier design wrote `known` when memorizing started and left dirty data after undo).
- A lesson whose student or word book no longer exists (legacy trial lessons) still plays and is simply not recorded.

### Word ids (read before changing)
**`id = lowercase(word) + '|' + partOfSpeech`**; `phrase` is stored as an empty string. E.g. `rough|adj.`, `bring about|`.
- **No unit and no meaning in the id**, so fixing typos, changing meanings or moving a word to another unit and re-importing keeps the progress.
- Same word + POS but different meaning: the second entry's id gets `#2` (in order of appearance).
- **Import merges** rows with the same word + POS + meaning (the user's sheet repeats 48 words across units); `units` lists all units, `unit` is the first. Studied in Unit 6 → not tested again in Unit 7.
- Different POS stay separate (the sheet does that on purpose). The user may later ask to merge same-spelling entries into one row (open question, section 12).

### Import (`src/wordbook/`)
- `parse.ts` (pure): finds the header in the first 20 rows (column-name keywords, Chinese or English), otherwise infers columns from content (most Chinese = meaning, slashes = phonetic …) and asks the user to confirm; reads **by cell position**, so an empty phonetic doesn't shift later columns; a word must contain Latin letters (titles/notes are skipped); `pickBestSheet` picks the sheet with the most words (skipping "per-unit statistics").
- `read-file.ts`: xlsx/xls via SheetJS (**`xlsx@0.20.3` installed from the official CDN** and pinned in `package.json`; the npm `xlsx` package is abandoned and vulnerable — don't switch back), `defval: ''`, **lazy-loaded** (~490 KB); csv/tsv/txt with delimiter detection and quotes, GBK fallback when UTF-8 is garbled; json as an array or `{name, words}` with Chinese or English keys.
- `ImportDialog`: preview, merged/skipped counts; **if the name matches an existing book: "update (keep progress)" or "save as new"**, with "N entries keep progress, M new, K no longer in the new sheet" shown before confirming.
- Real word list result: 549 valid rows → **496 entries** (53 duplicate rows merged), units 1–8, merge-note rows skipped. The 496 was counted by a separate Python script reading the xlsx XML, not by the parser.

### Pages
`App.tsx` has no router, just a `route` state: home (students / word books) → student → lesson / review. After a refresh an unfinished lesson takes you straight back to class, otherwise home. Deleting a word book keeps students' progress and history (students are unlinked); deleting a student deletes their progress, notes, history and review tasks.

## 9. Local server, data file and security

**Why a server**: Youdao has no cache headers (section 7) and the data now lives in a file. In dev it is Vite middleware (`api-plugin.ts`); packaged, it is the standalone `server.mjs` (`standalone.ts`); both share `api.ts`.

**API** (all under `/api/`): `GET ping` → `{ app: 'word-teacher', port }` (is this our server?); `GET data` → `{ exists, data, revision, notice, info }`; `POST data/action` (one `DataAction`), `POST data/replace` (import/migration), `POST data/check-import`; `GET voice`, `GET voice/stats`, `POST voice/clear`; `GET dict?w=<word>` (Youdao dictionary proxy + disk cache in `~/.word-teacher/dict/`, isolated via `WT_DICT_DIR` in tests).

**Data file** (`server/data-store.ts`)
- All reads/writes go through **one serial queue**.
- **Atomic writes**: temp file + rename; retries on `EPERM`/`EBUSY` (antivirus on Windows) in `fs-utils.ts`.
- **Automatic backups**: before the first write each day, the previous content goes to `backups/auto-YYYY-MM-DD.json` (keep 30); before any whole replacement (import) `backups/before-import-<time>.json` (keep 10).
- **Corruption recovery**: if the main file is unreadable or invalid it is renamed `data.corrupt-<time>.json` (never overwritten or deleted) and the newest **valid** backup is restored, with a `notice`. With no usable backup it starts empty (`exists:false`, and the front end may migrate legacy browser data). Other files in `backups/` (e.g. manual `manual-*.json`) are never auto-deleted or used for recovery.

**Security rules** (each has tests and mutation checks)
- Listen on **`127.0.0.1` only** (no Windows firewall prompt).
- **Check `Host`**: only `127.0.0.1:<port>` and `localhost:<port>` (blocks DNS rebinding).
- **All writes need the custom header `x-wt: 1`**; cross-site requests with custom headers trigger a preflight, and every `OPTIONS` is rejected with no CORS headers.
- 25 MB body limit; the result is validated again before writing; `Cache-Control: no-store`.
- The standalone server adds a Content-Security-Policy (the page can only talk to itself) and blocks every path trick (`..`, `%2e%2e`, `..%5c`, drive letters, NUL …).
- **Port 5180 is fixed, never auto-changed.** On start it probes: a WordClass already running → just open the browser; the port taken by something else → clear error, non-zero exit.

## 10. Packaging

`npm run package` type-checks, builds the page, bundles the server into one `server.mjs` with esbuild, downloads and **verifies** the official Node.js (SHA-256 from `SHASUMS256.txt`) and assembles two zips. Output: `~/WordTeacher-release/词课堂-Mac.zip` (~40 MB), `词课堂-Windows.zip` (~37 MB), `SHA256SUMS.txt`; download cache `~/.word-teacher-build-cache`. **They must not be under Desktop / Documents / iCloud** (the script refuses) and are never committed — publish them as GitHub Release assets.

```
WordClass/
  Start-WordClass.command | Start-WordClass.bat
  README.txt  THIRD-PARTY-LICENSES.txt
  app/server.mjs        standalone server (Node built-ins only)
  app/dist/             the page (including fonts/)
  runtime/node-arm64 (Mac) | node.exe (Windows)   official Node, untouched
  runtime/NODE-LICENSE.txt
```
- Names inside the zips are ASCII; only the zip file names are Chinese.
- **Windows launcher** (`scripts/launchers.mjs`): pure ASCII, CRLF, `chcp 65001` right after `@echo off`, every path quoted `"%~dp0..."`; all Chinese text is printed by Node; `pause` on failure.
- **Mac launcher**: `cd "$(dirname "$0")"`; detects Apple silicon with `/usr/sbin/sysctl -n hw.optional.arm64` (**absolute path required** — some environments' PATH lacks `/usr/sbin` and Apple silicon was misdetected as Intel; and **never `uname -m`**, which lies under Rosetta). `WT_SYSCTL` is for tests only. Intel Macs get a clear message.
- Zipping uses `yazl` (keeps the executable bit, UTF-8 names).
- `verify:package` (42 checks) covers: complete zips, ASCII names, a genuine Windows `node.exe` (MZ+PE, x64, byte-identical to the official one), identical page/service in both zips, no hard-coded dev paths, Mac Node byte-identical and officially signed, and — in an **empty environment** (empty PATH, no system Node, temp HOME) with **paths containing spaces and Chinese** — start, load, save/read data, download a voice, write logs, exit cleanly, single instance, clear error when the port is busy, Intel refusal.
- Pitfall: when launching through the launcher script, killing only the outer bash leaves Node orphaned holding pipes and the port — launch in a separate process group and kill the group (`launch()`).
- Third-party licenses are generated into `THIRD-PARTY-LICENSES.txt` (including the fonts' OFL text).
- **Not verified**: actually running the Windows zip on a real Windows machine.

## 11. Features added later

### 11.1 Continue learning
After the post-test summary, "返回继续学习" (`continue-lesson`) folds the round's "know" marks and post-test results into `LessonState.earlier`, then starts a new pre-test with **unmarked words after the last word picked in the previous round, wrapping to unmarked words before it when reaching the end**. Words marked "know" and words already picked for learning do not reappear. On finish `lessonTotals()` merges all rounds into one lesson record. In the second round's pre-test, "结束本课" (`end-lesson`) goes straight to the summary. The button disappears when no words remain. Remaining time is never enforced.

### 11.2 Anti-forgetting reviews (`src/data/review.ts`)
- Clicking "完成" for a lesson with studied words opens "安排抗遗忘复习". The teacher sets the first date and time, then previews 1–10 reviews (default 5). Dates use the first N offsets from 0, 1, 2, 4, 6, 9, 13, 20, 29, and 44 days. Only the first review gets the chosen time. `finish-lesson.reviewPlan` saves the plan and lesson together. A lesson with zero studied words only saves its record.
- On the student page, the teacher can use "安排抗遗忘" on a lesson record without tasks and "+ 再安排一次" at the end of a schedule row (`schedule-review`, `n` = highest existing + 1). A pending task offers "改时间" (`reschedule-review`) and "取消安排" (`delete-review`).
- A task freezes all words studied in that lesson. Date/time is only a plan: **a review can be started at any time**. States: `due` (planned today), `overdue`, `upcoming`, `done`; the home page badge "待复习 N" counts due + overdue; "next review" = earliest unfinished by date + time. Old tasks (with `total`, without `dueTime`) still load; `total` is ignored.
- `ReviewScreen`: the teacher switches between English→Chinese (`word-to-meaning`) and Chinese→English (`meaning-to-word`) prompts, and **each direction maintains its own independent know / don't know marks** (`marksByMode`) while pronunciation flags are shared per word. Submitting requires at least one direction to be completely marked and no direction partially marked. Auto-select fills only the current direction; undo covers marks, pronunciation flags, and auto-select until submission. Unsubmitted progress is autosaved in browser `localStorage` (`src/data/review-draft.ts`, keyed by `task.id`) with a `beforeunload` guard, and marking a row smoothly scrolls the next row into view.
- `finish-review` stores completion time, direction (`mode`), per-direction forgotten lists in optional `results` (`{ 'word-to-meaning'?: { forgot }, 'meaning-to-word'?: { forgot } }`), union `forgot` IDs across tested directions, pronunciation IDs, and the tested words with their displayed English and Chinese. Forgotten words in any direction return to `unmastered` for the next pre-test. Older tasks without `results` fall back to `mode` + `forgot`.
- The review agenda and the student schedule both offer 「查看单词」 for completed tasks. This opens the saved review as a read-only word list with playback and result markers (showing both `英→中` and `中→英` outcomes when both directions were tested). The review agenda also supports hiding completed tasks and batch-postponing a student's overdue tasks to today (`postpone-overdue-reviews`).

### 11.3 Word notes & Youdao dictionary lookup
- Notes belong to **student + word book + word** (`AppData.notes`), not to a lesson: write once, shown in every later lesson and export. Max 2000 chars (`NOTE_MAX`); empty text deletes (`set-note`). Deleting a student deletes their notes; deleting a word book keeps them. Old data files without `notes` load as empty.
- UI: `notes/NotesContext.tsx` (`NotesProvider` + `useNotes`): a slide-in right sheet with a top two-tab switcher (`详细释义` | `笔记`). `WordRow` shows both the dictionary button (`.row-dict-btn`, `BookOpen`) and the note button (`.row-note-btn`, `NotebookPen`) when `noteable` is true (memorize, review, listening, post-test, anti-forgetting review; **not** the eliminate game or pre-test, where the teacher's hand must stay put).
- In the `详细释义` tab, `src/dict/client.ts` queries `GET /api/dict?w=<word>` (`server/dict-store.ts` fetches Youdao `jsonapi_s`, extracts phonetic, per-POS senses, related words / part-of-speech derivatives from `rel_word`, inflected word forms, up to 4 phrases, and up to 2 bilingual examples, and caches versioned compact JSON in `~/.word-teacher/dict/`). Teachers can check multiple items or click `+` on a single item to append formatted lines to the student's note (`appendToNote` deduplicates existing lines and enforces `NOTE_MAX`), staying on the dictionary tab with an "已导入" status while allowing one-click switching to the `笔记` tab (switching flushes pending note edits immediately). The student page lists all notes.

### 11.4 PDF worksheet export
- Each lesson record has "导出练习单" (`ExportDialog`). Five templates (fill-in Chinese→English, English→Chinese, English + phonetic, bilingual, English + teacher notes), scope (all studied words / only unmastered), optional answer page for fill-in templates. Selecting multiple templates downloads each as its own separate PDF file (150 ms apart, no zip). File name `student-date-template.pdf` (Windows-illegal characters replaced by `_`). Content in `src/export/sheets.ts` (pure), PDF in `src/export/pdf.ts` (`pdf-lib` + `@pdf-lib/fontkit`, generated in the browser, lazy-loaded).
- **Fonts** (`public/fonts/`, SIL OFL): Noto Sans SC subset to GB2312 + ASCII and **converted to TrueType outlines** (~2.3 MB), and Noto Sans (Latin + IPA). `scripts/build-fonts.py` rebuilds them. **They are embedded whole (`subset: false`)**: pdf-lib's subsetter garbles CFF fonts and also drops glyphs for this font (verified), so each PDF is ~1.5 MB. Characters missing from both fonts (rare hanzi outside GB2312) print as "?" and never break generation.
- Not verified: opening the generated PDFs on a real Windows machine.

### 11.5 Feedback and clipboard images

- The lesson report opens after a successful finish and can be reopened from the student's lesson history. The feedback dialog shows lesson results and current wordbook progress. It persists the teacher comment on the lesson record.
- The review report filters completed tasks by student and actual completion date. Top-level overview totals deduplicate by unique words tested per task (a word missed in either direction counts as forgotten); when both directions were tested in a task, the per-task breakdown shows separate English→Chinese and Chinese→English stats and forgotten word lists. Review comments are saved for the student and date range.
- Both reports provide editable comment presets and 「复制 PNG」. The browser builds a single image on a Canvas and writes it to the clipboard. Report data is assembled in `src/data/reports.ts` and image rendering lives in `src/export/report-png.ts`. Very large date ranges may exceed the single-image limit.

## 12. Known issues and open questions

**Waiting for the user**
1. **Mixed-check shuffle**: mixed checks/final mix shuffle word order (seed `groupIndex + 7`); the reference doesn't. Kept by default.
2. **Phonetic display**: static rows show English only; phonetic and meaning appear on click (per the screenshots). The reference always shows the phonetic. Change `showPhonetic` in `WordRow` if wanted.
3. **Same spelling, different POS = two rows** (e.g. `socialist` adj. / n. — 35 such pairs in the user's real list). The user noticed them as "duplicates". A proposed fix (merge same spelling into one row showing several meanings) needs an id migration for existing progress; waiting for approval.
4. The project lives on an iCloud-synced Desktop and was once moved to iCloud's trash. Consider moving it out (e.g. `~/Developer`); progress is unaffected by the path.
5. Pre-test click rule: one click highlights + plays, two clicks show the meaning (reference rule); the post-test shows the meaning on one click. Unchanged.
6. Words not yet cached are spoken by the browser first (robotic), then use the real voice next time. Agreed, but the user hasn't judged the actual effect.

**Known limitations**
- **The Windows zip has never been run on a real Windows machine** (the dev machine is a Mac). Possible real-world issues: cmd window Chinese rendering after `chcp 65001` (cosmetic; logs are fine), SmartScreen / firewall / antivirus prompts, rename retries under real antivirus, no English speech voice on Chinese Windows.
- Mac is Apple silicon only.
- The unfinished lesson is in browser `localStorage`, not the data file (could be moved into the file later).
- Student / word-book / progress data syncs between two windows when a window regains focus; changes are serialized on the server.
- Pronunciation depends on the local server; opening `dist/index.html` directly falls back to browser speech and cannot read data. Always run via the launcher or `npm run dev`.
- Youdao is sometimes slow (1.5–3.5 s, occasional timeouts); one retry, then speech fallback.
- Re-importing a book whose word + POS no longer match changes ids and loses progress for those entries; the dialog shows how many keep progress before confirming. (Inline edits to meaning/phonetic/POS via `WordbookDialog` / `update-word` preserve ids and progress.)
- No pause button.

**Suggested next steps**: run the Windows zip on a real Windows machine; act on the user's real-use feedback; optionally move the unfinished-lesson store into the data file.
