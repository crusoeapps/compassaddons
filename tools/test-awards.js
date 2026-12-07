// Tests the Excellence & Endeavour logic in reports-check.js with FICTIONAL
// students and fake Compass responses (no real data, no network).
//
// Run from the repo root:
//   npm install --no-save jquery@3.7.1 jsdom@24
//   node tools/test-awards.js
// Exits non-zero if any check fails.
//
// It extracts tasksForCycle, isExamTask, the class GPA code and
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
const g = src.indexOf('// ── Class GPA')
const gEnd = src.indexOf('function recomputeStats')
assert(g > 0 && gEnd > g, 'could not locate the class GPA code')
const code = 'var loadToken = 0, awardSummary = null, awardGpaSource = "", activityId = 200\n' + src.slice(g, gEnd) + '\n' + src.slice(a, aEnd) + '\n' + src.slice(b, bEnd)

const GRADE = { WWA: 'Working Well Above Expected Level', WA: 'Working Above Expected Level', WAT: 'Working At Expected Level', WT: 'Working Towards Expected Level' }
const CYCLE = 7

const PUBLISHED = [{ id: 11, name: 'Progress Report - Term Three 2026', start: '2026-07-20' }, { id: 12, name: 'Progress Report - Term Four 2026', start: '2026-10-05' }]
// Fake Compass for GPA: GetPublishedCycles / GetOpenCycles, then ONE GetResultsByCycleAndActivity per class.
// gpas: { userId: average } for the latest progress cycle (12), 'fail' to make that request fail;
// opts.older: the same for the earlier cycle (11); opts.cyclesFail; opts.open; opts.published.
function run(students, tasks, gpas, opts = {}) {
  const dom = new JSDOM('<body></body>')
  const $ = require('jquery')(dom.window)
  const calls = []
  const resultsFor = map => {
    const entities = [], options = []
    Object.entries(map).forEach(([uid, avg]) => { options.push({ id: +uid, value: avg }); entities.push({ id: +uid, results: [{ id: 1, result: +uid }] }) })
    return { d: { aoas: [{ id: 1, options }], entities } }
  }
  $.ajax = (url, o) => {
    const d = $.Deferred(), body = JSON.parse(o.data)
    calls.push({ url, body })
    if (/GetPublishedCycles/.test(url)) opts.cyclesFail ? d.reject() : d.resolve({ d: opts.published || PUBLISHED })
    else if (/GetOpenCycles/.test(url)) opts.cyclesFail ? d.reject() : d.resolve({ d: opts.open || [] })
    else if (/GetResultsByCycleAndActivity/.test(url)) {
      const m = body.cycleId === 12 ? gpas : (opts.older || {})
      m === 'fail' ? d.reject() : d.resolve(resultsFor(m))
    } else d.reject()
    return d
  }
  const selectCycle = $('<select><option value="7" data-start="20/07/2026"></option><option value="6" data-start="27/01/2026"></option></select>')
  const excendBody = $('<div>'), excendCounts = $('<span>')
  const fn = new Function('$', 'excendBody', 'excendCounts', 'selectCycle', code + '; return { process: processExcellenceEndeavour, summary: function() { return awardSummary }, source: function() { return awardGpaSource }, diag: diagnosticsText, progressAverages: progressAverages, pickProgressCycle: pickProgressCycle, parseCompassDate: parseCompassDate }')($, excendBody, excendCounts, selectCycle)
  fn.process({ d: { entities: students } }, { d: { data: tasks } }, CYCLE)
  const rows = {}
  excendBody.find('.rc-excend-row').each(function () {
    const tag = $(this).find('.rc-excend-tag').text()
    rows[tag] = $(this).find('.rc-excend-names span').map(function () { return $(this).text().split(' — ')[0] }).get()
  })
  const why = excendBody.find('.rc-excend-why-row').map(function () { return $(this).text() }).get()
  const diag = () => fn.diag({ d: { entities: students } }, { d: { data: tasks } }, CYCLE, fn.summary(), fn.source())
  const again = () => fn.process({ d: { entities: students } }, { d: { data: tasks } }, CYCLE)
  return { again, rows, names: excendBody.find('.rc-excend-names span').map(function () { return $(this).text() }).get().join('|'), why, diag, calls, fn, summary: fn.summary(), source: excendBody.find('.rc-excend-source').text(), counts: excendCounts.text(), notes: excendBody.find('.rc-summary-empty').map(function () { return $(this).text() }).get() }
}

