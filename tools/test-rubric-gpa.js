// Tests the GPA in the Advisory Rubric Calculator (class-dashboard.js): the score bands
// and the overall Progress Report average, with FICTIONAL data and a fake Compass (no network).
//
// Run from the repo root:
//   npm install --no-save jquery@3.7.1 jsdom@24
//   node tools/test-rubric-gpa.js
// RC_FILE=<path> tests a different copy of class-dashboard.js (mutation checks).
const fs = require('fs'), path = require('path'), assert = require('assert')
const file = process.env.RC_FILE || path.join(__dirname, '..', 'class-dashboard.js')
const src = fs.readFileSync(file, 'utf8')
const a = src.indexOf('var GPA_THRESHOLDS'), b = src.indexOf('// ── API')
assert(a > 0 && b > a, 'could not locate GPA_THRESHOLDS')
const { JSDOM } = require('jsdom')
const dom = new JSDOM('<body></body>'), $ = require('jquery')(dom.window)
const { score, parseCompassDate, pickProgressCycle, progressAverages, overallFromClasses } = new Function('$', src.slice(a, b) + '; return { score: function(v) { return scoreFromThresholds(v, GPA_THRESHOLDS) }, parseCompassDate: parseCompassDate, pickProgressCycle: pickProgressCycle, progressAverages: progressAverages, overallFromClasses: overallFromClasses }')($)
const asyncCode = src.slice(src.indexOf('// Progress cycles (published + open)'), src.indexOf('// Per-student Chronicle feed'))
assert(asyncCode.includes('function getOverallGPA'), 'could not locate the GPA lookup code')
const showCode = src.slice(src.indexOf('function showGpaProblem'), src.indexOf('// ── Behaviour'))
assert(showCode.includes('function loadGPA'), 'could not locate loadGPA')

let pass = 0, chain = Promise.resolve()
function t(name, fn) { chain = chain.then(async () => { try { await fn(); pass++; console.log('PASS', name) } catch (e) { console.log('FAIL', name, '\n   ', e.message); process.exitCode = 1 } }) }
t('3.75 exactly scores 4 (matches the awards bar)', () => assert.strictEqual(score(3.75), 4))
t('just below 3.75 scores 3', () => { assert.strictEqual(score(3.7499), 3); assert.strictEqual(score(3.74), 3) })
t('above 3.75 up to 4 scores 4', () => { assert.strictEqual(score(3.76), 4); assert.strictEqual(score(4), 4) })
t('3 band: above 3.5 up to below 3.75', () => { assert.strictEqual(score(3.6), 3); assert.strictEqual(score(3.5001), 3) })
t('3.5 exactly is still 2 (band is "above 3.5")', () => assert.strictEqual(score(3.5), 2))
t('2 band: above 2.5', () => { assert.strictEqual(score(3.0), 2); assert.strictEqual(score(2.6), 2) })
t('2.5 exactly and below score 1', () => { assert.strictEqual(score(2.5), 1); assert.strictEqual(score(0), 1) })
t('the tooltip describes the same bands', () => {
  const m = /'GPA': +'([^']+)'/.exec(src); assert(m, 'tooltip not found')
  assert(m[1].includes('4=3.75 or higher') && m[1].includes('3=above 3.5') && m[1].includes('2=above 2.5'), m[1])
})
// ── The overall Progress Report average ──
const opt = (id, v) => ({ id, value: v })
// a class result for fictional students: avgs = { userId: average }, as one Area of Assessment whose option value is the average
const classResult = avgs => ({ d: { aoas: [{ id: 1, options: Object.entries(avgs).map(([u, v]) => opt(+u, v)) }], entities: Object.entries(avgs).map(([u]) => ({ id: +u, results: [{ id: 1, result: +u }] })) } })

