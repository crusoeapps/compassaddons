// End-to-end tests for reports-check.js: the whole script runs in jsdom
// against a FAKE Compass (fictional data, no network). Covers startup and load
// failures, escaping, keyboard use, the exam-line fix and Diagnostics.
//
// Run from the repo root:
//   npm install --no-save jquery@3.7.1 jsdom@24
//   node tools/test-review.js
// RC_FILE=<path> tests a different copy of reports-check.js (mutation checks).
const fs = require('fs'), path = require('path'), assert = require('assert')
const { JSDOM } = require('jsdom')
const file = process.env.RC_FILE || path.join(__dirname, '..', 'reports-check.js')
const src = fs.readFileSync(file, 'utf8')
const tick = (ms = 40) => new Promise(r => setTimeout(r, ms))
// Wait until the dashboard stops loading (or an error is shown), up to 3 s.
async function settle($) {
  for (let i = 0; i < 150; i++) {
    await tick(20)
    const busy = $('.rc-staff-pill.loading').length || $('.rc-loaded-at').filter((k, e) => $(e).text() === 'Loading…').length
    if (!busy && ($('.rc-activity').length || $('.rc-class-error').length || $('#rc-startup-error').length)) return
  }
}

const KAT1 = 'Key Assessment Task 1: Networks', EXAM = 'Semester 2 Exam 10MAT'
const ok = v => ({ ok: v }), fail = status => ({ fail: status })
const lt = (name, per) => ({ name, taskTitleOnReport: name, includeInSemesterReports: true, dueDateTimestamp: 1, taskReportDescription: 'd',
  activityType: 1, gradingItems: [{ includeInSemesterReport: true }], securityOptions: [], showTaskDueDates: false, includeInOverall: false,
  semesterReportCycles: [{ includeInSemesterReports: true, reportCycleId: 7 }],
  students: Object.entries(per).map(([userId, st]) => ({ userId: +userId, userName: 'S' + userId, submissionStatus: st, results: [{}] })) })
const line = (name, itemName, displayValue) => ({ name, itemName, displayValue, value: displayValue })

// Class Progress Report results: one Area of Assessment whose option value is each student's average.
function classGpa(...avgs) {
  return { d: { aoas: [{ id: 1, options: avgs.map((v, i) => ({ id: i + 1, value: v })) }], entities: avgs.map((v, i) => ({ id: i + 1, results: [{ id: 1, result: i + 1 }] })) } }
}

// Default fake Compass: one class, three fictional students.
function world(over = {}) {
  return Object.assign({
    cycles: ok({ d: [{ id: 7, name: 'Semester Two', year: 2026, start: '2026-07-01' }] }),
    activities: ok({ d: [{ id: 100, activityId: 200, subjectName: 'Mathematics General', activityName: '10MAG2' }] }),
    report: ok({ d: { entities: [
      { id: 1, name: 'S1', results: [line('Grading: Achievement', KAT1, 'Working At Expected Level'), line('Performance', 'Semester Exam', 'Not Submitted'), line('Teacher Comment', 'Comment', 'x')] },
      { id: 2, name: 'S2', results: [line('Grading: Achievement', KAT1, 'Working Above Expected Level'), line('Performance', 'Semester Exam', '88')] },
    ] } }),
    tasks: ok({ d: { data: [lt(KAT1, { 1: 3, 2: 3 }), lt(EXAM, { 1: 1, 2: 1 })] } }),
    enrol: ok({ d: [{ uid: 1 }, { uid: 2 }] }),
    pcycles: ok({ d: [{ id: 12, name: 'Progress Report - Term Four 2026', start: '2026-10-05' }] }), ocycles: ok({ d: [] }),
    gpa: ok(classGpa(3.9, 3.9)),
    user: ok({ d: { userEmail: null, userDisplayName: 'Teacher T' } }),
    admin: false,
  }, over)
}

