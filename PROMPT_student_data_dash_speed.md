# Prompt: Student Data Dashboard — make it load (close to) instantly

Paste everything below the line into Claude Code, opened in the `compassaddons` repo.

---

## Task

`student-data-dash.js` (the Student Data Dashboard, loaded from the Compass Tools menu) is very slow to load. Make it load as fast as Compass allows: the dashboard should appear within a second or two with data filling in progressively, and a repeat open or a dropdown change should be near-instant. **Output must be identical to today** (same students, names, values, citations, amber markers, layout). Only speed changes.

## Where the time goes today (verify each point first; do not trust this blindly)

1. **Too many classes.** `discoverAllClasses()` walks every staff member from `GetReportsStaff` and calls `GetOpenCycleActivitiesByUserId` for each, then keeps **every** class it finds, not just English and Maths (`classifySubject` / `SUBJECT_PATTERNS` exist but are only used by the shape check). `pullEverything()` then makes four calls per class (`GetEnrolmentsByActivityId`, `GetUserResultLinesByUserIds`, `GetCyclesByCycleIds`, `GetReportReviewerBlob`).
2. **Repeated work per student.** `GetUserResultLinesByUserIds` and `GetCyclesByCycleIds` are called once per class with that class's students, so a student in several classes is fetched several times. Both endpoints take an array of `userIds`, so they can be called once per chunk of unique students.
3. **Low concurrency.** `MAX_CONCURRENT = 4`, with exponential-backoff retries.
4. **Everything blocks the first render.** `renderDashboard()` runs only after all calls finish.
5. **Everything is re-fetched on every action.** Changing the "PAT/NAPLAN data" dropdown, picking another cycle, or reopening the overlay triggers a full `runFullPull()`, even though the dropdown only changes how already-fetched results are chosen (`patMode`).
6. **Sequential phases.** Staff discovery, then enrolments, then results, run one after another.

## Work to do, in this order

**A. Measure first.** Add lightweight timing and request counting (per endpoint, plus phase durations: discovery, enrolments, results, TJ, render), shown as numbers only in the existing "What loaded from Compass" panel and `log()`. No names or values. Record before and after figures and report them.

**B. Fetch less.**
- Restrict class discovery to the classes that matter (English and Maths via `classifySubject`, years 7–10 as the existing patterns do). **Prove the roster is unchanged**: with stubbed responses, show the same set of student ids comes out. If any student could be missed (a student enrolled in no English or Maths class), keep a fallback and say so.
- Fetch `GetUserResultLinesByUserIds` and `GetCyclesByCycleIds` once per chunk of unique student ids (choose a chunk size that Compass accepts; start around 100–200 and make it a constant) instead of per class. Keep merging results exactly as `mergeStudent`, `addResult` and `parseCyclesResponse` do now.
- Skip calls whose answer is already known (e.g. no PAT/NAPLAN cycle IDs entered and not in "Most recent" mode).

**C. Fetch in parallel and sooner.**
- Raise concurrency (try 8–12) and make it adaptive: back off on HTTP 429/5xx, never hammer Compass. Keep retries and per-class failure collection.
- Run independent phases concurrently (e.g. TJ blobs alongside result lines) rather than back to back.
- Start the cycle-list and staff discovery calls as soon as the Tools menu launches the script, before the overlay is fully built.

**D. Render progressively.** Render the dashboard as soon as roster plus the first data (names, form, year) are in, then re-render as PAT/NAPLAN and teacher-judgement data arrive, with the status line showing progress. Avoid a visible flash or lost selection on each re-render, and throttle re-renders (e.g. at most one every ~300 ms).

**E. Never refetch what you already have.**
- Keep the raw fetched data **in memory only** for the page session. Changing the PAT/NAPLAN dropdown, or switching "Most recent" and "All selected cycles", must recompute from memory with **no** network calls. Only a changed report cycle or an explicit refresh should refetch.
- Add a visible "Refresh" control (or reuse "Load from Compass") that forces a fresh pull, and show "loaded N min ago".
- Reopening the overlay from the Tools menu must reuse what is in memory and show it immediately.

## Privacy rules (non-negotiable)

- **Never persist student data** (names, scores, ids, results) in `localStorage`, `sessionStorage`, IndexedDB, cookies or the Cache API. The template already clears `lnd_students2` and promises student data is never stored in the browser. In-memory only.
- Non-personal data may be cached in `localStorage` with a short expiry if it helps (for example the list of report cycles, or class activity ids and codes with no student information). Say exactly what you cache.
- No names or result values in `log()`, `warn()`, `err()`, the info panel or the shape check. Counts, durations and endpoint names only.
- Keep `renderDashboard()`'s `<` escaping and its refusal to render if the template's `STUDENTS` isn't empty.

## Constraints

- Match the file's style: ES5 `var` and `function`, no new dependencies, no build-tool changes.
- Don't change the embedded `DASHBOARD_TEMPLATE` except where progressive re-render strictly needs it (prefer re-injecting `STUDENTS` the way `renderDashboard()` does now). If you must edit the template, say so, because the separate `index.html` template that is not in this repo needs the same change.
- Don't change `compass-tools.js`, `index.html`, or the Tools-menu entry.
- Keep working: name merging, "Most recent" mode and citations, tooltips and detail-panel captions, amber markers, "Check data shape".
- Update the header comment so it describes the new flow.

## Verify before finishing

1. `node --check student-data-dash.js` passes.
2. **Golden comparison.** With stubbed `fetch` and a synthetic school (say 600 students, 40 classes across several subjects, some students in several classes), produce the `STUDENTS` array with the old code and the new code and show they are identical (same students, same field values and citations, same order or a documented, harmless difference).
3. Show the request counts per endpoint before and after, and the number of network calls made when the dropdown changes (target: zero).
4. Confirm by test that no student data is written to any browser storage, and grep the diff for any logging call that could emit a name or value.
5. Render the dashboard headless (Playwright is installed) with progressive updates and confirm there are no page errors and the selected student and open detail panel survive a re-render.
6. Report honestly what you could not verify against real Compass (rate limits, the accepted `userIds` chunk size, whether Compass returns the same data for chunked calls), rather than assuming.

Do not commit or open a PR unless asked.
