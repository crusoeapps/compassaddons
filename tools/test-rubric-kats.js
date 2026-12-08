// Tests the KATs column of the Advisory Rubric Calculator (class-dashboard.js) with FICTIONAL
// tasks (no network): Years 7-9 need every task, exams included, marked submitted.
//
// Run from the repo root:
//   npm install --no-save jquery@3.7.1 jsdom@24
//   node tools/test-rubric-kats.js
// RC_FILE=<path> tests a different copy of class-dashboard.js (mutation checks).
const fs = require('fs'), path = require('path'), assert = require('assert')
const file = process.env.RC_FILE || path.join(__dirname, '..', 'class-dashboard.js')
const src = fs.readFileSync(file, 'utf8')
const a = src.indexOf('function isYear10'), b = src.indexOf('function showGpaProblem')
assert(a > 0 && b > a, 'could not locate the KATs code')
const code = src.slice(a, b)
assert(code.includes('function loadTasks') && code.includes('function isYear7to9'), 'KATs functions missing')
const { JSDOM } = require('jsdom')
const dom = new JSDOM('<body><div class="dash5"><div class="kats"></div></div></body>'), $ = require('jquery')(dom.window)
let recorded
const run = new Function('$', 'scoreBadge', 'recordScore', 'scoreTracker', code + '; return loadTasks')
const tracker = {}
const loadTasks = run($, s => $('<span>').addClass('badge').text(s), (u, col, s) => { recorded = s }, tracker)
// Same unexported helpers via the sliced code, for direct tests
const yr = new Function(code + '; return { isYear7to9: isYear7to9, isYear10: isYear10 }')()

const task = (name, status) => ({ name, includeInSemesterReports: true, students: [{ submissionStatus: status }] })
function kats(year, list) {
  $('.kats').empty(); recorded = undefined
  loadTasks({ d: { data: list } }, 5, year)
  return { score: recorded, text: $('.kats .detail-text').text() }
}
let pass = 0
function t(name, fn) { try { fn(); pass++; console.log('PASS', name) } catch (e) { console.log('FAIL', name, '\n   ', e.message); process.exitCode = 1 } }

t('year level matching: 7, 8, 9 yes; 10, 11, blank no', () => {
  for (const y of ['Year 7', 'Yr 8', '9', 'Year 9']) assert(yr.isYear7to9(y), y)
  for (const y of ['Year 10', '10', 'Year 11', '', undefined, 'Year 17']) assert(!yr.isYear7to9(y), String(y))
})
t('Year 8: all tasks and the exam submitted on time -> 4', () => {
  assert.strictEqual(kats('Year 8', [task('KAT 1', 3), task('KAT 2', 3), task('Semester 2 Exam', 3)]).score, 4)
})
t('Year 8: exam overdue (not submitted) -> NOT 4 (was 4 before: the exam always counted)', () => {
  const r = kats('Year 8', [task('KAT 1', 3), task('KAT 2', 3), task('Semester 2 Exam', 2)])
  assert.strictEqual(r.score, 2); assert(/1 overdue of 3/.test(r.text), r.text)
})
t('Year 9: exam submitted late -> 3', () => {
  assert.strictEqual(kats('Year 9', [task('KAT 1', 3), task('Semester Exam', 4)]).score, 3)
})
t('Year 7: exam is counted in the total (3 tasks, not 2)', () => {
  assert(/of 3/.test(kats('Year 7', [task('KAT 1', 3), task('KAT 2', 3), task('Exam', 3)]).text))
})
t('Year 7: exam still pending -> not counted, flagged as pending', () => {
  const r = kats('Year 7', [task('KAT 1', 3), task('Exam', 1)])
  assert(/1 pending/.test(r.text), r.text); assert.strictEqual(tracker[5].pendingTasks, 1)
})
t('Year 8: every task unsubmitted incl. exam -> 1', () => {
  assert.strictEqual(kats('Year 8', [task('KAT 1', 2), task('Exam', 2)]).score, 1)
})
t('UNCHANGED Year 10: exams are left out', () => {
  const r = kats('Year 10', [task('KAT 1', 3), task('Exam', 2)])
  assert.strictEqual(r.score, 4); assert(/1 exam excluded, Yr 10/.test(r.text), r.text)
})
t('UNCHANGED other years / unknown year: exam always counts as on time', () => {
  assert.strictEqual(kats('Year 11', [task('KAT 1', 3), task('Exam', 2)]).score, 4)
  assert.strictEqual(kats('', [task('KAT 1', 3), task('Exam', 2)]).score, 4)
})
t('"example" is not an exam (Year 8 ordinary task, overdue -> counted as overdue)', () => {
  assert.strictEqual(kats('Year 8', [task('Worked example', 2), task('KAT 1', 3)]).score, 2)
})
console.log(`\n${pass} passed`)
