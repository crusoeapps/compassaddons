// Tests the Excellence & Endeavour logic in reports-check.js with FICTIONAL
// students and fake Compass responses (no real data, no network).
//
// Run from the repo root:
//   npm install --no-save jquery@3.7.1 jsdom@24
//   node tools/test-awards.js
// Exits non-zero if any check fails.
//
// It extracts tasksForCycle, isExamTask, getOverallGPA and
// processExcellenceEndeavour from reports-check.js, so it tests the real code.
const fs = require('fs'), path = require('path'), assert = require('assert')
const { JSDOM } = require('jsdom')
const src = fs.readFileSync(process.env.RC_FILE || path.join(__dirname, '..', 'reports-check.js'), 'utf8') // RC_FILE: test a modified copy (mutation checks)

// Pull the real functions out of the production file
const a = src.indexOf('function tasksForCycle')
const aEnd = src.indexOf('function getMinTasks')
const b = src.indexOf('function processExcellenceEndeavour')
const bEnd = src.indexOf('function processTaskIssues')
assert(a > 0 && aEnd > a && b > 0 && bEnd > b, 'could not locate functions')
const g = src.indexOf('// ── Overall GPA')
const gEnd = src.indexOf('function recomputeStats')
assert(g > 0 && gEnd > g, 'could not locate getOverallGPA')
const code = 'var loadToken = 0\n' + src.slice(g, gEnd) + '\n' + src.slice(a, aEnd) + '\n' + src.slice(b, bEnd)

const GRADE = { WWA: 'Working Well Above Expected Level', WA: 'Working Above Expected Level', WAT: 'Working At Expected Level', WT: 'Working Towards Expected Level' }
const CYCLE = 7

function run(students, tasks, gpas) {
  const dom = new JSDOM('<body></body>')
  const $ = require('jquery')(dom.window)
  $.ajax = (url, opts) => {
    const d = $.Deferred(), uid = JSON.parse(opts.data).userId
    gpas[uid] === 'fail' ? d.reject() : d.resolve({ d: gpas[uid] === undefined ? [] : gpas[uid].map(s => ({ score: s })) })
    return d
  }
  const excendBody = $('<div>'), excendCounts = $('<span>')
  const fn = new Function('$', 'excendBody', 'excendCounts', code + '; return processExcellenceEndeavour')($, excendBody, excendCounts)
  fn({ d: { entities: students } }, { d: { data: tasks } }, CYCLE)
  const rows = {}
  excendBody.find('.rc-excend-row').each(function () {
    const tag = $(this).find('.rc-excend-tag').text()
    rows[tag] = $(this).find('.rc-excend-names span').map(function () { return $(this).text().split(' — ')[0] }).get()
  })
  return { rows, counts: excendCounts.text(), notes: excendBody.find('.rc-summary-empty').map(function () { return $(this).text() }).get() }
}

const ent = (id, name, grade, extra = []) => ({ id, name, results: [{ name: 'Overall Assessment', displayValue: grade }, ...extra] })
const task = (name, per) => ({ name, semesterReportCycles: [{ includeInSemesterReports: true, reportCycleId: CYCLE }],
  students: Object.entries(per).map(([userId, [status, hasRes]]) => ({ userId: +userId, submissionStatus: status, results: hasRes ? [{}] : [] })) })
// per student: [submissionStatus, resultEntered]
const ok = [3, true], late = [4, true], noExamSubmit = [0, true]

let pass = 0
function t(name, fn) { try { fn(); pass++; console.log('PASS', name) } catch (e) { console.log('FAIL', name, '\n   ', e.message); process.exitCode = 1 } }

