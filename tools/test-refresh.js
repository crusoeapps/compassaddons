// Tests the load / failure / refresh behaviour of reports-check.js with
// FICTIONAL data and fake Compass responses (no real data, no network).
//
// Run from the repo root:
//   npm install --no-save jquery@3.7.1 jsdom@24
//   node tools/test-refresh.js
// Exits non-zero if any check fails.
const fs = require('fs'), path = require('path'), assert = require('assert')
const { JSDOM } = require('jsdom')
const src = fs.readFileSync(process.env.RC_FILE || path.join(__dirname, '..', 'reports-check.js'), 'utf8') // RC_FILE: test a modified copy (mutation checks)

function slice(from, to) {
  const a = src.indexOf(from), b = src.indexOf(to, a)
  assert(a >= 0 && b > a, 'could not locate: ' + from)
  return src.slice(a, b)
}
const classCode = slice('// ── Loading, failing and refreshing this class ──', '\n      queueTask(loadClass)\n    })')
const statsCode = slice('  function recomputeStats()', '  // ── Top bar')
const refreshCode = slice('  function refreshAll()', '  window.rcRefreshAll')
const enrolCode = slice('  function loadEnrolments', '\n')

// jQuery 3 resolves .then() callbacks asynchronously, so tests wait a tick
// after starting a load. Tests run one after another.
let pass = 0, chain = Promise.resolve()
const tick = () => new Promise(r => setTimeout(r, 60)) // generous: .then() callbacks are async and a busy machine can be slow
function t(name, fn) {
  chain = chain.then(async () => {
    try { await fn(); pass++; console.log('PASS', name) } catch (e) { console.log('FAIL', name, '\n   ', e.message); process.exitCode = 1 }
  })
}

function setup() {
  const dom = new JSDOM('<body><div id="rc-cycle-7" class="rc-cycle"></div></body>')
  const $ = require('jquery')(dom.window)
  const env = { $, calls: { report: 0, tasks: 0, enrol: 0 }, done: 0, queued: [], renderCalls: 0, plan: {}, stats: null, cacheCleared: false }
  env.staffBody = $('<div>').appendTo('#rc-cycle-7')
  env.pill = $('<div class="rc-staff-pill loading">').text('Loading…').appendTo('body')
  env.pf = $('<div>').appendTo('body')
  env.state = { count: 0, total: 0 }
  // Fake Compass requests: plan.<name> = 'ok' or an HTTP status number
  const req = (name) => () => {
    env.calls[name]++
    const d = $.Deferred(), p = env.plan[name]
    typeof p === 'number' ? d.reject({ status: p }) : d.resolve({ d: name === 'enrol' ? [{ uid: 1 }] : {} }, 'success', {})
    return d
  }
  env.getReports = req('report'); env.getTasks = req('tasks'); env.getEnrolments = req('enrol')
  return env
}

