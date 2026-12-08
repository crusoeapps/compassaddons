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