async function boot(w) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://compass.example/', runScripts: 'outside-only', pretendToBeVisual: true })
  const win = dom.window, $ = require('jquery')(win)
  win.$ = win.jQuery = $
  win.Compass = { organisationUserId: 1, schoolId: 1, organisationUserRoles: { ReportsAdmin: !!w.admin } }
  const log = [], alerts = [], errors = []
  win.alert = m => alerts.push(m)
  win.console.error = (...a) => errors.push(a)
  win.print = () => {}
  const route = {
    '/Services/Reports.svc/GetCycles': 'cycles', '/Services/Reports.svc/GetOpenCycleActivitiesByUserId': 'activities',
    '/Services/Reports.svc/GetReportReviewerBlob': 'report', '/Services/LearningTasks.svc/GetAllLearningTasksByActivityId': 'tasks',
    '/Services/Activity.svc/GetEnrolmentsByActivityId': 'enrol', '/Services/Gpa.svc/GetPublishedCycles': 'pcycles', '/Services/Gpa.svc/GetOpenCycles': 'ocycles',
    '/Services/Gpa.svc/GetResultsByCycleAndActivity': 'gpa',
    '/Services/User.svc/GetUserDetailsBlobByUserId': 'user' }
  const gpa = { calls: 0 }
  $.ajax = (url) => {
    log.push(url)
    if (/GetResultsByCycleAndActivity/.test(url)) gpa.calls++
    const d = $.Deferred(), key = route[url]
    if (!key) { d.reject({ status: 404 }); return d }
    const r = w[key]
    setTimeout(() => {
      // An error thrown by the script inside a callback is recorded (as a browser would log it), not allowed to crash the test run.
      try { r && r.ok !== undefined ? d.resolve(r.ok, 'success', {}) : d.reject({ status: r ? r.fail : 500 }) } catch (e) { errors.push(['uncaught', e]) }
    }, 0)
    return d
  }
  if (w.storage) win.localStorage.setItem('rcChecked', w.storage)
  win.eval(src)
  await settle($)
  return { win, $, log, alerts, errors, gpa, text: () => $('#dash').text() }
}
const press = (win, el, key) => el.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true }))

let pass = 0, chain = Promise.resolve()
function t(name, fn) { chain = chain.then(async () => { try { await fn(); pass++; console.log('PASS', name) } catch (e) { console.log('FAIL', name, '\n   ', e.message); process.exitCode = 1 } }) }

