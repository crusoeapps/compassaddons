// Tests the "marked submitted on a task but report shows 'Not Submitted'" and
// "Not Assessed" checks in reports-check.js (processReportIssues) with
// FICTIONAL students and tasks (no real data, no network).
//
// Run from the repo root:
//   npm install --no-save jquery@3.7.1 jsdom@24
//   node tools/test-mismatch.js
// RC_FILE=<path> tests a different copy of reports-check.js (mutation checks).
const fs = require('fs'), path = require('path'), assert = require('assert')
const { JSDOM } = require('jsdom')
const file = process.env.RC_FILE || path.join(__dirname, '..', 'reports-check.js')
const src = fs.readFileSync(file, 'utf8')
function slice(from, to) {
  const a = src.indexOf(from), b = src.indexOf(to, a)
  assert(a >= 0 && b > a, 'could not locate: ' + from)
  return src.slice(a, b)
}
const code = slice('function tasksForCycle', 'function getMinTasks') + '\n' +
  slice('      function processReportIssues', '      // ── Loading, failing and refreshing this class ──')

const CYCLE = 7
const SUB = 3, LATE = 4, NONE = 1, OVERDUE = 2

function run(tasks, entities) {
  const dom = new JSDOM('<body></body>'), $ = require('jquery')(dom.window)
  const found = []
  const group = { add(key, name, sev) { found.push({ key, name }) } }
  const fn = new Function('$', 'cycleId', 'ltGroup', 'semGroup', 'markSeverity', 'elemDiv', code + '; return processReportIssues')(
    $, CYCLE, group, { add() {} }, () => {}, $('<div>'))
  fn({ d: { entities } }, { d: { data: tasks } })
  return found
}
const task = (title, per, extra = {}) => ({
  name: title, taskTitleOnReport: title,
  semesterReportCycles: [{ includeInSemesterReports: true, reportCycleId: CYCLE }],
  students: Object.entries(per).map(([userId, status]) => ({ userId: +userId, submissionStatus: status })), ...extra })
const line = (itemName, displayValue, name = 'Grading: Achievement') => ({ name, itemName, displayValue, value: displayValue })
const student = (id, lines) => ({ id, name: 'S' + id, results: lines })

const KAT1 = 'Key Assessment Task 1: Networks', KAT2 = 'Key Assessment Task 2: Pythagoras', KAT3 = 'Key Assessment Task 3: Linear Relations', EXAM = 'Semester 2 Exam'
const mismatches = f => f.filter(x => x.key.includes("marked submitted"))   // exact and counted messages both say this
const counted = x => x.key.includes("more 'Not Submitted' lines")           // the 'can't tell which task' wording

const notAssessed = f => f.filter(x => x.key.includes("'Not Assessed'"))

let pass = 0
function t(name, fn) { try { fn(); pass++; console.log('PASS', name) } catch (e) { console.log('FAIL', name, '\n   ', e.message); process.exitCode = 1 } }