t('REPORTED CASE (Year 9 student, Term Four 2026): eight class averages from the grid -> 3.53, the grid\'s bottom-right Performance Avg.', () => {
  // class "Avg." column as read from the grid: 3.75, 4, 3.25, 4, 3.25, 3.38, 3.5, 3.13 (shown rounded; 3.375 and 3.125 underneath)
  const o = overallFromClasses([3.75, 4, 3.25, 4, 3.25, 3.375, 3.5, 3.125], 8, 0, 'Progress Report - Term Four 2026')
  assert.strictEqual(o.avg.toFixed(2), '3.53'); assert.strictEqual(o.classes, 8); assert.strictEqual(score(o.avg), 3)
})
t('REPORTED CASE: eight class averages 3.125, 3.625, 3.375, 2.125, 3.75, 4, 2.625, 1.375 -> overall 3.00, not 2.60', () => {
  const o = overallFromClasses([3.125, 3.625, 3.375, 2.125, 3.75, 4, 2.625, 1.375], 8, 0, 'Term Four')
  assert.strictEqual(o.avg, 3); assert.strictEqual(o.classes, 8); assert.strictEqual(score(o.avg), 2)
})
t('one class row: Consistently x6, Usually x2 = 3.75', () => {
  const aoas = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, options: [opt(100, 4), opt(101, 3)] }))
  const res = { d: { aoas, entities: [{ id: 1, results: [100, 100, 101, 101, 100, 100, 100, 100].map((r, i) => ({ id: i + 1, result: r })) }] } }
  assert.strictEqual(progressAverages(res)[1], 3.75)
})
t('Absent (no value) is left out; a student with only Absent has no average', () => {
  const res = { d: { aoas: [{ id: 1, options: [opt(9, 4), opt(8, null)] }, { id: 2, options: [opt(8, null)] }], entities: [{ id: 5, results: [{ id: 1, result: 9 }, { id: 2, result: 8 }] }, { id: 6, results: [{ id: 2, result: 8 }] }] } }
  const a = progressAverages(res); assert.strictEqual(a[5], 4); assert(!(6 in a))
})
t('no class averages at all -> no overall (avg null)', () => assert.strictEqual(overallFromClasses([], 3, 0, 'T').avg, null))
t('picks the latest Progress Report that has started; future and undated ones are ignored', () => {
  const cycles = [{ id: 1, name: 'T3', start: '2026-07-20' }, { id: 2, name: 'T4', start: '2026-10-05' }, { id: 3, name: 'Future', start: '2099-01-01' }, { id: 4, name: 'Undated' }]
  assert.strictEqual(pickProgressCycle(cycles, new Date('2026-12-07')).name, 'T4')
  assert.strictEqual(pickProgressCycle(cycles, new Date('2026-08-01')).name, 'T3')
  assert.strictEqual(pickProgressCycle([], new Date()), null)
})
t('Compass dates: dd/mm/yyyy and ISO parse, junk is null', () => {
  assert.strictEqual(parseCompassDate('20/07/2026').getMonth(), 6); assert.strictEqual(parseCompassDate('2026-10-05').getFullYear(), 2026)
  assert.strictEqual(parseCompassDate(''), null); assert.strictEqual(parseCompassDate('nonsense'), null)
})

// Fake Compass + the real lookup code
function lookup(world) {
  const calls = [], flight = { now: 0, max: 0 }
  const compassPost = (url, payload) => {
    calls.push({ url, payload }); const d = $.Deferred()
    if (/GetPublishedCycles/.test(url)) world.cyclesFail ? d.reject({ status: 500 }) : d.resolve({ d: world.published || [{ id: 11, name: 'Progress Report - Term Three 2026', start: '2026-07-20' }, { id: 12, name: 'Progress Report - Term Four 2026', start: '2026-10-05' }] })
    else if (/GetOpenCycles/.test(url)) world.cyclesFail ? d.reject({ status: 500 }) : d.resolve({ d: [] })
    else if (/GetResultsByCycleAndActivity/.test(url)) {
      flight.now++; flight.max = Math.max(flight.max, flight.now)
      setTimeout(() => { flight.now--; const r = (world.results || {})[payload.entityId]; r === 'fail' ? d.reject({ status: 500 }) : d.resolve(classResult(r || {})) }, 2)
    } else d.reject({ status: 404 })
    return d.promise()
  }
  const getTasks = u => { const d = $.Deferred(); world.tasksFail ? d.reject({ status: 500 }) : d.resolve({ d: { data: (world.tasks || {})[u] || [] } }); return d.promise() }
  const fn = new Function('$', 'compassPost', 'getTasks', src.slice(a, b) + asyncCode + '; return getOverallGPA')($, compassPost, getTasks)
  const att = () => { const d = $.Deferred(); world.attFail ? d.reject({ status: 500 }) : d.resolve({ d: world.attendance || [] }); return d.promise() }
  const ask = u => new Promise(res => fn(u, world.noAtt ? undefined : att()).then(r => res({ ok: r }), x => res({ rejected: x })))
  return { ask, calls, flight }
}
const tk = id => ({ activityId: id, name: 'task' })