// Builds one class the same way loadActivities does, using the real code.
function makeClass(env, opts = {}) {
  const $ = env.$
  const actDiv = $('<div class="rc-activity">').appendTo(env.staffBody)
  const actHdr = $('<div>').appendTo(actDiv)
  const dot = $('<div class="rc-act-status-dot dot-blue">').appendTo(actHdr)
  const katsDiv = $('<div>').appendTo(actHdr), elemDiv = $('<div>').appendTo(actHdr)
  const actBody = $('<div>').appendTo(actDiv)
  const excendCounts = $('<span>')
  env.state.total++
  const body = `
    var count = state.count, total = state.total
    var storedTaskData, storedReportData, storedEnrolments
    var classGpaCache = { stale: 1 }, progressCyclesPromise = 'stale'
    var entityId = 1, activityId = 2, cycleId = 7
    function renderIssues() {
      renderCalls.n++
      if (renderOpts.throws) throw new Error('boom')
      dot.removeClass('dot-blue').addClass('dot-green')
    }
    function queueTask(fn) { fn(function() { doneCalls.n++ }) }
    var getReports = env.getReports, getTasks = env.getTasks, getEnrolments = env.getEnrolments
    ${statsCode.split('\n// ')[0]}
    ${enrolCode}
    ${classCode}
    return { loadClass: loadClass, cache: function() { return classGpaCache }, progress: function() { return progressCyclesPromise }, setCount: function(n) { count = n } }`
  const stats = { complete: 0, warning: 0, error: 0, total: 0 }
  const api = new Function('$', 'env', 'state', 'renderCalls', 'doneCalls', 'renderOpts', 'window', 'actDiv', 'actHdr', 'dot', 'katsDiv', 'elemDiv', 'actBody', 'excendCounts', 'staffBody', 'pill', 'pf', 'stats', 'updateStats', 'selectCycle', body)(
    $, env, env.state, env.renderCalls = env.renderCalls && typeof env.renderCalls === 'object' ? env.renderCalls : { n: 0 }, env.doneObj = env.doneObj || { n: 0 },
    opts, { console: { error() {} } }, actDiv, actHdr, dot, katsDiv, elemDiv, actBody, excendCounts, env.staffBody, env.pill, env.pf, env.statsObj = env.statsObj || stats, () => {}, { val: () => 7 })
  return Object.assign({ actDiv, actHdr, dot, actBody }, api, {
    err: () => actBody.find('.rc-class-error'),
    label: () => actHdr.find('.rc-loaded-at').text(),
    click: () => actHdr.find('.rc-refresh-btn').click()
  })
}
const startLoad = async (c, env) => { c.loadClass(() => { env.doneObj.n++ }); await tick() }