t('Excellence: all submitted, all WA/WWA, GPA 3.9, exam done', () => {
  const r = run([ent(1, 'Ann', GRADE.WWA)], [task('Key Assessment Task 1', { 1: ok }), task('Semester Exam', { 1: noExamSubmit })], { 1: [3.9] })
  assert.deepStrictEqual(r.rows, { Excellence: ['Ann'] })
})
t('Both eligible -> Excellence only, never Endeavour', () => {
  const r = run([ent(1, 'Ann', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: [4] })
  assert.deepStrictEqual(r.rows, { Excellence: ['Ann'] }); assert(!r.rows.Endeavour)
})
t('One Working At grade -> Endeavour, not Excellence', () => {
  const r = run([ent(1, 'Ben', GRADE.WAT)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: [3.8] })
  assert.deepStrictEqual(r.rows, { Endeavour: ['Ben'] })
})
t('Mixed grades (one WAT among WWA) -> Endeavour', () => {
  const s = { id: 1, name: 'Cal', results: [{ name: 'Overall Assessment', displayValue: GRADE.WWA }, { name: 'Performance', displayValue: GRADE.WAT }] }
  const r = run([s], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: [3.8] })
  assert.deepStrictEqual(r.rows, { Endeavour: ['Cal'] })
})
t('Working Towards still gets Endeavour', () => {
  const r = run([ent(1, 'Di', GRADE.WT)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: [3.75] })
  assert.deepStrictEqual(r.rows, { Endeavour: ['Di'] })
})
t('GPA 3.75 qualifies, 3.74 does not', () => {
  const r = run([ent(1, 'A', GRADE.WA), ent(2, 'B', GRADE.WA)], [task('KAT 1', { 1: ok, 2: ok }), task('Exam', { 1: ok, 2: ok })], { 1: [3.75], 2: [3.74] })
  assert.deepStrictEqual(r.rows, { Excellence: ['A'] })
})
t('GPA uses the LATEST cycle score', () => {
  const r = run([ent(1, 'A', GRADE.WA), ent(2, 'B', GRADE.WA)], [task('KAT 1', { 1: ok, 2: ok }), task('Exam', { 1: ok, 2: ok })], { 1: [3.0, 3.9], 2: [3.9, 3.0] })
  assert.deepStrictEqual(r.rows, { Excellence: ['A'] })
})
t('Exam result not entered -> no award', () => {
  const r = run([ent(1, 'Ed', GRADE.WWA)], [task('KAT 1', { 1: ok }), task('Semester Exam', { 1: [0, false] })], { 1: [4] })
  assert.deepStrictEqual(r.rows, {}); assert(r.notes.includes('No students currently qualify'))
})
t('Exam marked Absent -> no award', () => {
  const s = ent(1, 'Fay', GRADE.WWA, [{ name: 'Semester Exam', itemName: 'Semester Exam', displayValue: 'Absent' }])
  const r = run([s], [task('KAT 1', { 1: ok }), task('Semester Exam', { 1: ok })], { 1: [4] })
  assert.deepStrictEqual(r.rows, {})
})
t('Exam has no online submission (status 0) but result entered -> still counts as finished', () => {
  const r = run([ent(1, 'Gus', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: [3.8] })
  assert.deepStrictEqual(r.rows, { Excellence: ['Gus'] })
})
t('Non-exam KAT not submitted -> no award', () => {
  const r = run([ent(1, 'Hal', GRADE.WWA)], [task('KAT 1', { 1: [2, true] }), task('Exam', { 1: ok })], { 1: [4] })
  assert.deepStrictEqual(r.rows, {})
})
t('Late submission still counts, and still allows Excellence', () => {
  const r = run([ent(1, 'Ivy', GRADE.WWA)], [task('KAT 1', { 1: late }), task('Exam', { 1: ok })], { 1: [4] })
  assert.deepStrictEqual(r.rows, { Excellence: ['Ivy'] })
})
t('KAT with no grade entered -> no award', () => {
  const r = run([ent(1, 'Jo', GRADE.WWA)], [task('KAT 1', { 1: [3, false] }), task('Exam', { 1: ok })], { 1: [4] })
  assert.deepStrictEqual(r.rows, {})
})
t('"Not Submitted" result anywhere -> no award', () => {
  const s = ent(1, 'Kim', GRADE.WWA, [{ name: 'KAT 2', displayValue: 'Not Submitted' }])
  const r = run([s], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: [4] })
  assert.deepStrictEqual(r.rows, {})
})
t("Other semester's unsubmitted task is ignored", () => {
  const other = task('KAT 9', { 1: [2, false] }); other.semesterReportCycles[0].reportCycleId = 99
  const r = run([ent(1, 'Lee', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok }), other], { 1: [4] })
  assert.deepStrictEqual(r.rows, { Excellence: ['Lee'] })
})
t('No GPA / GPA request fails -> no award, with a note', () => {
  const r = run([ent(1, 'Max', GRADE.WA), ent(2, 'Ned', GRADE.WA)], [task('KAT 1', { 1: ok, 2: ok }), task('Exam', { 1: ok, 2: ok })], { 1: [], 2: 'fail' })
  assert.deepStrictEqual(r.rows, {}); assert(r.notes.some(n => n.startsWith('2 students')))
})
t('Student missing from the task data -> no award', () => {
  const r = run([ent(1, 'Oz', GRADE.WA)], [task('KAT 1', { 99: ok }), task('Exam', { 99: ok })], { 1: [4] })
  assert.deepStrictEqual(r.rows, {})
})
t('No exam task in class -> awards still shown, with a warning note', () => {
  const r = run([ent(1, 'Pat', GRADE.WA)], [task('KAT 1', { 1: ok })], { 1: [4] })
  assert.deepStrictEqual(r.rows, { Excellence: ['Pat'] }); assert(r.notes.some(n => n.includes('No exam task')))
})
t('"Example" in a task name is not treated as an exam', () => {
  const r = run([ent(1, 'Quin', GRADE.WA)], [task('KAT 1 Worked Example', { 1: [2, true] }), task('Exam', { 1: ok })], { 1: [4] })
  assert.deepStrictEqual(r.rows, {})   // unsubmitted non-exam task must still block
})
t('Mixed class: counts line is correct', () => {
  const r = run([ent(1, 'A', GRADE.WA), ent(2, 'B', GRADE.WAT), ent(3, 'C', GRADE.WA)], [task('KAT 1', { 1: ok, 2: ok, 3: ok }), task('Exam', { 1: ok, 2: ok, 3: [0, false] })], { 1: [4], 2: [3.8], 3: [4] })
  assert.strictEqual(r.counts, '1 Excellence, 1 Endeavour')
})