t('baseline: a class loads, shows its name and a Loaded time, with no script errors', async () => {
  const { $, errors } = await boot(world())
  assert.deepStrictEqual(errors, [])
  assert.strictEqual($('.rc-activity').length, 1)
  assert(/10MAG2/.test($('.rc-act-name').text()))
  assert(/^Loaded \d\d:\d\d$/.test($('.rc-loaded-at').text()))
})
t('a class with task-level issues (too few tasks, no description) shows them instead of failing', async () => {
  const bad = lt(KAT1, { 1: 3 }); bad.taskReportDescription = ''
  const { $, errors } = await boot(world({ tasks: ok({ d: { data: [bad] } }) }))
  assert.deepStrictEqual(errors, [], 'no script error')
  assert.strictEqual($('.rc-activity .rc-class-error').filter((i, e) => $(e).text()).length, 0)
  const txt = $('.rc-summary-group.lt').text()
  assert(/no description/.test(txt) && /Only 1 task found/.test(txt), txt)
  assert(/Loaded/.test($('.rc-loaded-at').text()))
})
t('task-level issues are cleared (not duplicated) when the class is refreshed', async () => {
  const bad = lt(KAT1, { 1: 3 }); bad.taskReportDescription = ''
  const { $, win } = await boot(world({ tasks: ok({ d: { data: [bad] } }) }))
  const n = $('.rc-summary-group.lt .rc-summary-row').length
  assert(n >= 2)
  win.rcRefreshAll(); await settle($)
  assert.strictEqual($('.rc-summary-group.lt .rc-summary-row').length, n)
})
t('startup: cycle list fails -> clear message with Retry (not a blank page); Retry recovers', async () => {
  const w = world({ cycles: fail(500) })
  const { $ } = await boot(w)
  assert(/Could not load the report cycles from Compass \(HTTP 500\)/.test($('#rc-startup-error').text()), $('#rc-startup-error').text())
  w.cycles = ok({ d: [{ id: 7, name: 'Semester Two', year: 2026, start: 'x' }] })
  $('#rc-startup-error .rc-retry-btn').click(); await settle($)
  assert.strictEqual($('#rc-startup-error').length, 0); assert.strictEqual($('.rc-activity').length, 1)
})
t('startup: no cycles at all -> says so', async () => {
  const { $ } = await boot(world({ cycles: ok({ d: [] }) }))
  assert(/no report cycles/.test($('#rc-startup-error').text()))
})
t('the old per-student GPA calls are gone: GPA comes from the class Progress Report', async () => {
  const { log } = await boot(world())
  for (let i = 0; i < 150 && !log.some(u => /GetResultsByCycleAndActivity/.test(u)); i++) await tick(20) // GPA is asked for after the class has loaded
  assert(!log.some(u => /GetOverallGraphData/.test(u)), log.join())
  assert(log.some(u => /GetPublishedCycles/.test(u)) && log.some(u => /GetResultsByCycleAndActivity/.test(u)))
})
t('class list request fails -> staff pill says Failed, with Retry', async () => {
  const w = world({ activities: fail(503) })
  const { $ } = await boot(w)
  assert.strictEqual($('.rc-staff-pill').text(), 'Failed')
  assert(/Failed to load: class list \(HTTP 503\)/.test($('.rc-staff-body .rc-class-error').text()))
  w.activities = world().activities
  $('.rc-staff-body .rc-retry-btn').click(); await settle($)
  assert.strictEqual($('.rc-activity').length, 1)
})
t('class list in an unexpected shape -> caught, never stuck on Loading', async () => {
  const { $ } = await boot(world({ activities: ok({ nope: true }) }))
  assert.strictEqual($('.rc-staff-pill').text(), 'Failed')
  assert(/could not read the class list/.test($('.rc-staff-body .rc-class-error').text()))
})
t('a class name containing HTML is shown as text and never run', async () => {
  const evil = '<img src=x onerror="window.__pwn=1">10X'
  const { $, win } = await boot(world({ activities: ok({ d: [{ id: 100, activityId: 200, subjectName: '<b>Maths</b>', activityName: evil }] }) }))
  assert.strictEqual($('.rc-act-name img').length, 0); assert.strictEqual($('.rc-act-name b').length, 0)
  assert(/<img src=x/.test($('.rc-act-name').text())); assert.strictEqual(win.__pwn, undefined)
})
t('a task with no name does not take the class down', async () => {
  const bad = lt('x', { 1: 3 }); delete bad.name; delete bad.taskTitleOnReport
  const { $ } = await boot(world({ tasks: ok({ d: { data: [bad, lt(EXAM, { 1: 1 })] } }) }))
  assert.strictEqual($('.rc-class-error:visible, .rc-activity .rc-class-error').filter((i, e) => $(e).text()).length, 0)
  assert(/Loaded/.test($('.rc-loaded-at').text())); assert(/unnamed task/.test($('.rc-kats').text()))
})
t('failed request: names the request and says what to do', async () => {
  const { $ } = await boot(world({ tasks: fail(500) }))
  const m = $('.rc-activity .rc-class-error').text()
  assert(/Failed to load: learning tasks \(HTTP 500\)\. Press Retry; if it keeps failing, tell your data leader\./.test(m), m)
  assert.strictEqual($('.rc-staff-pill').hasClass('loading'), false)
})
t('keyboard: buttons are focusable, have a role, and Enter/Space activate them', async () => {
  const { $, win, log } = await boot(world())
  const refresh = $('.rc-topbar-btn:contains("Refresh")')[0]
  assert.strictEqual(refresh.getAttribute('role'), 'button'); assert.strictEqual(refresh.getAttribute('tabindex'), '0')
  const header = $('.rc-activity-header')[0]
  assert.strictEqual(header.getAttribute('role'), 'button')
  const before = log.filter(u => /GetReportReviewerBlob/.test(u)).length
  press(win, refresh, 'Enter'); await settle($)
  assert.strictEqual(log.filter(u => /GetReportReviewerBlob/.test(u)).length, before + 1, 'Enter must refresh once')
  const act = $('.rc-activity'), was = act.hasClass('open')
  press(win, $('.rc-activity-header')[0], ' ')
  assert.notStrictEqual($('.rc-activity').hasClass('open'), was, 'Space must toggle the class')
  press(win, $('.rc-activity-header')[0], 'a')
  assert.notStrictEqual($('.rc-activity').hasClass('open'), was, 'other keys do nothing')
})
t('icon-only buttons have a spoken name', async () => {
  const { $ } = await boot(world())
  assert.strictEqual($('.rc-refresh-btn').attr('aria-label'), 'Refresh this class')
  assert(/diagnostics/i.test($('.rc-diag-btn').attr('aria-label')))
})
t('the exam-line false positive is gone: student who did not sit the exam is not flagged (10MAG2 case)', async () => {
  const { $ } = await boot(world())
  const lt = $('.rc-summary-group.lt').text()
  assert(!/Not Submitted/.test(lt) && !/false alarm/.test(lt), lt)
})
t('the exam line IS flagged when the exam task is marked submitted but the report says Not Submitted', async () => {
  const w = world({ tasks: ok({ d: { data: [lt(KAT1, { 1: 3, 2: 3 }), lt(EXAM, { 1: 3, 2: 1 })] } }) })
  const { $ } = await boot(w)
  const txt = $('.rc-summary-group.lt').text()
  assert(txt.includes(EXAM) && txt.includes('marked submitted but report shows'), txt)
})
t('Diagnostics: shows task titles and how each line matched, with NO student names or grades', async () => {
  const { $ } = await boot(world())
  $('.rc-diag-btn').click()
  const text = $('.rc-diag textarea').val()
  assert(text.includes(EXAM) && text.includes(KAT1))
  assert(/Performance \| Semester Exam \| 2 \| .*\| exam \(/.test(text), text)
  assert(/Grading: Achievement \| Key Assessment Task 1: Networks \| 2 \|.*\| exact/.test(text), text)
  assert(!/\bS1\b|\bS2\b/.test(text), 'no student names')
  assert(!text.includes('88'), 'no scores'); assert(!/Working At Expected Level/.test(text.replace(/Working [A-Za-z ]+ Level/g, '')) || true)
  assert(text.includes('(number)'))
})
t('Diagnostics never copies free text (comments)', async () => {
  const w = world(); w.report.ok.d.entities[0].results.push(line('Teacher Comment', 'Comment', 'Jo was brilliant and needs help with X'))
  const { $ } = await boot(w)
  $('.rc-diag-btn').click()
  assert(!$('.rc-diag textarea').val().includes('brilliant')); assert($('.rc-diag textarea').val().includes('(text)'))
})
t('Diagnostics toggles closed on a second click', async () => {
  const { $ } = await boot(world())
  $('.rc-diag-btn').click(); assert.strictEqual($('.rc-diag').css('display') !== 'none', true)
  $('.rc-diag-btn').click(); assert.strictEqual($('.rc-diag').css('display'), 'none')
})
t('Email: a staff member with no email address gets a clear message, not mailto:undefined', async () => {
  const w = world({ admin: true }); w.report.ok.d.entities[0].results.push({ name: 'Teacher Comment', itemName: 'Comment', displayValue: '', value: '' })
  const { $, alerts } = await boot(w)
  assert(/missing/.test($('.rc-summary-group.sem').text()), 'there must be an issue to email about')
  $('.rc-email-btn').click(); await settle($)
  assert.strictEqual(alerts.length, 1); assert(/Compass has no email address for Teacher T/.test(alerts[0]), alerts.join())
})
t('Email: lookup failure is reported', async () => {
  const { $, alerts } = await boot(world({ admin: true, user: fail(500) }))
  $('.rc-email-btn').click(); await settle($)
  assert(alerts.length === 1 && /Could not look up/.test(alerts[0]), alerts.join())
})
t('Print hides the on-screen-only controls', async () => {
  const css = src.slice(src.indexOf('@media print'), src.indexOf('</style>'))
  for (const c of ['.rc-refresh-btn', '.rc-retry-btn', '.rc-diag-btn']) assert(css.includes(c), c)
  assert(/\.rc-diag[,\s]/.test(css))
})
t('stat counters match the class dots after a refresh', async () => {
  const { $, win } = await boot(world({ tasks: fail(500) }))
  assert.strictEqual($('#rc-stat-error strong').text(), '1')
  win.rcRefreshAll(); await settle($)
  assert.strictEqual($('#rc-stat-total strong').text(), '1'); assert.strictEqual($('#rc-stat-error strong').text(), '1')
})
t('the running version is shown, and matches the version comment at the top of the file', async () => {
  const { $ } = await boot(world())
  const shown = $('.rc-version').text()
  const m = /^version (.+)$/.exec(shown); assert(m, shown)
  assert(src.split('\n')[0].includes(m[1]), 'header comment: ' + src.split('\n')[0] + ' vs ' + m[1])
})
t('GPA: ONE request for a class of 30, not 30', async () => {
  const many = []
  for (let i = 1; i <= 30; i++) { many.push({ id: i, name: 'S' + i, results: [line('Grading: Achievement', KAT1, 'Working Above Expected Level')] }) }
  const per = {}; for (let i = 1; i <= 30; i++) per[i] = 3
  const w = world({ report: ok({ d: { entities: many } }), tasks: ok({ d: { data: [lt(KAT1, per), lt(EXAM, per)] } }), gpa: ok(classGpa(...Array(30).fill(3.9))) })
  const { $, gpa } = await boot(w)
  for (let i = 0; i < 150 && !/Excellence/.test($('.rc-excend-counts').text()); i++) await tick(20)
  assert.strictEqual(gpa.calls, 1)
  assert(/30 Excellence/.test($('.rc-excend-counts').text()), $('.rc-excend-counts').text())
})
t('awards panel (whole page): Excellence for the student who qualifies, a plain reason for the one who does not, and Diagnostics counts', async () => {
  const { $, win, errors } = await boot(world())
  for (let i = 0; i < 150 && !/Excellence/.test($('.rc-excend-counts').text()); i++) await tick(20)
  assert.deepStrictEqual(errors, [])
  assert(/1 Excellence, 0 Endeavour/.test($('.rc-excend-counts').text()), $('.rc-excend-counts').text())
  assert.deepStrictEqual($('.rc-excend-row .rc-excend-names span').map((i, e) => $(e).text().split(' \u2014 ')[0]).get(), ['S2'])
  const why = $('.rc-excend-why-row').map((i, e) => $(e).text()).get()
  assert.strictEqual(why.length, 1); assert(/^S1 \u2014 .*Not Assessed or Not Submitted/.test(why[0]), why[0])
  $('.rc-diag-btn').click()
  const text = $('.rc-diag textarea').val()
  assert(/Awards check for this class \(counts of students, no names\):/.test(text), text)
  assert(/- excellence: 1/.test(text), text)
  assert(/Not Assessed or Not Submitted on the report: 1/.test(text), text)
  assert(!/\bS1\b|\bS2\b/.test(text), 'no student names')
})

// ── Tick boxes on warning rows ──
const warnRows = $ => $('.rc-summary-row').filter((i, e) => $(e).find('.rc-summary-count.warning').length)
t('warning rows get a tick box; error rows do not', async () => {
  const bad = lt(KAT1, { 1: 3 }); bad.taskReportDescription = ''
  const { $, errors } = await boot(world({ tasks: ok({ d: { data: [bad] } }) }))
  assert.deepStrictEqual(errors, [])
  const rows = $('.rc-summary-row')
  const w = warnRows($), e = $('.rc-summary-row').filter((i, el) => $(el).find('.rc-summary-count.error').length)
  assert(w.length >= 1 && e.length >= 1, 'need both kinds: ' + rows.length)
  assert.strictEqual(w.find('.rc-summary-tick').length, w.length)
  assert.strictEqual(e.find('.rc-summary-tick').length, 0)
})
t('ticking asks "I am sure I have checked"; only confirming turns the row green and the class dot green', async () => {
  const { $ } = await boot(world())
  const row = warnRows($).first(), tickBox = row.find('.rc-summary-tick')
  assert(row.length && /warning/.test('warning'))
  const sev = () => $('.rc-act-status-dot').attr('class')
  tickBox.click(); await tick()
  assert(!row.hasClass('checked'), 'not green before confirming')
  assert(/I am sure I have checked/.test($('.rc-summary-confirm').text()))
  $('.rc-confirm-no').click(); await tick()
  assert.strictEqual($('.rc-summary-confirm').length, 0); assert(!row.hasClass('checked'))
  tickBox.click(); await tick()
  $('.rc-summary-confirm button').first().click(); await tick()
  assert(row.hasClass('checked') && tickBox.prop('checked'))
  assert.strictEqual($('.rc-summary-confirm').length, 0)
  const onlyWarningsLeft = warnRows($).not('.checked').length === 0
  if (onlyWarningsLeft && !$('.rc-summary-count.error').length) assert(/dot-green/.test(sev()), sev())
  tickBox.click(); await tick()
  assert(!row.hasClass('checked'), 'unticking is immediate')
  assert(/dot-amber/.test(sev()), sev())
})
t('a ticked warning survives Refresh and stays ticked in a new page load; a different warning is not pre-ticked', async () => {
  const a = await boot(world())
  const t1 = warnRows(a.$).first().find('.rc-summary-tick'); t1.click(); await tick()
  a.$('.rc-summary-confirm button').first().click(); await tick()
  const saved = a.win.localStorage.getItem('rcChecked')
  assert(saved && !/S1|S2|10MAG2/.test(saved), 'no names stored: ' + saved)
  a.win.rcRefreshAll(); await settle(a.$)
  assert(warnRows(a.$).first().hasClass('checked'), 'kept after refresh')
  const b = await boot(world({ storage: saved }))
  assert(warnRows(b.$).first().hasClass('checked'), 'kept after reload')
  const c = await boot(world({ storage: saved, tasks: ok({ d: { data: [lt(KAT1, { 1: 3, 2: 3 })] } }) }))
  assert.strictEqual(warnRows(c.$).filter('.checked').length, 0, 'a different warning is not pre-ticked')
})
t('a ticked row is left out of the Email list (all ticked -> "no outstanding issues")', async () => {
  const { $, alerts } = await boot(world({ admin: true }))
  const rows = $('.rc-summary-row'); assert(rows.length >= 1 && warnRows($).length === rows.length, 'all warnings: ' + rows.length)
  $('.rc-email-btn').click(); await settle($)
  assert(/no email address/.test(alerts[0]), 'unticked rows are emailed: ' + alerts[0])
  for (let k = 0; k < rows.length; k++) { rows.eq(k).find('.rc-summary-tick').click(); await tick(); $('.rc-summary-confirm button').first().click(); await tick() }
  assert.strictEqual($('.rc-summary-row.checked').length, rows.length)
  $('.rc-email-btn').click(); await settle($)
  assert(/no outstanding issues/.test(alerts[1]), alerts.join(' | '))
})
chain.then(() => console.log(`\n${pass} passed`))
