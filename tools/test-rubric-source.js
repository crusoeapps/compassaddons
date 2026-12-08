// Tests where the Advisory Rubric Calculator (class-dashboard.js) reads from, with FICTIONAL data and a fake
// Compass (no network): which semester's tasks are used, and the calendar fallback when Compass returns HTTP 500.
//
// Run from the repo root:  node tools/test-rubric-source.js
// RC_FILE=<path> tests a different copy (mutation checks).
const fs = require('fs'), path = require('path'), assert = require('assert')
const file = process.env.RC_FILE || path.join(__dirname, '..', 'class-dashboard.js')
const src = fs.readFileSync(file, 'utf8')
const cut = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert(a > 0 && b > a, 'cannot find ' + from); return src.slice(a, b) }
const { JSDOM } = require('jsdom')
const $ = require('jquery')(new JSDOM('<body></body>').window)

// ── which semester's tasks ──
const pick = new Function(cut('function isStepUp', 'function fetchTasks') + '; return pickSemesterGroup')()
const g = (id, name, isRelevant) => ({ id, name, isRelevant: !!isRelevant })
const dec = new Date(2026, 11, 8), mar = new Date(2026, 2, 8)
let pass = 0, chain = Promise.resolve()
function t(name, fn) { chain = chain.then(async () => { try { await fn(); pass++; console.log('PASS', name) } catch (e) { console.log('FAIL', name, '\n   ', e.message); process.exitCode = 1 } }) }
t('uses the current (relevant) timetable cycle, even over a group with a matching semester name', () => {
  assert.strictEqual(pick([g(1, 'Semester 2 2026'), g(2, 'Timetable Term 4', true)], dec).id, 2)
  assert.strictEqual(pick([g(1, 'Semester 1 2026'), g(2, 'Semester 2 2026', true)], dec).id, 2)
})
t('never a Step Up timetable, even when Compass flags it as current: uses the semester timetable', () => {
  const groups = [g(1, 'Step Up 2026', true), g(2, 'Semester 2 2026'), g(3, 'Semester 1 2026')]
  assert.strictEqual(pick(groups, dec).id, 2)
  assert.strictEqual(pick([g(1, 'Step-Up Timetable', true), g(2, '2026 Semester 2')], dec).id, 2)
  assert.strictEqual(pick([g(1, 'STEPUP 2026', true), g(2, 'Semester 2 2026')], dec).id, 2)
})
t('a Step Up group is skipped but the real current one still wins', () => {
  assert.strictEqual(pick([g(1, 'Step Up 2026'), g(2, 'Semester 2 2026', true)], dec).id, 2)
})
t('only Step Up groups -> nothing (the caller reports it, it does not read Step Up)', () => {
  assert.strictEqual(pick([g(1, 'Step Up 2026', true)], dec), null)
})
t('no relevant group: falls back to the group named for this semester ("2026 Semester 2", "Sem 2 26")', () => {
  assert.strictEqual(pick([g(1, '2026 Semester 1'), g(2, '2026 Semester 2')], dec).id, 2)
  assert.strictEqual(pick([g(1, 'Sem 1 26'), g(2, 'Sem 2 26')], dec).id, 2)
  assert.strictEqual(pick([g(1, 'Semester 1 2026'), g(2, 'Semester 2 2026')], mar).id, 1)
})
t('last year\'s Semester 2 is never picked by name', () => assert.strictEqual(pick([g(4, 'Semester 2 2025')], dec), null))
t('"Semester 20" or digits inside other numbers do not match by name', () => {
  assert.strictEqual(pick([g(1, 'Semester 20 2026'), g(2, 'Semester 2 12026')], dec), null)
})
t('nothing suitable -> null (the caller reports it)', () => assert.strictEqual(pick([], dec), null))

// ── calendar fallback ──
function run(behave) {
  const calls = []
  const compassPost = (url, body) => {
    calls.push(body); const d = $.Deferred()
    setTimeout(() => { const r = behave(body); r.ok !== undefined ? d.resolve(r.ok) : d.reject({ status: r.fail }) }, 0)
    return d.promise()
  }
  const code = cut('function ymd', '// Keyword groups') + cut('function getUserEventsWithFallback', 'var classEventGroups')
  const fn = new Function('$', 'compassPost', 'window', code + '; return getUserEventsWithFallback')($, compassPost, { console: { warn() {} } })
  return { go: () => fn(7), calls }
}
const ev = title => ({ title, activityType: 2, start: '2026-03-02T00:00:00' })
t('whole-year request works: one request, events returned', async () => {
  const r = run(() => ({ ok: { d: [ev('Camp')] } })); const res = await r.go()
  assert.strictEqual(r.calls.length, 1); assert.strictEqual(res.d.length, 1)
})
t('whole-year HTTP 500 -> asks month by month and joins the events', async () => {
  const r = run(b => b.limit === 5000 ? { fail: 500 } : { ok: { d: [ev('Excursion ' + b.startDate)] } })
  const res = await r.go()
  const months = new Date().getMonth() + 1 // January up to this month
  assert.strictEqual(r.calls.length, 1 + months); assert.strictEqual(res.d.length, months)
  assert(r.calls.slice(1).every(b => b.limit === 500 && b.startDate.slice(0, 7) === b.endDate.slice(0, 7)))
  assert.strictEqual(r.calls[1].startDate, new Date().getFullYear() + '-01-01')
})
t('a month that still fails -> reported as a failure, not a quiet partial count', async () => {
  const r = run(b => b.limit === 5000 || b.startDate.slice(5, 7) === '01' ? { fail: 500 } : { ok: { d: [ev('x')] } })
  await assert.rejects(r.go(), e => e.status === 500)
})
chain.then(() => console.log(`\n${pass} passed`))
