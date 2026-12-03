// Tests the GPA score bands in the Advisory Rubric Calculator (class-dashboard.js)
// with plain numbers (no Compass, no data).
//
// Run from the repo root:  node tools/test-rubric-gpa.js
// RC_FILE=<path> tests a different copy of class-dashboard.js (mutation checks).
const fs = require('fs'), path = require('path'), assert = require('assert')
const file = process.env.RC_FILE || path.join(__dirname, '..', 'class-dashboard.js')
const src = fs.readFileSync(file, 'utf8')
const a = src.indexOf('var GPA_THRESHOLDS'), b = src.indexOf('// ── API')
assert(a > 0 && b > a, 'could not locate GPA_THRESHOLDS')
const { score } = new Function(src.slice(a, b) + '; return { score: function(v) { return scoreFromThresholds(v, GPA_THRESHOLDS) } }')()

let pass = 0
function t(name, fn) { try { fn(); pass++; console.log('PASS', name) } catch (e) { console.log('FAIL', name, '\n   ', e.message); process.exitCode = 1 } }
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
console.log(`\n${pass} passed`)