// S1 submitted KAT1 only; KAT2, KAT3 and the exam are genuinely Not Submitted.
t('S1: not flagged for tasks never submitted (submitted a different task)', () => {
  const tasks = [task(KAT1, { 1: SUB }), task(KAT2, { 1: NONE }), task(KAT3, { 1: OVERDUE }), task(EXAM, { 1: NONE })]
  const f = run(tasks, [student(1, [line(KAT1, 'Working At Expected Level'), line(KAT2, 'Not Submitted'), line(KAT3, 'Not Submitted'), line(EXAM, 'Not Submitted', 'Performance')])])
  assert.deepStrictEqual(mismatches(f), [])
})
// S2 has KAT3 marked submitted but the report line says Not Submitted.
t('S2: flagged for KAT3 only, and the message names the task', () => {
  const tasks = [task(KAT1, { 2: SUB }), task(KAT2, { 2: SUB }), task(KAT3, { 2: SUB })]
  const f = run(tasks, [student(2, [line(KAT1, 'Working Below Expected Level'), line(KAT2, 'Working Below Expected Level'), line(KAT3, 'Not Submitted')])])
  const m = mismatches(f)
  assert.strictEqual(m.length, 1); assert(m[0].key.startsWith(KAT3), m[0].key)
  assert(!m[0].key.includes('false alarm'))
  assert(m[0].key.includes('press Refresh') && m[0].key.includes('regenerating in Compass'))
})
t('S2: a late submission (status 4) is flagged too', () => {
  const f = run([task(KAT3, { 2: LATE })], [student(2, [line(KAT3, 'Not Submitted')])])
  assert.strictEqual(mismatches(f).length, 1)
})
t('S3: submitted nothing, Not Submitted everywhere -> not flagged', () => {
  const tasks = [task(KAT1, { 3: NONE }), task(KAT2, { 3: NONE }), task(KAT3, { 3: NONE }), task(EXAM, { 3: NONE })]
  const f = run(tasks, [student(3, [line(KAT1, 'Not Submitted'), line(KAT3, 'Not Submitted'), line(EXAM, 'Not Submitted', 'Performance')])])
  assert.deepStrictEqual(mismatches(f), [])
})
t('S4: Not Assessed is flagged per field, and is not a mismatch', () => {
  const tasks = [task(KAT1, { 4: NONE }), task(KAT2, { 4: SUB })]
  const f = run(tasks, [student(4, [line(KAT1, 'Not Assessed'), line(KAT2, 'Not Assessed'), line(EXAM, 'Not Assessed', 'Performance')])])
  assert.deepStrictEqual(mismatches(f), [])
  const keys = notAssessed(f).map(x => x.key)
  assert(keys.some(k => k.startsWith('Grading: Achievement:')) && keys.some(k => k.startsWith('Performance:')), keys.join())
  assert.strictEqual(new Set(notAssessed(f).map(x => x.key)).size, 2)
})
t('exam: flagged only when the exam task itself is submitted', () => {
  const tasks = [task(EXAM, { 5: SUB, 6: NONE })]
  const f = run(tasks, [student(5, [line(EXAM, 'Not Submitted', 'Performance')]), student(6, [line(EXAM, 'Not Submitted', 'Performance')])])
  assert.deepStrictEqual(mismatches(f).map(x => x.name), ['S5'])
})
t('task title matching ignores case and extra spaces', () => {
  const f = run([task(KAT3, { 7: SUB })], [student(7, [line('  key   assessment TASK 3: linear relations ', 'Not Submitted')])])
  assert.strictEqual(mismatches(f).length, 1); assert(!mismatches(f)[0].key.includes('false alarm'))
})
t('repeated task name: not flagged while one of the copies is unsubmitted; flagged once every copy is submitted', () => {
  const tasks = [task(KAT1, { 8: SUB, 9: NONE }), task(KAT1, { 8: NONE, 9: NONE }), task(KAT2, { 9: SUB })]
  assert.deepStrictEqual(mismatches(run(tasks, [student(8, [line(KAT1, 'Not Submitted')]), student(9, [line(KAT1, 'Not Submitted')])])), [])
  const m = mismatches(run([task(KAT1, { 15: SUB }), task(KAT1, { 15: SUB })], [student(15, [line(KAT1, 'Not Submitted')])]))
  assert.strictEqual(m.length, 1); assert(counted(m[0]), m[0].key)
})
t('no matching task: flagged only when the report has more Not Submitted lines than unsubmitted tasks', () => {
  const tasks = [task(KAT1, { 10: SUB, 11: NONE })]
  const f = run(tasks, [student(10, [line('Some other item', 'Not Submitted')]), student(11, [line('Some other item', 'Not Submitted')])])
  const m = mismatches(f)
  assert.deepStrictEqual(m.map(x => x.name), ['S10'])   // S11 really has an unsubmitted task, so the line is explained
  assert(counted(m[0]), m[0].key)
})
t('line with no itemName is counted the same way', () => {
  const f = run([task(KAT1, { 12: SUB })], [student(12, [{ name: 'Grading: Achievement', displayValue: 'Not Submitted', value: 'x' }])])
  assert.strictEqual(mismatches(f).length, 1); assert(counted(mismatches(f)[0]))
})
t("tasks from another semester cycle are ignored", () => {
  const other = task(KAT1, { 13: SUB }); other.semesterReportCycles[0].reportCycleId = 99
  const f = run([other], [student(13, [line(KAT1, 'Not Submitted')])])
  assert.deepStrictEqual(mismatches(f), [])
})
t('a task with no Title on Report matches by its name', () => {
  const tk = task(KAT2, { 14: SUB }); tk.taskTitleOnReport = undefined
  const f = run([tk], [student(14, [line(KAT2, 'Not Submitted')])])
  assert.strictEqual(mismatches(f).length, 1); assert(!mismatches(f)[0].key.includes('false alarm'))
})

