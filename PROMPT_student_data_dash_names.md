# Prompt: Student Data Dashboard — read student names in automatically

Paste everything below the line into Claude Code, opened in the `compassaddons` repo.

---

## Task

Update `student-data-dash.js` (the Student Data Dashboard, loaded from the Compass Tools menu) so that **every student's name is read in automatically from Compass together with their PAT / NAPLAN / teacher-judgement data**, and the dashboard looks and behaves **identically** to now. No manual CSV import, no typing names, no placeholder names.

## Context you must respect

- `student-data-dash.js` inlines a data-free dashboard page as `DASHBOARD_TEMPLATE` (an HTML string with `var STUDENTS = [];`). Student data is injected at runtime by `renderDashboard()`. **Do not edit `DASHBOARD_TEMPLATE`** — not its markup, CSS, tabs, filters, charts, CSV mapper or export. "Identical form" means the rendered output is unchanged.
- The data flow is: `discoverAllClasses()` → `pullEverything()` (per class: `getEnrolments`, `getUserResultLines`, `getCyclesByCycleIds`, `getReportReviewerBlob`) → `buildStudentsArray()` → `renderDashboard()`.
- Today the roster (and so the name) comes only from `getUserResultLines()`, via `s.nameFirstLastPref || firstName + ' ' + lastName`. If that response lacks those fields the name is blank, and the template then breaks (`s.name.split(' ')[0]` for chart labels, initials in the student panel, name search/filter).
- Each STUDENTS entry must keep exactly this shape: `{ id, name, form, yr, sch, patr, nr, nw, patm, nn, etj, etjw, etjsl, mtj, prev }`, where each measure is `{ a, g }`, `name` is a display string like `"First Last"` (first name first, preferred name if Compass supplies one), `form` is the form group, and `yr` is an integer.

## What to change

1. **Capture names from every source that has them, then merge.** In `pullEverything()`:
   - Read name fields from the `getEnrolments()` response rows (alongside `uid`) as well as from `getUserResultLines()` rows.
   - Resolve one display name per student id by trying, in order: preferred full name (`nameFirstLastPref`), then `preferredName`/`firstName` + `lastName`, then any display-name field the enrolment rows expose. Merge across classes so a student who appears in several classes keeps the best name found, never a worse one overwriting a better one.
   - Normalise to `"First Last"`: trim, collapse whitespace, and if Compass only provides `"Last, First"`, flip it.
2. **Never render a nameless student.** If no name can be found for an id after all sources, use a clearly marked fallback (e.g. `"Student " + id`), count it, and surface that count in `loadSummary()` as a number only.
3. **Keep form/year discovery consistent with names.** Fill `form` and `yr` from the same merged record, so a student whose first sighting lacked them still gets them from a later class.
4. **Don't guess response shapes.** The enrolment and result-line field names are not confirmed against real data. Where you rely on a field, add a `// TODO(unverified)` comment in the same style as the existing ones, and extend the existing "Check data shape" report (`runShapeCheck`) so it lists which candidate name fields were present, as field names and types only.

## Privacy rules (non-negotiable)

- Names exist only in memory and in the rendered iframe. Do **not** write names to `localStorage`, `sessionStorage`, cookies, URLs, or the console.
- `log()`, `warn()`, `err()`, `showInfo()`, `loadSummary()` and the shape check must never print a name or a result value. Counts and field names only.
- Keep the existing shape-check name blocking (`collectStrings` / `isBlocked`) working, and make sure the newly read name fields are covered by it.
- Keep `renderDashboard()`'s escaping of `<` in the injected JSON, and its refusal to render if the template's `STUDENTS` isn't empty.

## Constraints

- Match the file's existing style: ES5 `var` and `function`, no new dependencies, no build-tool changes.
- Keep `MAX_CONCURRENT`, retry behaviour and the per-class failure collection exactly as they are. A name lookup failing for one class must not abort the whole pull.
- Don't change `compass-tools.js`, `index.html`, or the Tools-menu entry.
- Keep the header comment accurate: update the STATUS/TODO notes to say names are now read automatically and which field names remain unverified.

## Verify before finishing

1. `node --check student-data-dash.js` passes.
2. Write a throwaway test (in the scratchpad, not the repo) that stubs `fetch` with synthetic enrolment/result-line responses covering: preferred name present, only first+last present, `"Last, First"` format, name missing in one class but present in another, and a student with no name anywhere. Confirm `buildStudentsArray()` output has the exact shape above and no empty `name`.
3. Confirm by diff that `DASHBOARD_TEMPLATE` is byte-for-byte unchanged.
4. Grep the diff for `console.`, `log(`, `warn(`, `err(` calls to confirm none can emit a name.
5. Report what you could not verify against real Compass data, rather than assuming.

Do not commit or open a PR unless asked.