t('Excellence: a numeric exam mark (e.g. 38) does not block it; the labelled KAT grade decides', () => {
  const s = { id: 1, name: 'Ann', results: [{ name: 'Grading: Achievement', displayValue: GRADE.WWA }, { name: 'Performance', itemName: 'Semester Exam', displayValue: '38' }] }
  const r = run([s], [task('KAT 1', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: [3.9] })
  assert.deepStrictEqual(r.rows, { Excellence: ['Ann'] })
})
t('a numeric exam mark does not rescue a weak KAT grade: still Endeavour only', () => {
  const s = { id: 1, name: 'Ben', results: [{ name: 'Grading: Achievement', displayValue: GRADE.WAT }, { name: 'Performance', displayValue: '91' }] }
  const r = run([s], [task('KAT 1', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: [3.9] })
  assert.deepStrictEqual(r.rows, { Endeavour: ['Ben'] })
})
t('only numeric lines (no labelled grade at all): no award', () => {
  const s = { id: 1, name: 'Cy', results: [{ name: 'Performance', displayValue: '77' }] }
  const r = run([s], [task('KAT 1', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: [4] })
  assert.deepStrictEqual(r.rows, {})
})
t('a labelled exam grade below Working Above still blocks Excellence', () => {
  const s = { id: 1, name: 'Di', results: [{ name: 'Grading: Achievement', displayValue: GRADE.WA }, { name: 'Performance', displayValue: GRADE.WAT }] }
  const r = run([s], [task('KAT 1', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: [4] })
  assert.deepStrictEqual(r.rows, { Endeavour: ['Di'] })
})
console.log(`\n${pass} passed`)