t('overall = average of the student\'s class averages on the LATEST Progress Report, one request per class', async () => {
  const L = lookup({ tasks: { 1: [tk(100), tk(100), tk(200), tk(300)], 2: [tk(100), tk(200)] }, results: { 100: { 1: 4, 2: 3 }, 200: { 1: 3, 2: 2 }, 300: { 1: 2 } } })
  const r1 = (await L.ask(1)).ok, r2 = (await L.ask(2)).ok
  assert.strictEqual(r1.avg, 3); assert.strictEqual(r1.classes, 3); assert.strictEqual(r1.cycleName, 'Progress Report - Term Four 2026')
  assert.strictEqual(r2.avg, 2.5); assert.strictEqual(r2.classes, 2)
  const reqs = L.calls.filter(c => /GetResultsByCycleAndActivity/.test(c.url))
  assert.strictEqual(reqs.length, 3, 'classes 100, 200, 300 once each, shared by both students')
  assert(reqs.every(c => c.payload.cycleId === 12), 'latest cycle only')
  assert.strictEqual(L.calls.filter(c => /GetPublishedCycles/.test(c.url)).length, 1)
})
t('a class where the student has no result is skipped and not counted', async () => {
  const L = lookup({ tasks: { 1: [tk(100), tk(200)] }, results: { 100: { 1: 4 }, 200: { 9: 1 } } })
  const r = (await L.ask(1)).ok; assert.strictEqual(r.avg, 4); assert.strictEqual(r.classes, 1); assert.strictEqual(r.asked, 2)
})
t('a class that fails to load is counted as missing, and the rest still give an average', async () => {
  const L = lookup({ tasks: { 1: [tk(100), tk(200)] }, results: { 100: { 1: 3 }, 200: 'fail' } })
  const r = (await L.ask(1)).ok; assert.strictEqual(r.avg, 3); assert.strictEqual(r.failed, 1); assert.strictEqual(r.asked, 2)
})
t('never more than 4 class lookups at once', async () => {
  const tasks = Array.from({ length: 12 }, (_, i) => tk(500 + i)); const results = {}; tasks.forEach(x => results[x.activityId] = { 1: 3 })
  const L = lookup({ tasks: { 1: tasks }, results })
  const r = (await L.ask(1)).ok; assert.strictEqual(r.classes, 12); assert(L.flight.max <= 4 && L.flight.max >= 1, 'max in flight ' + L.flight.max)
})
t('tasks with no class id -> says the classes could not be found (no made-up number)', async () => {
  const r = (await lookup({ tasks: { 1: [{ name: 'x' }] } }).ask(1)).ok
  assert.strictEqual(r.avg, null); assert(/classes could not be found/.test(r.problem), r.problem)
})
t('Progress Report list cannot be loaded -> clear problem', async () => {
  const r = (await lookup({ cyclesFail: true, tasks: { 1: [tk(100)] } }).ask(1)).ok
  assert.strictEqual(r.avg, null); assert(/Progress Report list could not be loaded/.test(r.problem), r.problem)
})
t('no Progress Report has started -> clear problem', async () => {
  const r = (await lookup({ published: [{ id: 1, name: 'Future', start: '2099-01-01' }], tasks: { 1: [tk(100)] } }).ask(1)).ok
  assert(/no Progress Report has started/.test(r.problem), r.problem)
})
t('the student\'s task list failing is reported as a failed request', async () => {
  const r = await lookup({ tasksFail: true }).ask(1); assert(r.rejected && r.rejected.status === 500)
})