// ── Exam line whose itemName is NOT the task's title (the 10MAG2 case) ──
const EXAM_TASK = 'Semester 2 Exam 10MAT'
t('exam line with a generic itemName: student who did not sit it is not flagged', () => {
  // S20 submitted KAT1 but not the exam; the exam line's itemName is a generic label.
  const tasks = [task(KAT1, { 20: SUB }), task(EXAM_TASK, { 20: NONE })]
  const f = run(tasks, [student(20, [line(KAT1, 'Working At Expected Level'), line('Semester Exam', 'Not Submitted', 'Performance')])])
  assert.deepStrictEqual(mismatches(f), [])
})
t('exam line with a generic itemName: flagged (exact) when the exam task itself is submitted', () => {
  const tasks = [task(KAT1, { 21: SUB }), task(EXAM_TASK, { 21: SUB })]
  const f = run(tasks, [student(21, [line('Semester Exam', 'Not Submitted', 'Performance')])])
  const m = mismatches(f)
  assert.strictEqual(m.length, 1); assert(m[0].key.startsWith(EXAM_TASK), m[0].key); assert(!m[0].key.includes('false alarm'))
})
t('exam line with no itemName at all, field "Performance": uses the exam task, not the KATs', () => {
  const tasks = [task(KAT1, { 22: SUB }), task(EXAM_TASK, { 22: NONE })]
  const f = run(tasks, [student(22, [{ name: 'Performance', displayValue: 'Not Submitted', value: 'x' }])])
  assert.deepStrictEqual(mismatches(f), [])
})
t('several exam tasks: the exam line is explained by an unsubmitted exam; flagged only when every exam is submitted', () => {
  const tasks = [task('Exam A', { 23: SUB, 24: NONE, 27: SUB }), task('Exam B', { 23: NONE, 24: NONE, 27: SUB }), task(KAT1, { 24: SUB })]
  const f = run(tasks, [student(23, [line('Semester Exam', 'Not Submitted', 'Performance')]), student(24, [line('Semester Exam', 'Not Submitted', 'Performance')]), student(27, [line('Semester Exam', 'Not Submitted', 'Performance')])])
  const m = mismatches(f)
  assert.deepStrictEqual(m.map(x => x.name), ['S27']); assert(counted(m[0]))
})
t('no exam task in the class: an exam-looking line is counted against the other tasks', () => {
  const f = run([task(KAT1, { 25: SUB })], [student(25, [line('Semester Exam', 'Not Submitted', 'Performance')])])
  assert.strictEqual(mismatches(f).length, 1); assert(counted(mismatches(f)[0]))
})
t('a KAT line that does not match any title is explained by the unsubmitted KAT, not by the exam being submitted', () => {
  const tasks = [task(KAT1, { 26: NONE }), task(EXAM_TASK, { 26: SUB })]
  const f = run(tasks, [student(26, [line('Unknown item', 'Not Submitted')])])
  assert.deepStrictEqual(mismatches(f), [])
})

// ── The reported case (8HLTB): a flag on a student who simply missed a task ──
t('REPORTED CASE: missed one task, handed in another, report line name matches no task -> NO warning', () => {
  const tasks = [task(KAT1, { 30: SUB }), task(KAT2, { 30: NONE })]
  const f = run(tasks, [student(30, [line('Health Task A (differently named on the report)', 'Not Submitted')])])
  assert.deepStrictEqual(mismatches(f), [])
})
t('two unmatched Not Submitted lines but only one unsubmitted task -> flagged (once per field)', () => {
  const tasks = [task(KAT1, { 31: SUB }), task(KAT2, { 31: NONE }), task(KAT3, { 31: SUB })]
  const f = run(tasks, [student(31, [line('Item X', 'Not Submitted'), line('Item Y', 'Not Submitted')])])
  assert.strictEqual(mismatches(f).length, 1); assert(counted(mismatches(f)[0]))
})
t('an exact line uses up its own unsubmitted task, so an extra unmatched line is flagged', () => {
  const tasks = [task(KAT1, { 32: NONE }), task(KAT2, { 32: SUB })]
  const f = run(tasks, [student(32, [line(KAT1, 'Not Submitted'), line('Item Z', 'Not Submitted')])])
  assert.strictEqual(mismatches(f).length, 1); assert(counted(mismatches(f)[0]))
})
t('the counted warning reads in plain words and says what to do', () => {
  const f = run([task(KAT1, { 33: SUB })], [student(33, [line('Item Q', 'Not Submitted')])])
  const k = mismatches(f)[0].key
  assert(/Grading: Achievement: the report shows more 'Not Submitted' lines than this student has unsubmitted tasks/.test(k), k)
  assert(k.includes('Check the Grid View') && k.includes('press Refresh') && k.includes('regenerating in Compass'), k)
})
console.log(`\n${pass} passed`)
