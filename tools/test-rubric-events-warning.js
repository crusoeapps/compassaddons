// The Extra Curricular cell (class-dashboard.js) must say events are not checked for attendance
// until the present-only check exists. FICTIONAL data, no network.
// Run: node tools/test-rubric-events-warning.js   (RC_FILE=<path> for mutation checks)
const fs = require('fs'), path = require('path'), assert = require('assert')
const src = fs.readFileSync(process.env.RC_FILE || path.join(__dirname, '..', 'class-dashboard.js'), 'utf8')
const a = src.indexOf('var COUNTED_EVENT_GROUPS'), b = src.indexOf('// ── Event groups (calendar)')
assert(a > 0 && b > a, 'cannot find the Extra Curricular code')
const { JSDOM } = require('jsdom')
function cell(st) {
  const $ = require('jquery')(new JSDOM('<body><div class="dash1"><div class="extra-curricular"></div></div></body>').window)
  let recorded
  const f = new Function('$', 'scoreBadge', 'scoreFromThresholds', 'recordScore', src.slice(a, b) + '; return function(st) { extraCurricular[1] = st; renderExtraCurricular(1) }')(
    $, s => $('<span>').addClass('badge').text(s), (v, th) => { for (const [m, sc] of th) if (v >= m) return sc; return 1 }, (u, c, s) => { recorded = s })
  f(st)
  return { text: $('.extra-curricular').text(), warn: $('.extra-curricular .detail-text-warning').text(), score: recorded }
}
let pass = 0
function t(n, fn) { try { fn(); pass++; console.log('PASS', n) } catch (e) { console.log('FAIL', n, '\n   ', e.message); process.exitCode = 1 } }
t('calendar count: shows the warning, and the score is unchanged', () => {
  const r = cell({ calendarReady: true, groups: { Excursion: 2, Sport: 2, Other: 5 } })
  assert(/Not checked for attendance/.test(r.warn), r.warn); assert.strictEqual(r.score, 4); assert(/4 counted events/.test(r.text))
})
t('no events: also carries the warning (nothing is claimed as verified)', () => {
  const r = cell({ calendarReady: true, groups: {} }); assert(/Not checked for attendance/.test(r.warn)); assert.strictEqual(r.score, 1)
})
t('attendance-count fallback keeps its own calendar-unavailable warning', () => {
  const r = cell({ calendarFailed: 'HTTP 500', attendanceReady: true, attended: 3 })
  assert(/Calendar unavailable/.test(r.warn), r.warn)
})
console.log(`\n${pass} passed`)
// ── event field recorder ──
{
  const a2 = src.indexOf('var eventFieldInfo'), b2 = src.indexOf('var classEventGroups')
  assert(a2 > 0 && b2 > a2)
  const f = new Function(src.slice(a2, b2) + '; return { note: noteEventFields, text: eventFieldsText }')()
  t('event fields: records key names and attendance-looking values, never titles or names', () => {
    f.note({ title: 'Excursion to Zoo', userName: 'Alex Example', activityId: 5, attendanceStatus: 'Present', rollMarked: true, longTitle: 'x' })
    f.note({ title: 'Sport Carnival', attendanceStatus: 'Absent', attendanceStatusLong: 'a'.repeat(100), nested: { a: 1 }, activityType: 2 })
    const txt = f.text()
    assert(/2 events/.test(txt)); assert(/All fields: .*attendanceStatus.*rollMarked/.test(txt), txt)
    assert(/attendanceStatus = "Present" x1, "Absent" x1/.test(txt), txt); assert(/rollMarked = "true" x1/.test(txt), txt)
    assert(!/Zoo|Carnival|Alex|Example/.test(txt), 'no titles or names: ' + txt)
    assert(!/a{40}/.test(txt), 'long values are cut')
    assert(!/nested =/.test(txt), 'objects are not copied')
  })
  console.log(`\n${pass} passed (with fields)`)
}
t('the attendance summary Events row numbers are shown in the cell (numbers only, no names)', () => {
  const $ = require('jquery')(new JSDOM('<body><div class="dash1"><div class="extra-curricular"></div></div></body>').window)
  const f = new Function('$', 'scoreBadge', 'scoreFromThresholds', 'recordScore', src.slice(a, b) + '; return function(rows, st) { extraCurricular[1] = st; loadExtraCurricular(rows, 1) }')(
    $, s => $('<span>').text(s), () => 1, () => {})
  f({ d: [{ sn: 'Events', an: 'Mr Example', aid: 0, im: 12, npu: 12, ta: 0 }, { sn: 'English', im: 40, npu: 1, ta: 97 }] }, { calendarReady: true, groups: { Excursion: 2 } })
  const txt = $('.extra-curricular').text()
  assert(/Events row: .*im=12/.test(txt) && /npu=12/.test(txt) && /ta=0/.test(txt) && /aid=0/.test(txt), txt)
  assert(!/Example/.test(txt), 'no names'); assert(!/97/.test(txt), 'only the Events row')
})