const ent = (id, name, grade, extra = []) => ({ id, name, results: [{ name: 'Overall Assessment', displayValue: grade }, ...extra] })
const task = (name, per) => ({ name, semesterReportCycles: [{ includeInSemesterReports: true, reportCycleId: CYCLE }],
  students: Object.entries(per).map(([userId, [status, hasRes]]) => ({ userId: +userId, submissionStatus: status, results: hasRes ? [{}] : [] })) })
// per student: [submissionStatus, resultEntered]
const ok = [3, true], late = [4, true], noExamSubmit = [0, true]

let pass = 0
function t(name, fn) { try { fn(); pass++; console.log('PASS', name) } catch (e) { console.log('FAIL', name, '\n   ', e.message); process.exitCode = 1 } }

t('Excellence: all submitted, all WA/WWA, GPA 3.9, exam done', () => {
  const r = run([ent(1, 'Ann', GRADE.WWA)], [task('Key Assessment Task 1', { 1: ok }), task('Semester Exam', { 1: noExamSubmit })], { 1: 3.9 })
  assert.deepStrictEqual(r.rows, { Excellence: ['Ann'] })
})
t('Both eligible -> Excellence only, never Endeavour', () => {
  const r = run([ent(1, 'Ann', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 4 })
  assert.deepStrictEqual(r.rows, { Excellence: ['Ann'] }); assert(!r.rows.Endeavour)
})
t('One Working At grade -> Endeavour, not Excellence', () => {
  const r = run([ent(1, 'Ben', GRADE.WAT)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 3.8 })
  assert.deepStrictEqual(r.rows, { Endeavour: ['Ben'] })
})
t('Mixed KAT grades (one WAT among WWA) -> Endeavour', () => {
  const s = { id: 1, name: 'Cal', results: [{ name: 'Grading: Achievement', itemName: 'KAT 1', displayValue: GRADE.WWA }, { name: 'Grading: Achievement', itemName: 'KAT 2', displayValue: GRADE.WAT }] }
  const r = run([s], [task('KAT 1', { 1: ok }), task('KAT 2', { 1: ok }), task('Exam', { 1: ok })], { 1: 3.8 })
  assert.deepStrictEqual(r.rows, { Endeavour: ['Cal'] })
})
t('Working Towards still gets Endeavour', () => {
  const r = run([ent(1, 'Di', GRADE.WT)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 3.75 })
  assert.deepStrictEqual(r.rows, { Endeavour: ['Di'] })
})
t('GPA 3.75 qualifies, 3.74 does not', () => {
  const r = run([ent(1, 'A', GRADE.WA), ent(2, 'B', GRADE.WA)], [task('KAT 1', { 1: ok, 2: ok }), task('Exam', { 1: ok, 2: ok })], { 1: 3.75, 2: 3.74 })
  assert.deepStrictEqual(r.rows, { Excellence: ['A'] })
})
t('GPA is taken from the LATEST Progress Report of the semester (Term Four), not an earlier one', () => {
  const r = run([ent(1, 'A', GRADE.WA), ent(2, 'B', GRADE.WA)], [task('KAT 1', { 1: ok, 2: ok }), task('Exam', { 1: ok, 2: ok })], { 1: 3.9, 2: 3.0 }, { older: { 1: 3.0, 2: 3.9 } })
  assert.deepStrictEqual(r.rows, { Excellence: ['A'] })
  const q = r.calls.find(c => /GetResultsByCycleAndActivity/.test(c.url)).body
  assert.strictEqual(q.cycleId, 12); assert.strictEqual(q.entityId, 200)
})
t('Exam result not entered -> no award', () => {
  const r = run([ent(1, 'Ed', GRADE.WWA)], [task('KAT 1', { 1: ok }), task('Semester Exam', { 1: [0, false] })], { 1: 4 })
  assert.deepStrictEqual(r.rows, {}); assert(r.notes.includes('No students currently qualify'))
})
t('Exam marked Absent -> no award', () => {
  const s = ent(1, 'Fay', GRADE.WWA, [{ name: 'Semester Exam', itemName: 'Semester Exam', displayValue: 'Absent' }])
  const r = run([s], [task('KAT 1', { 1: ok }), task('Semester Exam', { 1: ok })], { 1: 4 })
  assert.deepStrictEqual(r.rows, {})
})
t('Exam has no online submission (status 0) but result entered -> still counts as finished', () => {
  const r = run([ent(1, 'Gus', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: 3.8 })
  assert.deepStrictEqual(r.rows, { Excellence: ['Gus'] })
})
t('Non-exam KAT not submitted -> no award', () => {
  const r = run([ent(1, 'Hal', GRADE.WWA)], [task('KAT 1', { 1: [2, true] }), task('Exam', { 1: ok })], { 1: 4 })
  assert.deepStrictEqual(r.rows, {})
})
t('Late submission still counts, and still allows Excellence', () => {
  const r = run([ent(1, 'Ivy', GRADE.WWA)], [task('KAT 1', { 1: late }), task('Exam', { 1: ok })], { 1: 4 })
  assert.deepStrictEqual(r.rows, { Excellence: ['Ivy'] })
})
t('KAT with no grade entered -> no award', () => {
  const r = run([ent(1, 'Jo', GRADE.WWA)], [task('KAT 1', { 1: [3, false] }), task('Exam', { 1: ok })], { 1: 4 })
  assert.deepStrictEqual(r.rows, {})
})
t('"Not Submitted" result anywhere -> no award', () => {
  const s = ent(1, 'Kim', GRADE.WWA, [{ name: 'KAT 2', displayValue: 'Not Submitted' }])
  const r = run([s], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 4 })
  assert.deepStrictEqual(r.rows, {})
})
t("Other semester's unsubmitted task is ignored", () => {
  const other = task('KAT 9', { 1: [2, false] }); other.semesterReportCycles[0].reportCycleId = 99
  const r = run([ent(1, 'Lee', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok }), other], { 1: 4 })
  assert.deepStrictEqual(r.rows, { Excellence: ['Lee'] })
})
t('GPA results request fails -> no award, with a plain reason', () => {
  const r = run([ent(1, 'Max', GRADE.WA), ent(2, 'Ned', GRADE.WA)], [task('KAT 1', { 1: ok, 2: ok }), task('Exam', { 1: ok, 2: ok })], 'fail')
  assert.deepStrictEqual(r.rows, {}); assert.strictEqual(r.why.filter(x => /no Progress Report GPA for this class: the results for "Progress Report - Term Four 2026" could not be loaded/.test(x)).length, 2)
})
t('Student missing from the task data -> no award', () => {
  const r = run([ent(1, 'Oz', GRADE.WA)], [task('KAT 1', { 99: ok }), task('Exam', { 99: ok })], { 1: 4 })
  assert.deepStrictEqual(r.rows, {})
})
t('No exam task in class -> awards still shown, with a warning note', () => {
  const r = run([ent(1, 'Pat', GRADE.WA)], [task('KAT 1', { 1: ok })], { 1: 4 })
  assert.deepStrictEqual(r.rows, { Excellence: ['Pat'] }); assert(r.notes.some(n => n.includes('No exam task')))
})
t('"Example" in a task name is not treated as an exam', () => {
  const r = run([ent(1, 'Quin', GRADE.WA)], [task('KAT 1 Worked Example', { 1: [2, true] }), task('Exam', { 1: ok })], { 1: 4 })
  assert.deepStrictEqual(r.rows, {})   // unsubmitted non-exam task must still block
})
t('Mixed class: counts line is correct', () => {
  const r = run([ent(1, 'A', GRADE.WA), ent(2, 'B', GRADE.WAT), ent(3, 'C', GRADE.WA)], [task('KAT 1', { 1: ok, 2: ok, 3: ok }), task('Exam', { 1: ok, 2: ok, 3: [0, false] })], { 1: 4, 2: 3.8, 3: 4 })
  assert.strictEqual(r.counts, '1 Excellence, 1 Endeavour')
})

