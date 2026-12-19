# Testing Ma liseuse

Every check runs in the `app` workflow (`.github/workflows/app.yml`) on each push and pull request
that touches `app/**` or `.github/**`. Commands run from `app/`.

| Check | Command | What it proves |
|---|---|---|
| Rust core | `cargo fmt --all --check`, `cargo clippy -p liseuse-core --all-targets -- -D warnings`, `cargo test -p liseuse-core` | the file logic (`core/src/tests.rs`), on Linux and again on Windows/NTFS |
| UI + converter unit and contract | `npm test` | converter, French texts, updater manifest, and that every command exists in `main.rs`, `api.js` and the fake backend |
| End-to-end journeys | `npm run e2e` | Mom's journeys in Chromium against the fake backend (`e2e/journeys.test.mjs`) |
| **Visual regression** | `npm run visual` | every use case below looks as in its baseline picture (`e2e/visual.mjs`) |
| Windows installer | `npx tauri build --ci` (CI only) | the app builds on Windows |
| Live catalogue | `cargo test -p liseuse --locked -- --ignored live` | livres.hosh.it answers today (informative, never blocks a release) |

## Visual use cases

`e2e/visual.mjs` opens the built UI (`dist/`) with the fake backend (`ui/test/fake-backend.js`)
and fixed data, freezes animations, transitions and the caret, and takes one picture of the window
per use case at three widths: **1400×900** (desktop), **1024×600** (her small laptop) and **390×844**
(the hub's phone width; Ma liseuse is a Windows window, so 390 is not a supported layout: it only
guards against an unwanted change). Pictures are compared with `e2e/visual/baseline/`.

| Id | State | How it is reached |
|---|---|---|
| V01 | First start: the guide, step 1 | no saved UI state |
| V02 | Empty library, no Kindle | guide done, no book |
| V03 | Library, Kindle not plugged | 6 books: EPUB ready, MOBI, PDF (orange), AZW3, DRM-protected (red) |
| V04 | Kindle plugged, 3 books on it, one also on the PC | V03 + plug + 3 Kindle books |
| V05 | Kindle almost full (gauge, advice) | V03 + a 160 MB Kindle holding a 125 MB PDF |
| V06 | A new download is offered | V03 + a new EPUB in Downloads |
| V07 | Book details panel (1400, 1024) | V04, click "Germinal" |
| V08 | Three books ticked, the transfer bar shows (1400, 1024) | V04, tick the first 3 boxes |
| V09 | "Trouver un livre": results | V03, "Trouver un livre", suggestion "Victor Hugo" |
| V10 | "Demander un livre" form | V09, "Demander un livre" |
| V11 | "J'ai fini": she can unplug | Kindle plugged, "J'ai fini, je débranche" |
| V12 | An update installs at start | update 0.3.0 offered |
| V13 | First tip on the transfer button | Kindle plugged, 1 book, tip not yet seen |

V07 and V08 are not taken at 390: the computer's list is off-screen at that width.

**Rule.** A picture fails when more than 5 pixels changed (a pixel counts when one channel moved by
more than 48 out of 255), or when its size changed. Measured on 2026-12-19: two runs of the same
code differ by 0 to 2 pixels (icon antialiasing); one missing French accent ("débranche" →
"debranche") changes 9 to 18 pixels and fails 11 pictures; 1 px of padding on "Liseuse détectée"
fails 16 pictures.

**Output.** `e2e/visual/out/`: each picture, a `.diff.png` (changed pixels in red over a faded
copy) and `report.json`. CI uploads that folder as the artifact `visual`.

**A wanted visual change** (announced in the PR): run `npm run visual -- --update`, look at every
new picture, commit `e2e/visual/baseline/`, and say in the PR which pictures changed and why. The
baselines are the GitHub runner's pictures (`ubuntu-24.04`, Playwright's Chromium): fonts differ on
other machines, so take new baselines from the CI artifact `visual` (`out/*.png`), not from a laptop.
`npm run visual -- --only=V04` runs one use case. `CHROME_PATH=/path/to/chrome` uses another Chromium.