t('classes with NO learning tasks are found from the attendance summary and counted in the overall', async () => {
  const L = lookup({ tasks: { 1: [tk(100)] }, attendance: [{ aid: 100, an: 'A' }, { aid: 200, an: 'B' }, { aid: 300, an: 'C' }, { aid: 0, an: 'School Activities' }, { aid: -1, an: 'Events' }],
    results: { 100: { 1: 4 }, 200: { 1: 3 }, 300: { 1: 2 } } })
  const r = (await L.ask(1)).ok
  assert.strictEqual(r.avg, 3); assert.strictEqual(r.classes, 3); assert.strictEqual(r.asked, 3, 'aid 0 and -1 are not classes; 100 is not asked twice')
})
t('attendance summary fails -> the task classes still give a GPA (no crash)', async () => {
  const r = (await lookup({ attFail: true, tasks: { 1: [tk(100)] }, results: { 100: { 1: 3.5 } } }).ask(1)).ok
  assert.strictEqual(r.avg, 3.5)
})
t('no tasks at all but attendance has classes -> GPA still works', async () => {
  const r = (await lookup({ tasks: { 1: [] }, attendance: [{ aid: 7 }], results: { 7: { 1: 3 } } }).ask(1)).ok
  assert.strictEqual(r.avg, 3)
})
t('a class from attendance with no Progress Report result for the student is skipped, not counted as zero', async () => {
  const r = (await lookup({ tasks: { 1: [] }, attendance: [{ aid: 7 }, { aid: 8 }], results: { 7: { 1: 4 }, 8: { 9: 1 } } }).ask(1)).ok
  assert.strictEqual(r.avg, 4); assert.strictEqual(r.classes, 1)
})

// What the cell shows
function cell(g) {
  const d = new JSDOM('<body><table><tr class="dash1"><td class="gpa"></td><td class="total"></td></tr></table></body>'), $$ = require('jquery')(d.window)
  const recorded = []
  const f = new Function('$', 'recordScore', 'scoreBadge', 'scoreFromThresholds', 'GPA_THRESHOLDS', 'window', showCode + '; return loadGPA')($$, (u, c, s) => recorded.push(s),
    s => $$('<span>').addClass('score-badge').text(s >= 1 && s <= 4 ? s : '?'), (v, th) => { for (const [m, sc] of th) if (v >= m) return sc; return 1 }, [[3.75, 4], [3.5001, 3], [2.5001, 2]], { console: { error() {} } })
  f.call({ user: 1 }, g)
  return { gpa: $$('.gpa').text(), total: $$('.total').text(), recorded, title: $$('.gpa .detail-text').attr('title') }
}
t('the cell shows the GPA, how many classes counted, and which Progress Report', () => {
  const c = cell(overallFromClasses([4, 3.5, 3.75], 3, 0, 'Progress Report - Term Four 2026'))
  assert(/GPA 3\.75 · 3 classes/.test(c.gpa), c.gpa); assert.deepStrictEqual(c.recorded, [4]); assert(c.title.includes('Term Four 2026'))
})
t('classes that failed are shown as missing in the cell', () => {
  const c = cell(overallFromClasses([3], 4, 2, 'T')); assert(/2 classes missing/.test(c.gpa), c.gpa)
})
t('a problem shows its reason and marks Total incomplete, and records no score', () => {
  const c = cell({ avg: null, classes: 0, asked: 0, failed: 0, cycleName: '', problem: 'the Progress Report list could not be loaded' })
  assert(/GPA unavailable: the Progress Report list could not be loaded/.test(c.gpa), c.gpa); assert(/Incomplete/.test(c.total)); assert.deepStrictEqual(c.recorded, [])
})
t('genuinely no results -> No data (the old behaviour: scores 1)', () => {
  const c = cell(overallFromClasses([], 3, 0, 'T')); assert(/No data/.test(c.gpa)); assert.deepStrictEqual(c.recorded, [1])
})
t('the old overall-graph call is gone', () => assert(!/GetOverallGraphData/.test(src)))

chain.then(() => console.log(`\n${pass} passed`))