t('Excellence: a numeric exam mark (e.g. 38) does not block it; the labelled KAT grade decides', () => {
  const s = { id: 1, name: 'Ann', results: [{ name: 'Grading: Achievement', displayValue: GRADE.WWA }, { name: 'Performance', itemName: 'Semester Exam', displayValue: '38' }] }
  const r = run([s], [task('KAT 1', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: 3.9 })
  assert.deepStrictEqual(r.rows, { Excellence: ['Ann'] })
})
t('a numeric exam mark does not rescue a weak KAT grade: still Endeavour only', () => {
  const s = { id: 1, name: 'Ben', results: [{ name: 'Grading: Achievement', displayValue: GRADE.WAT }, { name: 'Performance', displayValue: '91' }] }
  const r = run([s], [task('KAT 1', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: 3.9 })
  assert.deepStrictEqual(r.rows, { Endeavour: ['Ben'] })
})
t('only numeric lines (no labelled grade at all): no award', () => {
  const s = { id: 1, name: 'Cy', results: [{ name: 'Performance', displayValue: '77' }] }
  const r = run([s], [task('KAT 1', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: 4 })
  assert.deepStrictEqual(r.rows, {})
})
t('a labelled EXAM grade below Working Above does NOT block Excellence (the exam must be finished, not graded)', () => {
  const s = { id: 1, name: 'Di', results: [{ name: 'Grading: Achievement', itemName: 'KAT 1', displayValue: GRADE.WA }, { name: 'Performance', itemName: 'Semester Exam', displayValue: GRADE.WAT }] }
  const r = run([s], [task('KAT 1', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: 4 })
  assert.deepStrictEqual(r.rows, { Excellence: ['Di'] })
})
t('REGRESSION (Excellence never showed): KATs all Working Above but a "Working At" Overall Assessment -> Excellence', () => {
  const s = { id: 1, name: 'Eve', results: [
    { name: 'Grading: Achievement', itemName: 'KAT 1', displayValue: GRADE.WWA }, { name: 'Grading: Achievement', itemName: 'KAT 2', displayValue: GRADE.WA },
    { name: 'Overall Assessment', displayValue: GRADE.WAT }, { name: 'Performance', itemName: 'Semester Exam', displayValue: '71' }] }
  const r = run([s], [task('KAT 1', { 1: ok }), task('KAT 2', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: 3.9 })
  assert.deepStrictEqual(r.rows, { Excellence: ['Eve'] })
})
t('an Overall Assessment alone is used only when the report has no per-task grade lines', () => {
  const lo = run([ent(1, 'Fin', GRADE.WAT)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 4 })
  assert.deepStrictEqual(lo.rows, { Endeavour: ['Fin'] })
})
t('Endeavour-only student: the panel says which KAT grade held them back', () => {
  const s = { id: 1, name: 'Gil', results: [{ name: 'Grading: Achievement', itemName: 'KAT 2', displayValue: GRADE.WAT }] }
  const r = run([s], [task('KAT 2', { 1: ok }), task('Exam', { 1: noExamSubmit })], { 1: 3.9 })
  assert.deepStrictEqual(r.rows, { Endeavour: ['Gil'] })
  assert.strictEqual(r.summary['endeavour-held-back-from-excellence-by-a-KAT-grade'], 1)
})

// ── Why a student did not qualify ──
t('each failed check gives its own plain reason', () => {
  const S = (id, name, extra = []) => ent(id, name, GRADE.WA, extra)
  const students = [
    S(1, 'Unsub'), S(2, 'NoResult'), S(3, 'NoExam'), S(4, 'Abs', [{ name: 'Semester Exam', itemName: 'Semester Exam', displayValue: 'Absent' }]),
    S(5, 'NotAss', [{ name: 'KAT 2', displayValue: 'Not Assessed' }]), { id: 6, name: 'NoGrade', results: [] }, S(7, 'LowGpa'), S(8, 'NoGpa'), S(9, 'Missing')
  ]
  const tasks = [
    task('KAT 1', { 1: [2, true], 2: [3, false], 3: ok, 4: ok, 5: ok, 6: ok, 7: ok, 8: ok }),
    task('Semester Exam', { 1: ok, 2: ok, 3: [0, false], 4: ok, 5: ok, 6: ok, 7: ok, 8: ok })
  ]
  const r = run(students, tasks, { 7: 3.2, 8: [] })
  const w = n => r.why.find(x => x.startsWith(n + ' — '))
  assert(/not submitted: KAT 1/.test(w('Unsub')), w('Unsub'))
  assert(/no grade entered: KAT 1/.test(w('NoResult')), w('NoResult'))
  assert(/exam result not entered/.test(w('NoExam')), w('NoExam'))
  assert(/absent for the exam/.test(w('Abs')), w('Abs'))
  assert(/Not Assessed or Not Submitted/.test(w('NotAss')), w('NotAss'))
  assert(/no Working-level grade/.test(w('NoGrade')), w('NoGrade'))
  assert(/GPA below 3.75: GPA 3.20/.test(w('LowGpa')), w('LowGpa'))
  assert(/no Progress Report GPA for this class: not on "Progress Report - Term Four 2026"/.test(w('NoGpa')), w('NoGpa'))
  assert(/not found in this class's tasks/.test(w('Missing')), w('Missing'))
})
t('"No students currently qualify" is always followed by the reasons', () => {
  const r = run([ent(1, 'Hux', GRADE.WA)], [task('KAT 1', { 1: [2, true] }), task('Exam', { 1: ok })], { 1: 4 })
  assert(r.notes.includes('No students currently qualify')); assert(r.why.length === 1 && /not submitted/.test(r.why[0]))
})
t('Diagnostics lists the award outcome counts and contains no student names', () => {
  const r = run([ent(1, 'Zebediah', GRADE.WA), ent(2, 'Quentin', GRADE.WA)], [task('KAT 1', { 1: ok, 2: [2, true] }), task('Exam', { 1: ok, 2: ok })], { 1: 3.9 })
  const text = r.diag()
  assert(/Awards check for this class/.test(text)); assert(/a task is not submitted: 1/.test(text))
  assert(!/Zebediah|Quentin/.test(text), 'diagnostics must not contain names')
  assert(/award role: overall \(fallback\)/.test(text), 'each report line shows how it is used for awards')
})
t('the panel tells "Working At" and "Working Above" apart (they used to both show WAEL)', () => {
  const run1 = g => run([{ id: 1, name: 'Ann', results: [{ name: 'Grading: Achievement', itemName: 'KAT 1', displayValue: g }] }], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 4 }).names
  assert(/WAEL$/.test(run1(GRADE.WA)) && /WATEL$/.test(run1(GRADE.WAT)) && /WWAEL$/.test(run1(GRADE.WWA)))
})

// ── GPA = the class's Progress Report average (the grid's Avg. column) ──
t('REPORTED CASE: English row Consistently x6, Usually x2 = 3.75 -> qualifies on GPA (the overall graph is not used)', () => {
  const opt = (id, v) => ({ id, value: v })
  const aoas = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, options: [opt(100, 4), opt(101, 3), opt(102, 2), opt(103, 1)] }))
  const picks = [100, 100, 101, 101, 100, 100, 100, 100]
  const res = { d: { aoas, entities: [{ id: 1, results: picks.map((r, i) => ({ id: i + 1, result: r })) }] } }
  const r = run([ent(1, 'Jess', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 3.75 })
  assert.strictEqual(r.fn.progressAverages(res)[1], 3.75)
  assert.deepStrictEqual(r.rows, { Excellence: ['Jess'] })
})
t('Absent / blank options are left out of the average (they have no value)', () => {
  const res = { d: { aoas: [{ id: 1, options: [{ id: 9, value: 4 }, { id: 8, value: null }] }, { id: 2, options: [{ id: 9, value: 2 }] }, { id: 3, options: [{ id: 8, value: null }] }], entities: [{ id: 5, results: [{ id: 1, result: 9 }, { id: 2, result: 9 }, { id: 3, result: 8 }] }, { id: 6, results: [{ id: 3, result: 8 }] }] } }
  const a = run([], [], {}).fn.progressAverages(res)
  assert.strictEqual(a[5], 3); assert(!(6 in a), 'a student with only Absent has no GPA')
})
t('only ONE GPA request per class, however many students', () => {
  const st = [1, 2, 3, 4].map(i => ent(i, 'S' + i, GRADE.WA)), per = { 1: ok, 2: ok, 3: ok, 4: ok }
  const r = run(st, [task('KAT 1', per), task('Exam', per)], { 1: 4, 2: 4, 3: 4, 4: 4 })
  assert.strictEqual(r.calls.filter(c => /GetResultsByCycleAndActivity/.test(c.url)).length, 1)
  assert.strictEqual(r.calls.filter(c => /GetPublishedCycles/.test(c.url)).length, 1)
})
t('the same class shown again (e.g. re-rendered) does not ask Compass again; Refresh clears the cache', () => {
  const r = run([ent(1, 'A', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 4 })
  r.again(); r.again()
  assert.strictEqual(r.calls.filter(c => /GetResultsByCycleAndActivity/.test(c.url)).length, 1)
})
t('the panel names the Progress Report the GPA came from', () => {
  const r = run([ent(1, 'A', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 4 })
  assert(r.source.includes('Progress Report - Term Four 2026'), r.source)
  assert(r.diag().includes('GPA source: class average from "Progress Report - Term Four 2026"'))
})
t('open cycles count too (Term Four still open, not yet published)', () => {
  const r = run([ent(1, 'A', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 4 }, { published: [PUBLISHED[0]], open: [PUBLISHED[1]] })
  assert.deepStrictEqual(r.rows, { Excellence: ['A'] })
})
t('Progress Report list cannot be loaded -> clear reason, no award', () => {
  const r = run([ent(1, 'A', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 4 }, { cyclesFail: true })
  assert.deepStrictEqual(r.rows, {}); assert(/Progress Report list could not be loaded/.test(r.why[0]), r.why[0])
})
t('no Progress Report has started in this semester -> clear reason', () => {
  const r = run([ent(1, 'A', GRADE.WA)], [task('KAT 1', { 1: ok }), task('Exam', { 1: ok })], { 1: 4 }, { published: [{ id: 5, name: 'Progress Report - Term Four 2025', start: '2025-10-06' }] })
  assert(/no Progress Report has started in this semester/.test(r.why[0]), r.why[0])
})
t('picking the cycle: latest one inside the semester; an earlier semester\'s and a future one are ignored', () => {
  const { fn } = run([], [], {})
  const cycles = [{ id: 1, name: 'T1', start: '2026-01-27' }, { id: 2, name: 'T2', start: '2026-04-20' }, { id: 3, name: 'T3', start: '2026-07-20' }, { id: 4, name: 'T4', start: '2026-10-05' }, { id: 5, name: 'T4 2025', start: '2025-10-06' }, { id: 6, name: 'future', start: '2099-01-01' }]
  const D = fn.parseCompassDate
  assert.strictEqual(fn.pickProgressCycle(cycles, D('20/07/2026'), null, new Date('2026-12-07')).name, 'T4')
  assert.strictEqual(fn.pickProgressCycle(cycles, D('27/01/2026'), D('20/07/2026'), new Date('2026-12-07')).name, 'T2')
  assert.strictEqual(fn.pickProgressCycle(cycles, D('20/07/2026'), null, new Date('2026-08-01')).name, 'T3')
  assert.strictEqual(fn.pickProgressCycle([], D('20/07/2026'), null, new Date()), null)
})
t('Compass dates: dd/mm/yyyy text and ISO dates both parse; junk gives null', () => {
  const D = run([], [], {}).fn.parseCompassDate
  assert.strictEqual(D('20/07/2026').getMonth(), 6); assert.strictEqual(D('20/07/2026').getDate(), 20)
  assert.strictEqual(D('2026-10-05').getFullYear(), 2026); assert.strictEqual(D(''), null); assert.strictEqual(D(undefined), null); assert.strictEqual(D('nonsense'), null)
})
console.log(`\n${pass} passed`)