t('loads fine: renders once, shows Loaded time, frees the queue slot', async () => {
  const env = setup(); env.plan = { report: 'ok', tasks: 'ok', enrol: 'ok' }
  const c = makeClass(env); await startLoad(c, env)
  assert.strictEqual(env.renderCalls.n, 1)
  assert(/^Loaded \d\d:\d\d$/.test(c.label()), c.label())
  assert(c.dot.hasClass('dot-green'))
  assert.strictEqual(env.doneObj.n, 1)
  assert.strictEqual(env.pill.text(), 'Complete ✓')
})
t('a failed request names the request and HTTP status, never stays on Loading', async () => {
  const env = setup(); env.plan = { report: 'ok', tasks: 500, enrol: 'ok' }
  const c = makeClass(env); await startLoad(c, env)
  assert(c.err().is(':not([style*="display: none"])') && /Failed to load: learning tasks \(HTTP 500\)/.test(c.err().text()), c.err().text())
  assert(c.dot.hasClass('dot-red'))
  assert(/^Failed/.test(c.label()))
  assert.strictEqual(env.doneObj.n, 1, 'queue slot must be freed')
  assert.strictEqual(env.pill.text(), 'Errors')
  assert.strictEqual(env.pill.hasClass('loading'), false)
})
t('each request is named: class report and enrolments too', async () => {
  for (const [k, label] of [['report', 'class report'], ['enrol', 'enrolments']]) {
    const env = setup(); env.plan = { report: 'ok', tasks: 'ok', enrol: 'ok', [k]: 403 }
    const c = makeClass(env); await startLoad(c, env)
    assert(c.err().text().includes(`Failed to load: ${label} (HTTP 403)`), c.err().text())
  }
})
t('an error thrown while reading the data is reported and does not stick on Loading', async () => {
  const env = setup(); env.plan = { report: 'ok', tasks: 'ok', enrol: 'ok' }
  const c = makeClass(env, { throws: true }); await startLoad(c, env)
  assert(/could not read the data \(boom\)/.test(c.err().text()), c.err().text())
  assert(c.dot.hasClass('dot-red'))
  assert.strictEqual(env.doneObj.n, 1)
  assert.strictEqual(env.pill.hasClass('loading'), false)
})
t('Refresh refetches all three requests and clears the GPA cache', async () => {
  const env = setup(); env.plan = { report: 'ok', tasks: 'ok', enrol: 'ok' }
  const c = makeClass(env); await startLoad(c, env)
  assert.deepStrictEqual(env.calls, { report: 1, tasks: 1, enrol: 1 })
  c.click(); await tick()
  assert.deepStrictEqual(env.calls, { report: 2, tasks: 2, enrol: 2 })
  assert.deepStrictEqual(c.cache(), {}, 'GPA cache must be emptied'); assert.strictEqual(c.progress(), null, 'Progress Report list must be fetched again')
  assert.strictEqual(env.renderCalls.n, 2)
})
t('Retry after a failure recovers: error hidden, dot and pill update', async () => {
  const env = setup(); env.plan = { report: 'ok', tasks: 500, enrol: 'ok' }
  const c = makeClass(env); await startLoad(c, env)
  assert(c.dot.hasClass('dot-red'))
  env.plan.tasks = 'ok'
  c.err().find('.rc-retry-btn').click(); await tick()
  assert.strictEqual(c.err().css('display'), 'none')
  assert(c.dot.hasClass('dot-green') && !c.dot.hasClass('dot-red'))
  assert(/^Loaded/.test(c.label()))
  assert.strictEqual(env.pill.text(), 'Complete ✓')
})
t('one failed class does not stop the others; pill waits for all', async () => {
  const env = setup(); env.plan = { report: 'ok', tasks: 'ok', enrol: 'ok' }
  const bad = makeClass(env), good = makeClass(env)
  env.plan.tasks = 500; await startLoad(bad, env)
  assert.strictEqual(env.pill.text(), 'Loading…', 'other class not finished yet')
  env.plan.tasks = 'ok'; await startLoad(good, env)
  assert.strictEqual(env.doneObj.n, 2)
  assert(good.dot.hasClass('dot-green') && bad.dot.hasClass('dot-red'))
  assert.strictEqual(env.pill.text(), 'Errors')
})
t('Refresh never double-counts a class in the progress bar', async () => {
  const env = setup(); env.plan = { report: 'ok', tasks: 'ok', enrol: 'ok' }
  const c = makeClass(env); await startLoad(c, env)
  const w = env.pf.css('width'); c.click(); await tick(); c.click(); await tick()
  assert.strictEqual(env.pf.css('width'), w); assert.strictEqual(w, '100%')
})
t('switching back to a loaded semester: counters rebuilt from the class dots', () => {
  const env = setup(); const $ = env.$
  ;['dot-red', 'dot-amber', 'dot-green', 'dot-green'].forEach(cls => $('<div class="rc-activity">').append($('<div>').addClass('rc-act-status-dot ' + cls)).appendTo('#rc-cycle-7'))
  const out = new Function('$', 'selectCycle', 'updateStats', statsCode + '; var r; updateStats = function() { r = stats }; recomputeStats(); return r')($, { val: () => 7 }, () => {})
  assert.deepStrictEqual(out, { complete: 2, warning: 1, error: 1, total: 4 })
})
t('page Refresh drops the semester block, clears queue and GPA caches, then reloads', () => {
  const env = setup(); const $ = env.$
  const queue = [() => {}, () => {}]; let loaded = 0
  const r = new Function('$', 'queue', 'selectCycle', 'loadCycle', 'var classGpaCache = { a: 1 }, progressCyclesPromise = "stale"\n' + refreshCode + '; refreshAll(); return { cache: classGpaCache, progress: progressCyclesPromise }')(
    $, queue, { val: () => 7 }, () => { loaded++ })
  assert.strictEqual(queue.length, 0); assert.strictEqual(loaded, 1)
  assert.strictEqual($('#rc-cycle-7').length, 0)
  assert.deepStrictEqual(r.cache, {}); assert.strictEqual(r.progress, null)
})
t('re-clicking the bookmarklet while open refreshes instead of doing nothing', () => {
  assert(/if \(window\.single\)|\} else \{\s*\/\/ Already open[\s\S]*?window\.rcRefreshAll\(\)/.test(src))
  assert(src.includes('window.rcRefreshAll = refreshAll') && src.includes('window.rcRefreshAll = null'))
})
t('the mismatch warning says what to do next', () => {
  assert(src.includes("fix the task in Compass, then press Refresh. If it still shows, the report may need regenerating in Compass"))
})
chain.then(() => console.log(`\n${pass} passed`))
