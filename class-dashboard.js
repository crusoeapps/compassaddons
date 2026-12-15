// Advisory Rubric Calculator — class-dashboard.js
// Crusoe College | crusoeapps.github.io/compassaddons
// 8 Dec 2026: GPA overall now takes the student's classes from their tasks AND their attendance summary,
//          so classes with no learning tasks are included in the overall average.
// 15 Dec 2026: Extra Curricular counts only events the student was marked present or late for,
//          read from each event's roll (Attendance.svc/GetRollPackage). Unmarked or unreadable
//          rolls are not counted and are reported in the cell.
// 8 Dec 2026: Extra Curricular shows a warning that events are not yet checked for attendance.
// Updated: 8 December 2026 (tasks and GPA read the Semester 2 timetable; calendar month-by-month fallback)
// 8 Dec 2026: learning tasks come from the current Compass timetable cycle, never a Step Up
//          timetable (falls back to the group named for this semester); calendar events retry month by month if the
//          whole-year request fails.
// 8 Dec 2026 (earlier): Years 7-9: exams need a real submitted status in KATs
// 8 Dec 2026: Years 7-9 KATs: exams are no longer counted as submitted automatically;
//          they use their Compass submission status like any other task.
// Earlier: 7 December 2026 (GPA is now the overall Progress Report average)
// 7 Dec 2026: GPA = the student's average across ALL their classes on the latest
//          Progress Report (the grid's 'Performance Avg.'), not the last point of
//          the overall GPA graph, which can be an older cycle and show a number
//          that is nowhere in Compass. The cell shows how many classes counted.
// 4 Dec 2026: GPA score 4 now starts at exactly 3.75
// Changes: Total /20 now fills in (it never got its 'total' class); a failed
//          Compass lookup now says so in its cell instead of staying blank;
//          KATs no longer counts pending tasks, and Total flags them;
//          Extra Curricular counts events from attendance (Events.svc was
//          a 404); Behaviour sends category ids, falls back to class counts;
//          Extra Curricular now scores calendar events in counted groups,
//          never counting Compass activity type 10
// Previously (9 Nov 2026): KATs excludes Semester Exams for Year 10 students only
// 16 Nov 2026: any task naming exam/examination ignores submission status;
//              Year 10 English KAT 4 excluded (EXCLUDED_KAT_TASKS)
// 18 Nov 2026: Year 10 Total = Graduation Rubric S2 result /24, certificate bands
// Previously (5 Aug 2026): Chronicle endpoint fixed (GetUserChronicleFeedThin), Extra Curricular
//          cell shows total events / excursion score basis / detention-suspension warning line

$(document).ready(function() {

if (!window.single) {
  window.single = true;
} else {
  return
}

var hash = window.location.hash.split('/')
switch (hash[0]) {
  case '#activity': var activityId = hash[1]; break;
  case '#session': var activityId = hash[1].slice(0,-12); break;
  default: alert('Open a class page first.'); return;
}

var startDate = new Date(new Date().getFullYear(),0,1,11).toISOString()
var endDate = new Date().toISOString()

if ($('body #dash').length) {
  $('body #dash').remove()
}

var scoreTracker = {}
var scoreColumns = ['kats', 'gpa', 'attendance', 'behaviour', 'extra-curricular']

function recordScore(user, column, score) {
  if (!scoreTracker[user]) scoreTracker[user] = {}
  scoreTracker[user][column] = score
  updateTotal(user)
}

function updateTotal(user) {
  var scores = scoreTracker[user]
  if (!scores) return
  var total = 0
  var count = 0
  scoreColumns.forEach(function(col) {
    if (scores[col] !== undefined) {
      total += scores[col]
      count++
    }
  })
  var el = $('.dash' + user + ' .total')
  if (!el.length) return
  var pending = scores.pendingTasks || 0
  function pendingWarning() {
    if (pending > 0) el.append($('<span>').addClass('detail-text-warning')
      .text('\u26A0 ' + pending + ' task' + (pending !== 1 ? 's' : '') + ' pending: score may change'))
  }

  // Year 10: the Total is the student's Graduation Rubric result out of 24
  // (the five columns plus Work Experience), with the certificate bands, so
  // it always matches the certificate.
  var grad = scores.gradRubric
  if (grad && grad.score !== null) {
    var GRAD_BANDS = [
      [23, 4, 'Commendation',   'Graduation Rubric 23–24'],
      [16, 3, 'Graduation',     'Graduation Rubric 16–22'],
      [11, 2, 'Participation',  'Graduation Rubric 11–15'],
      [5,  1, 'Enrolment',      'Graduation Rubric 5–10'],
      [0,  1, 'Non-attendance', 'Graduation Rubric under 5']
    ]
    var gb = GRAD_BANDS.find(function(b) { return grad.score >= b[0] })
    el.empty()
    el.append($('<span>').addClass('score-badge score-' + gb[1]).text(grad.score))
    el.append($('<span>').addClass('detail-text').css('font-weight', '600').text(gb[2] + ' (/24)'))
    el.append($('<span>').addClass('detail-text').text(gb[3]))
    if (grad.workExperience !== null) el.append($('<span>').addClass('detail-text').text('Work Experience: ' + grad.workExperience))
    if (count === scoreColumns.length) el.append($('<span>').addClass('ec-calendar').text('Calculator columns: ' + total + '/20'))
    pendingWarning()
    return
  }

  if (count < scoreColumns.length) return
  el.empty()
  var RATING_BANDS = [
    [19, 4, 'Completion with Commendation', 'Exceeds expected standard'],
    [12, 3, 'Completion',                   'At expected standard'],
    [7,  2, 'Participation',                'Meeting with advisory teacher required'],
    [0,  1, 'Enrolment',                    'Meeting with Community Leader required']
  ]
  var band = RATING_BANDS.find(function(b) { return total >= b[0] })
  el.append($('<span>').addClass('score-badge score-' + band[1]).text(total))
  el.append($('<span>').addClass('detail-text').css('font-weight', '600').text(band[2]))
  el.append($('<span>').addClass('detail-text').text(band[3]))
  if (grad) el.append($('<span>').addClass('detail-text-warning').text('Year 10 Graduation Rubric not marked yet: showing /20'))
  pendingWarning()
}

$(`<div id="dash"><style type="text/css">
#dash {
  position: fixed;
  box-sizing: border-box;
  top: 0;
  padding: 64px calc(50% - 600px);
  z-index: 100;
  background-color: #f0f2f5;
  width: 100%;
  height: 100%;
  overflow: scroll;
  -webkit-overflow-scrolling: touch;
}
#dash .header {
  display: flex;
  align-items: center;
  margin: 1em;
  flex-wrap: wrap;
  gap: 0.5em;
}
#dash .header h1 { flex: 1; }
#dash table {
  background-color: white;
  border-radius: 0.5em;
  box-shadow: 0 0 1em rgba(0,0,0,0.2);
  margin: 1em;
  width: calc(100% - 2em);
  border-collapse: collapse;
}
#dash tbody tr { border-top: #ccc 1px solid; }
#dash tbody tr:hover { background-color: #f5f5f5; }
#dash tr:last-child td:first-child { border-radius: 0 0 0 0.5em; }
#dash tr:last-child td:last-child  { border-radius: 0 0 0.5em 0; }
#dash th {
  padding: 0.75em 1em;
  border: 0;
  text-align: left;
  font-size: 0.85em;
  color: #444;
  background-color: #f8f8f8;
  border-bottom: #ccc 1px solid;
}
#dash th.total-col {
  background-color: #eef2ff;
  color: #3730a3;
  border-left: 2px solid #c7d2fe;
}
#dash td {
  position: relative;
  padding: 0.75em 1em;
  border: 0;
  font-size: 0.9em;
}
#dash td.total {
  border-left: 2px solid #c7d2fe;
  background-color: #f5f7ff;
}
#dash .score-badge {
  display: inline-block;
  font-weight: bold;
  font-size: 1.1em;
  width: 1.8em;
  height: 1.8em;
  line-height: 1.8em;
  text-align: center;
  border-radius: 50%;
  color: white;
  margin-right: 0.3em;
  vertical-align: middle;
}
#dash .score-4  { background-color: #2ecc71; }
#dash .score-3  { background-color: #95cc44; }
#dash .score-2  { background-color: #f39c12; }
#dash .score-1  { background-color: #e74c3c; }
#dash .score-na { background-color: #bbb; }
#dash .detail-text {
  font-size: 0.8em;
  color: #666;
  display: block;
  margin-top: 0.2em;
}
#dash .detail-text-warning {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: #b45309;
  margin-top: 2px;
}
#dash .detail-text-danger {
  font-size: 0.8em;
  color: #c0392b;
  display: block;
  margin-top: 0.2em;
}
#dash .growth-positive { color: #2ecc71; font-weight: bold; }
#dash .growth-negative { color: #e74c3c; font-weight: bold; }
#dash .growth-neutral  { color: #f39c12; font-weight: bold; }
#dash .button {
  margin-left: 1em;
  padding: 0.5em 1em;
  border-radius: 0.5em;
  color: #666;
  border: #666 1px solid;
  cursor: pointer;
}
#dash .button:hover { background-color: #ccc; }
#dash .event-groups { margin: 16px 0; padding: 12px 16px; background: #fff; border: 1px solid #e2e6ee; border-radius: 8px; font-size: 13px; }
#dash .event-groups:empty { display: none; }
#dash .event-groups h3 { margin: 0 0 8px; font-size: 14px; }
#dash .event-groups table { width: 100%; border-collapse: collapse; box-shadow: none; }
#dash .event-groups td, #dash .event-groups th { padding: 4px 8px; border-bottom: 1px solid #eef0f4; text-align: left; vertical-align: top; font-size: 12px; }
#dash .ec-calendar { display: block; font-size: 11px; color: #555; margin-top: 2px; }
#dash .note {
  padding: 1em;
  color: #666;
  font-size: 0.85em;
}
#dash thead tr th:first-child { border-radius: 0.5em 0 0 0; }
#dash thead tr th:last-child  { border-radius: 0 0.5em 0 0; }
#dash .button-print {
  margin-left: 1em;
  padding: 0.5em 1em;
  border-radius: 0.5em;
  color: white;
  background-color: #06c;
  border: #06c 1px solid;
  cursor: pointer;
  font-weight: bold;
}
#dash .button-print:hover { background-color: #004a99; border-color: #004a99; }
@media print {
  body > *:not(#dash) { display: none !important; }
  #dash {
    position: static !important;
    overflow: visible !important;
    padding: 0 !important;
    background: white !important;
    height: auto !important;
  }
  #dash .header .button,
  #dash .header .button-print,
  #dash .note { display: none !important; }
  #dash .event-groups { display: none !important; }
  #dash table {
    box-shadow: none !important;
    border: 1px solid #ccc !important;
    width: 100% !important;
    margin: 0 !important;
  }
  #dash .score-badge { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  #dash .score-4 { background-color: #2ecc71 !important; }
  #dash .score-3 { background-color: #95cc44 !important; }
  #dash .score-2 { background-color: #f39c12 !important; }
  #dash .score-1 { background-color: #e74c3c !important; }
}
</style></div>`).appendTo('body')

$('<div>').addClass('header').appendTo('#dash')
$('<h1>').addClass('title')
  .text('Advisory Rubric Calculator: ' + $('#ClassCodeText').text())
  .appendTo('#dash .header')
$('<div>').addClass('button').text('Close')
  .click(function() { window.single = false; $('#dash').remove() })
  .appendTo('#dash .header')
$('<div>').addClass('button-print').text('🖨 Print to PDF')
  .click(function() { window.print() })
  .appendTo('#dash .header')

var headers = {
  'Name':            '',
  'KATs':            'Key Assessment Tasks score (1–4). 1=<50% submitted, 2=≥50% submitted, 3=all submitted, 4=all submitted by due date. Pending tasks (not submitted, not yet overdue) are not counted. Years 7-9: every task, exams included, must be marked submitted. Other years: exams (any task with exam/examination in its name) always count as on time, whatever their submission status, and are excluded for Year 10 students. Year 10 English Key Assessment Task 4 is not counted.',
  'GPA':             'Grade Point Average (1–4): the average of each class average on the latest Progress Report (the grid Performance Avg.). 1=2.5 or lower, 2=above 2.5, 3=above 3.5, 4=3.75 or higher.',
  'Attendance':      'Overall attendance across all classes. 1=≤90%, 2=>90%, 3=>95%, 4=>98%.',
  'Behaviour':       "Behaviour & conduct (1–4) across ALL classes. Based on: Detention, Suspension, Attitude/Behaviour, Out of Class, REAL Behaviour Not Shown, Non Negotiable Behaviour, and REAL Commendation. Marked 'this class only' when Compass won't return the student's whole Chronicle.",
  'Extra Curricular':'Events this year the student was marked present or late for, in the counted groups: Excursion, Incursion, Camp, Sport, Performance/arts, Leadership/student voice (1=none, 2=one, 3=two–three, 4=four+). Events whose roll is not marked are not counted. Falls back to the attendance summary if the calendar can\'t load.',
  'Total /20':       'Sum of all five scores. 19–20=Completion with Commendation, 12–18=Completion, 7–11=Participation, <7=Enrolment. Year 10: the Year 10 Graduation Rubric S2 result out of 24 (includes Work Experience): 23–24=Commendation, 16–22=Graduation, 11–15=Participation, 5–10=Enrolment. Flagged when a student has pending tasks, as the score may change.'
}

$('<table>').append($('<thead>').append($('<tr>'))).appendTo('#dash')
// Use the name argument, not `this`: inside $.each `this` is a String object,
// so `this === 'Total /20'` was never true and Total never got its class.
$.each(Object.keys(headers), function(i, name) {
  var th = $('<th>').attr('title', headers[name]).text(name)
  if (name === 'Total /20') th.addClass('total-col')
  th.appendTo('#dash thead tr')
})
$('<tbody>').appendTo('#dash table')

$('<div>').attr('id', 'event-groups').addClass('event-groups').appendTo('#dash')

$('<div>').addClass('note')
  .html('Crusoe College &mdash; Advisory Rubric Calculator. Scores 1–4. Total /20: 19–20 Completion with Commendation &nbsp;|&nbsp; 12–18 Completion &nbsp;|&nbsp; 7–11 Participation &nbsp;|&nbsp; &lt;7 Enrolment')
  .appendTo('#dash')

// ── Helpers ───────────────────────────────────────────────────────────────────
function scoreBadge(score) {
  var valid = score >= 1 && score <= 4
  return $('<span>').addClass('score-badge').addClass(valid ? 'score-' + score : 'score-na').text(valid ? score : '?')
}

// GPA score bands: 4 = 3.75 or higher (the same bar as the Excellence and
// Endeavour awards in Reports Check), 3 = above 3.5, 2 = above 2.5, else 1.
var GPA_THRESHOLDS = [[3.75, 4], [3.5001, 3], [2.5001, 2]]

function scoreFromThresholds(value, thresholds) {
  for (var i = 0; i < thresholds.length; i++) {
    if (value >= thresholds[i][0]) return thresholds[i][1]
  }
  return 1
}

// ── GPA = overall Progress Report average ─────────────────────────────────────
// The student's average in each class on the latest Progress Report that has
// started (the "Avg." at the end of a class's row in the Progress Reports grid:
// each Area of Assessment option has a value, e.g. Consistently 4 ... Rarely 1;
// Absent has none and is left out), then the average of those class averages
// (the grid's "Performance Avg."). The same method Reports Check uses per class.
function parseCompassDate(v) {
  if (v instanceof Date) return isNaN(v) ? null : v
  var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(v == null ? '' : v).trim())
  var d = m ? new Date(+m[3], +m[2] - 1, +m[1]) : new Date(v)
  return v == null || v === '' || isNaN(d) ? null : d
}

// The latest progress cycle that has already started.
function pickProgressCycle(cycles, now) {
  var best = null
  $.each(cycles || [], function() {
    var s = parseCompassDate(this.start)
    if (!s || s > now) return
    if (!best || s > best.s) best = { s: s, id: this.id, name: this.name || ('Progress cycle ' + this.id) }
  })
  return best
}

// GetResultsByCycleAndActivity -> { userId: average } (one class, every student).
function progressAverages(results) {
  var out = {}
  var d = (results && results.d) || {}
  var aoas = {}
  $.each(d.aoas || [], function() { aoas[this.id] = this })
  $.each(d.entities || [], function() {
    var vals = []
    $.each(this.results || [], function() {
      var aoa = aoas[this.id], res = this.result
      var opt = aoa && $.grep(aoa.options || [], function(o) { return o.id == res })[0]
      var v = opt ? Number(opt.value) : NaN
      if (isFinite(v) && v) vals.push(v)
    })
    if (vals.length) out[this.id] = vals.reduce(function(a, b) { return a + b }, 0) / vals.length
  })
  return out
}

// One student's overall: the average of their class averages.
// classAvgs: the student's average in each class that has one. asked/failed: classes looked up / that failed to load.
function overallFromClasses(classAvgs, asked, failed, cycleName) {
  var n = classAvgs.length
  return { avg: n ? classAvgs.reduce(function(a, b) { return a + b }, 0) / n : null, classes: n, asked: asked, failed: failed, cycleName: cycleName, problem: '' }
}

// ── API ───────────────────────────────────────────────────────────────────────
function compassPost(endpoint, payload, extra) {
  return $.ajax(endpoint + "?_dc=" + Date.now(), Object.assign({
    data: JSON.stringify(payload),
    contentType: 'application/json; charset=utf-8',
    type: 'POST'
  }, extra))
}

function getStudents(startDate, endDate, activityId) {
  return compassPost("/Services/Attendance.svc/GetUserSummariesByActivityWithFilter", {
    startDate: startDate, endDate: endDate, ActivityId: activityId,
    studentStatus: 1, inClass: [0,1], "overall": ["0","1"], okClass: [0,1],
    vce: [0,1], schl: [0,1], perspective: 0,
    totalWholeDayLimit: 0, totalPartialDayLimit: 0
  })
}

function getAllAttendance(userId) {
  return compassPost("/Services/Attendance.svc/GetAttendanceSummary", {
    startDate: startDate, endDate: endDate, userId: userId,
    studentStatus: 1, inClass: [0,1], okClass: [0,1],
    vce: [0,1], schl: [0,1], perspective: 0,
    totalWholeDayLimit: 0, totalPartialDayLimit: 0
  })
}

var tasksByUser = {} // KATs and GPA both need a student's tasks: ask Compass once
function getTasks(user) {
  if (!tasksByUser[user]) tasksByUser[user] = fetchTasks(user)
  return tasksByUser[user]
}
// The timetable cycle to read tasks from: Compass's current ("relevant") one, but never a
// Step Up timetable. If the current one IS a Step Up timetable (or none is flagged), use the
// group named for this semester and year (e.g. "Semester 2 2026"; Semester 2 starts in July).
function isStepUp(g) { return /step[\s-]*up/i.test(String(g.name || g.groupName || g.title || g.longName || '')) }
function pickSemesterGroup(groups, now) {
  var sem = now.getMonth() >= 6 ? 2 : 1, year = now.getFullYear()
  var nameOf = function(g) { return String(g.name || g.groupName || g.title || g.longName || '') }
  var semRe = new RegExp('\\bsem(?:ester)?\\s*' + sem + '\\b', 'i')
  var yearRe = new RegExp("(?:^|[^0-9])(?:" + year + "|" + String(year).slice(2) + ")(?:[^0-9]|$)")
  var usable = (groups || []).filter(function(g) { return !isStepUp(g) })
  var relevant = usable.filter(function(g) { return g.isRelevant })
  var named = usable.filter(function(g) { return semRe.test(nameOf(g)) && yearRe.test(nameOf(g)) })
  return relevant[0] || named[0] || null
}
function fetchTasks(user) {
  return compassPost("/Services/Subjects.svc/GetAllAcademicGroups", { page: 1, start: 0, limit: 25 })
    .then(function(cycles) {
      var group = pickSemesterGroup(cycles.d, new Date())
      if (!group) throw new Error('no semester timetable found')
      var currentCycle = group.id
      return compassPost("/Services/LearningTasks.svc/GetAllLearningTasksByUserId", {
        academicGroupId: currentCycle, userId: user, page: 1, start: 0, limit: 100
      }, { user: user })
    })
}

// Year level for the KATs Year 10 exam exclusion. Always resolves (to '' on
// failure or if no year-level field is present), so a lookup problem never
// blocks the KATs score. It just falls back to the old behaviour (exams counted).
function getYearLevel(user) {
  var d = $.Deferred()
  compassPost("/Services/User.svc/GetUserDetailsBlobByUserId", {
    targetUserId: user, targetSchoolId: Compass.schoolId, page: 1, start: 0, limit: 25
  }).done(function(r) {
    var b = (r && r.d) || {}
    d.resolve(b.userYearLevel || b.yearLevel || b.yearLevelName || b.userYearLevelShortName || '')
  }).fail(function() { d.resolve('') })
  return d.promise()
}

function isYear10(yearLevel) {
  return /^(Year|Yr)?\s*10\b/i.test(String(yearLevel || '').trim())
}
// Years 7, 8 and 9: every task, exams included, must be marked submitted.
function isYear7to9(yearLevel) {
  return /^(Year|Yr)?\s*[789]\b/i.test(String(yearLevel || '').trim())
}

// Progress cycles (published + open), fetched once. Resolves to a list, or null if neither list loads.
var progressCyclesPromise = null
function getProgressCycles() {
  if (!progressCyclesPromise) {
    var one = function(url) {
      var d = $.Deferred()
      compassPost(url, { page: 1, start: 0, limit: 25 }).done(function(r) { d.resolve((r && r.d) || []) }).fail(function() { d.resolve(null) })
      return d.promise()
    }
    var all = $.Deferred()
    $.when(one('/Services/Gpa.svc/GetPublishedCycles'), one('/Services/Gpa.svc/GetOpenCycles')).done(function(a, b) {
      if (a === null && b === null) { all.resolve(null); return }
      var seen = {}, list = []
      $.each((a || []).concat(b || []), function() { if (!seen[this.id]) { seen[this.id] = true; list.push(this) } })
      all.resolve(list)
    })
    progressCyclesPromise = all.promise()
  }
  return progressCyclesPromise
}

// One request per class (it returns every student in it), at most 4 at once, cached.
// Resolves (never fails) to { userId: average } or null if the class could not be loaded.
var classAverageCache = {}, classAvgRunning = 0, classAvgWaiting = []
function classAvgPump() {
  while (classAvgRunning < 4 && classAvgWaiting.length) { classAvgRunning++; classAvgWaiting.shift()() }
}
function getClassAverages(cycleId, classId) {
  var key = cycleId + '|' + classId
  if (!classAverageCache[key]) {
    var d = $.Deferred()
    classAvgWaiting.push(function() {
      compassPost("/Services/Gpa.svc/GetResultsByCycleAndActivity", { cycleId: cycleId, entityId: classId, editing: false })
        .done(function(r) { d.resolve(progressAverages(r)) })
        .fail(function() { d.resolve(null) })
        .always(function() { classAvgRunning--; classAvgPump() })
    })
    classAverageCache[key] = d.promise()
    classAvgPump()
  }
  return classAverageCache[key]
}

// The student's classes: every class named by their learning tasks (activityId) PLUS every class in
// their attendance summary (aid above 0; aid 0 is "School Activities"). Tasks alone missed classes with
// no learning tasks, which made the GPA the average of only some classes. A class with no Progress Report
// result for the student is skipped; one that fails to load is counted as missing and shown.
// Resolves to { avg, classes, asked, failed, cycleName, problem }; rejects only if the task list itself fails.
function getOverallGPA(user, attendance) {
  var d = $.Deferred()
  var say = function(problem, cycleName) { d.resolve({ avg: null, classes: 0, asked: 0, failed: 0, cycleName: cycleName || '', problem: problem }) }
  getProgressCycles().done(function(cycles) {
    if (cycles === null) { say('the Progress Report list could not be loaded'); return }
    var pc = pickProgressCycle(cycles, new Date())
    if (!pc) { say('no Progress Report has started yet'); return }
    getTasks(user).done(function(tasks) {
      var rowsReady = $.Deferred()
      if (attendance && attendance.then) attendance.then(function(a) { rowsReady.resolve((a && a.d) || []) }, function() { rowsReady.resolve([]) })
      else rowsReady.resolve([])
      rowsReady.done(function(attRows) {
      var seen = {}, ids = []
      var addId = function(id) { if (id != null && id > 0 && !seen[id]) { seen[id] = true; ids.push(id) } }
      $.each((tasks && tasks.d && tasks.d.data) || [], function() { addId(this.activityId) })
      $.each(attRows, function() { addId(this.aid) })
      if (!ids.length) { say("this student's classes could not be found", pc.name); return }
      $.when.apply($, ids.map(function(id) { return getClassAverages(pc.id, id) })).done(function() {
        var maps = ids.length === 1 ? [arguments[0]] : Array.prototype.slice.call(arguments)
        var avgs = [], failed = 0
        $.each(maps, function(i, m) {
          if (m === null) { failed++; return }
          if (typeof m[user] === 'number') avgs.push(m[user])
        })
        d.resolve(overallFromClasses(avgs, ids.length, failed, pc.name))
      })
      })
    }).fail(function(xhr) { d.reject(xhr) })
  })
  return d.promise()
}

// Per-student Chronicle feed (all classes). Without filterCategoryIds this
// returned HTTP 500 (Nov 2026), so every category id is sent. If Compass
// still rejects it, Behaviour falls back to the class-level counts below.
// Body copied from the request Compass's own profile page sends (Nov 2026):
// filterCategoryIds [-1] = all categories; paging is start + pageSize
// (a 'limit' field is ignored, which returned 0 entries); dates cover the
// whole school year.
var feedYear = new Date().getFullYear()
function getStudentChronicle(userId, start, pageSize) {
  return compassPost("/Services/ChronicleV2.svc/GetUserChronicleFeedThin", {
    targetUserId: userId,
    startDate: new Date(Date.UTC(feedYear, 0, 1)).toISOString(),
    endDate: new Date(Date.UTC(feedYear, 11, 31, 12, 59, 59)).toISOString(),
    filterCategoryIds: [-1], asParent: false,
    start: start, pageSize: pageSize, sortOrder: 0
  }, { user: userId })
}

// The feed comes back as GROUPS (d.data[]), each holding the actual entries
// in chronicleEntries[], with d.total = number of groups. Fetch every page
// and return the flat list of entries.
function getAllChronicleEntries(userId) {
  var result = $.Deferred(), entries = [], groupsSeen = 0, calls = 0, PAGE = 50
  function next() {
    calls++
    getStudentChronicle(userId, groupsSeen, PAGE).done(function(feed) {
      try {
        var d = feed && feed.d
        var groups = (d && (d.data || d)) || []
        if (!Array.isArray(groups)) throw new Error('feed is not a list')
        var total = (d && typeof d.total === 'number') ? d.total : groups.length
        groups.forEach(function(g) {
          if (Array.isArray(g.chronicleEntries)) entries.push.apply(entries, g.chronicleEntries)
          else entries.push(g)
        })
        groupsSeen += groups.length
        if (groups.length && groupsSeen < total && calls < 40) next()
        else result.resolve(entries)
      } catch (e) { result.reject(null, e.message) }
    }).fail(function(xhr) { result.reject(xhr) })
  }
  next()
  return result.promise()
}

// Chronicle category names, fetched once. Proven endpoint (June 2026).
var chronicleCategoriesRequest = null
function getChronicleCategories() {
  if (!chronicleCategoriesRequest) {
    chronicleCategoriesRequest = $.get("/Services/ReferenceDataCache.svc/GetChronicleCategories")
      .then(function(r) { return (r && r.d) || [] })
  }
  return chronicleCategoriesRequest
}

// Chronicle counts for every student in THIS class, fetched once. Proven
// endpoint (June 2026). Used only if the per-student feed fails.
var classChronicleRequest = null
function getClassChronicleUsage() {
  if (!classChronicleRequest) {
    classChronicleRequest = compassPost("/Services/ChronicleV2.svc/GetCategoryUsageCount", { type: 1, id: activityId }, {})
      .then(function(r) { return (r && r.d) || [] })
  }
  return classChronicleRequest
}

// ── Load errors ───────────────────────────────────────────────────────────────
// A failed Compass request used to leave its cell blank with no message, and
// the Total stayed blank too (it needs all five scores). Now the cell says
// what failed, and the Total says why it's missing.
function showLoadError(user, column, label, xhr, e) {
  var status = xhr ? (xhr.status ? 'HTTP ' + xhr.status : 'no response') : 'unexpected data'
  if (window.console) console.error('[Rubric Calculator] ' + label + ' failed for user ' + user + ' (' + status + ')', xhr || e)
  var el = $('.dash' + user + ' .' + column)
  el.empty()
  el.append(scoreBadge('?'))
  el.append($('<span>').addClass('detail-text-danger').text('Could not load ' + label + ' (' + status + ')'))
  var total = $('.dash' + user + ' .total')
  if (!total.children().length) total.empty().append($('<span>').addClass('detail-text-danger').text('Incomplete'))
}

function loadInto(request, user, column, label, handle) {
  request
    .done(function(data) {
      try { handle(data) } catch (e) { showLoadError(user, column, label, null, e) }
    })
    .fail(function(xhr) { showLoadError(user, column, label, xhr) })
}

// ── Load students ─────────────────────────────────────────────────────────────
function loadStudents(students) {
  students.d.sort((a, b) => a.uii.localeCompare(b.uii))

  $.each(students.d, function() {
    var user = this.uid

    $('<tr>').addClass('dash' + user).addClass(this.uii).appendTo('#dash tbody')
    $.each(Object.keys(headers), function(i, name) {
      var colClass = name.replace(/ /g, '-').replace('/', '').toLowerCase()
      var td = $('<td>').addClass(colClass).attr('title', headers[name])
      if (name === 'Total /20') td.addClass('total')
      td.appendTo('.dash' + user)
    })

    $('<a>', { href: '/Records/User.aspx?userId=' + user, text: this.un })
      .addClass('extra-info-link sel-student-name')
      .attr('data-action-tip-uid', user)
      .attr('id', user)
      .appendTo('.dash' + user + ' .name')

    // Extra Curricular uses the same attendance response (its "Events" row).
    var attendance = getAllAttendance(user)
    loadInto(attendance, user, 'attendance', 'attendance', function(data) { loadAllAttendance(data, user) })
    loadInto(attendance, user, 'extra-curricular', 'events', function(data) { loadExtraCurricular(data, user) })
    loadEventGroups(user)
    var yearLevelPromise = getYearLevel(user)
    loadInto(getTasks(user), user, 'kats', 'learning tasks', function(tasks) {
      yearLevelPromise.always(function(yearLevel) {
        try { loadTasks(tasks, user, yearLevel) } catch (e) { showLoadError(user, 'kats', 'learning tasks', null, e) }
      })
    })
    loadInto(getOverallGPA(user, attendance), user, 'gpa', 'GPA', function(data) { loadGPA.call({ user: user }, data) })
    loadBehaviour(user)
  })
}

// ── Attendance ────────────────────────────────────────────────────────────────
function loadAllAttendance(classes, user) {
  var im = 0, npu = 0
  $.each(classes.d, function() { im += this.im; npu += this.npu })
  var pct = im > 0 ? Math.round((im - npu) / im * 100) : 0
  var score = scoreFromThresholds(pct, [[98, 4], [95, 3], [91, 2]])
  var el = $('.dash' + user + ' .attendance')
  el.append(scoreBadge(score))
  el.append($('<span>').addClass('detail-text').text(pct + '%'))
  recordScore(user, 'attendance', score)
}

// ── KATs ──────────────────────────────────────────────────────────────────────
// Individual tasks left out of the KATs calculation entirely.
//   cls:  class code (activityName), e.g. 10ENG1; subject: subject name fallback
//   task: task name
var EXCLUDED_KAT_TASKS = [
  // Year 10 English, Key Assessment Task 4 (Nov 2026). Also matches "KAT 4".
  { label: '10 English KAT 4', cls: /^10\s*ENG/i, subject: /\b(year\s*)?10\b.*english/i, task: /^\s*(key assessment task|kat)\s*4\b/i }
]
function excludedKatRule(t) {
  var cls = String(t.activityName || ''), subj = String(t.subjectName || t.subjectLongName || ''), name = String(t.name || '')
  for (var i = 0; i < EXCLUDED_KAT_TASKS.length; i++) {
    var r = EXCLUDED_KAT_TASKS[i]
    if (r.task.test(name) && (r.cls.test(cls) || r.subject.test(subj))) return r
  }
  return null
}

// Year 10 Graduation Rubric task (same name as Graduation Certificates).
var GRAD_RUBRIC_TASK = 'Year 10 Graduation Rubric S2'
function isGradRubricTask(t) {
  return String(t.name || '').trim().replace(/\s+/g, ' ').toLowerCase() === GRAD_RUBRIC_TASK.toLowerCase()
}
// Look anywhere in the rubric result for a criterion named Work Experience
// with a numeric score. Returns null if Compass doesn't include it.
function findWorkExperience(v, depth) {
  if (!v || typeof v !== 'object' || (depth || 0) > 6) return null
  if (Array.isArray(v)) {
    for (var i = 0; i < v.length; i++) { var r = findWorkExperience(v[i], (depth || 0) + 1); if (r !== null) return r }
    return null
  }
  var label = [v.name, v.criteriaName, v.criterionName, v.title, v.description, v.label].filter(function(x) { return typeof x === 'string' }).join(' ')
  if (/work\s*exp/i.test(label)) {
    var vals = [v.result, v.score, v.value, v.points, v.overallResult, v.mark]
    for (var j = 0; j < vals.length; j++) { var n = parseFloat(vals[j]); if (!isNaN(n)) return n }
  }
  for (var k in v) { var f = findWorkExperience(v[k], (depth || 0) + 1); if (f !== null) return f }
  return null
}

function loadTasks(tasks, user, yearLevel) {
  var total = 0, submitted = 0, ontime = 0, overdue = 0, late = 0, pending = 0
  // Year 10 only: exams don't count towards work completed
  var excludeExams = isYear10(yearLevel)
  // Years 7-9 only: an exam needs its real submitted status, like any other task.
  // (Other years, or an unknown year level, keep the old rule: exams count as on time.)
  var examsNeedSubmission = isYear7to9(yearLevel)
  var examsExcluded = 0
  var tasksExcluded = []

  $.each(tasks.d.data, function() {
    if (this.includeInSemesterReports) {
      if (isGradRubricTask(this)) return // the rubric isn't a KAT
      var rule = excludedKatRule(this)
      if (rule) { tasksExcluded.push(rule.label); return }
      // Any task with "exam"/"examination" in its name (whole word, so not
      // "example"). Exams usually have no online submission in Compass, so
      // their submission status is ignored: they always count as on time.
      // Exception: Years 7-9 (examsNeedSubmission) use the real status.
      var isExam = /\bexam(s|ination|inations)?\b/i.test(this.name || '')
      if (isExam && excludeExams) { examsExcluded++; return }
      if (isExam && !examsNeedSubmission) { total++; submitted++; ontime++; return }
      var status = this.students[0].submissionStatus
      // Pending (not submitted, not yet overdue) isn't counted either way;
      // the Total is flagged instead so it's clear the score may change.
      if (status === 1) { pending++; return }
      total++
      switch (status) {
        case 2: overdue++;             break
        case 3: submitted++; ontime++; break
        case 4: submitted++; late++;   break
      }
    }
  })

  var score
  if (total === 0) { score = 4 }
  else {
    var pct = submitted / total
    if (pct < 0.5)                    score = 1
    else if (pct < 1.0)               score = 2
    else if (late > 0 || overdue > 0) score = 3
    else                              score = 4
  }

  var parts = []
  if (ontime  > 0) parts.push(ontime  + ' on time')
  if (late    > 0) parts.push(late    + ' late')
  if (overdue > 0) parts.push(overdue + ' overdue')
  var detail = total > 0 ? parts.join(', ') + ' of ' + total : (pending > 0 ? 'No tasks due yet' : 'No tasks')
  if (pending > 0) detail += ' (' + pending + ' pending, not counted)'
  if (tasksExcluded.length) detail += ' (' + tasksExcluded.join(', ') + ' excluded)'
  if (examsExcluded > 0) {
    detail += ' (' + examsExcluded + ' exam' + (examsExcluded !== 1 ? 's' : '') + ' excluded, Yr 10)'
  }

  var el = $('.dash' + user + ' .kats')
  el.append(scoreBadge(score))
  el.append($('<span>').addClass('detail-text').text(detail))
  if (!scoreTracker[user]) scoreTracker[user] = {}
  scoreTracker[user].pendingTasks = pending
  // Year 10: the Graduation Rubric result becomes the Total (see updateTotal).
  var rubricTask = (tasks.d.data || []).filter(isGradRubricTask)[0]
  if (rubricTask) {
    var rr = (rubricTask.students && rubricTask.students[0] && rubricTask.students[0].rubricResults) || []
    var overall = rr.length ? parseInt(rr[0].overallResult, 10) : NaN
    scoreTracker[user].gradRubric = { score: isNaN(overall) ? null : overall, workExperience: findWorkExperience(rr) }
  }
  recordScore(user, 'kats', score)
}

// ── GPA ───────────────────────────────────────────────────────────────────────
function showGpaProblem(user, reason) {
  if (window.console) console.error('[Rubric Calculator] GPA unavailable for user ' + user + ': ' + reason)
  var el = $('.dash' + user + ' .gpa')
  el.empty()
  el.append(scoreBadge('?'))
  el.append($('<span>').addClass('detail-text-danger').text('GPA unavailable: ' + reason))
  var total = $('.dash' + user + ' .total')
  if (!total.children().length) total.empty().append($('<span>').addClass('detail-text-danger').text('Incomplete'))
}

function loadGPA(g) {
  var user = this.user
  var el = $('.dash' + user + ' .gpa')

  if (g.avg === null) {
    if (g.problem || g.failed) {
      // We could not work it out: say so (and mark Total incomplete), never show a made-up score.
      showGpaProblem(user, g.problem || (g.failed + ' of ' + g.asked + ' class lookups failed'))
      return
    }
    el.append(scoreBadge('?'))
    el.append($('<span>').addClass('detail-text').text('No data'))
    recordScore(user, 'gpa', 1)
    return
  }

  var score = scoreFromThresholds(g.avg, GPA_THRESHOLDS)
  el.append(scoreBadge(score))
  var text = 'GPA ' + g.avg.toFixed(2) + ' · ' + g.classes + ' class' + (g.classes !== 1 ? 'es' : '')
  el.append($('<span>').addClass('detail-text').text(text).attr('title', 'Average of the class averages on "' + g.cycleName + '"' + (g.failed ? ' (' + g.failed + ' of ' + g.asked + ' classes could not be loaded)' : '')))
  if (g.failed) el.append($('<span>').addClass('detail-text-danger').text(' ' + g.failed + ' class' + (g.failed !== 1 ? 'es' : '') + ' missing'))
  recordScore(user, 'gpa', score)
}

// ── Behaviour ─────────────────────────────────────────────────────────────────
// Compass decorates category names with sorting symbols and stray spaces
// ("^REAL Commendation ", "Detention ", "><REAL Behaviours - Not Shown"), so
// categories are matched on a lowercase core phrase, never exact names.
function categoryKind(name) {
  var n = String(name || '').trim().toLowerCase()
  if (n.includes('detention'))         return 'detention'
  if (n.includes('suspension'))        return 'suspension'
  if (n.includes('out of class'))      return 'ocwe'
  if (n.includes('real commendation')) return 'commendation'
  if (['attitude', 'real behaviour', 'non negotiable', 'confiscation'].some(function(p) { return n.includes(p) })) return 'negative'
  return null
}

function blankBehaviour() { return { detentions: 0, suspensions: 0, ocwe: 0, negPoints: 0, commendations: 0 } }

// entries: number of Chronicle entries; points: signed points for them.
// The category decides whether points are good or bad; Compass may store
// negative behaviour as either -3 or 3, so the size of the points is used.
function tallyBehaviour(d, kind, entries, points) {
  if (!kind) return
  var size = Math.abs(Number(points) || 0)
  if (kind === 'commendation') { d.commendations += size; return }
  if (kind === 'detention')  d.detentions  += entries
  if (kind === 'suspension') d.suspensions += entries
  if (kind === 'ocwe')       d.ocwe        += entries
  d.negPoints += size
}

// Points for this student: an entry can cover several students, each with
// their own points in attendees[]; otherwise use the entry's points.
function entryPointsFor(e, user) {
  if (Array.isArray(e.attendees)) {
    for (var i = 0; i < e.attendees.length; i++) {
      var a = e.attendees[i]
      if (String(a.userIdAttendee) === String(user) && a.points != null) return Number(a.points) || 0
    }
  }
  return Number(e.points) || 0
}

function loadBehaviour(user) {
  getChronicleCategories().done(function(cats) {
    var nameById = {}
    cats.forEach(function(c) { if (c && c.id != null && c.name) nameById[c.id] = c.name })
    getAllChronicleEntries(user).done(function(list) {
      try {
        var d = blankBehaviour(), recognised = 0, unscored = {}
        list.forEach(function(e) {
          var name = e.categoryName || e.category || nameById[e.categoryId]
          if (!name) return
          recognised++
          var kind = categoryKind(name)
          if (!kind) unscored[String(name).trim()] = (unscored[String(name).trim()] || 0) + 1
          tallyBehaviour(d, kind, 1, entryPointsFor(e, user))
        })
        // Entries came back but none had a category we can read: don't
        // pretend that's a clean record, use the class counts instead.
        if (list.length && !recognised) throw new Error('entries have no category')
        // Say what was read, so a '3 / No entries' can be told apart from
        // a genuine clean record. Category names only, never entry text.
        var names = Object.keys(unscored)
        if (window.console) console.log('[Rubric Calculator] user ' + user + ': ' + list.length + ' Chronicle entries read; not scored: ' +
          (names.map(function(n) { return n + ' x' + unscored[n] }).join(', ') || 'none'))
        var note = list.length + ' entr' + (list.length === 1 ? 'y' : 'ies') + ' read'
        if (names.length) note += ', ' + names.reduce(function(t, n) { return t + unscored[n] }, 0) + ' in unscored categories'
        renderBehaviour(user, d, note, names.join(', '))
      } catch (e) {
        behaviourFromClass(user, e.message)
      }
    }).fail(function(xhr, reason) {
      behaviourFromClass(user, reason || ('HTTP ' + (xhr && xhr.status)))
    })
  }).fail(function(xhr) {
    showLoadError(user, 'behaviour', 'Chronicle categories', xhr)
  })
}

// Fallback: counts logged against THIS class only (GetCategoryUsageCount).
function behaviourFromClass(user, reason) {
  if (window.console) console.warn('[Rubric Calculator] Chronicle feed failed for user ' + user + ' (' + reason + '); using this class only')
  $.when(getChronicleCategories(), getClassChronicleUsage()).done(function(cats, usage) {
    try {
      var nameById = {}
      cats.forEach(function(c) { nameById[c.id] = c.name })
      var d = blankBehaviour()
      usage.forEach(function(u) {
        var kind = categoryKind(nameById[u.categoryId])
        if (!kind || !u.counts) return
        u.counts.forEach(function(c) {
          if (String(c.StudentId) !== String(user)) return
          var entries = (c.Grey || 0) + (c.Green || 0) + (c.Amber || 0) + (c.Red || 0)
          var pts = Math.abs(Number(c.TotalPoints) || 0)
          tallyBehaviour(d, kind, entries, kind === 'commendation' ? pts : -pts)
        })
      })
      renderBehaviour(user, d, 'this class only (whole-school feed: ' + reason + ')')
    } catch (e) {
      showLoadError(user, 'behaviour', 'Chronicle', null, e)
    }
  }).fail(function(xhr) {
    showLoadError(user, 'behaviour', 'Chronicle', xhr)
  })
}

function renderBehaviour(user, d, scopeNote, noteTitle) {
  var score
  if (d.detentions >= 1 || d.suspensions >= 1) {
    score = (d.detentions >= 2 || d.suspensions >= 2 || d.negPoints >= 15) ? 1 : 2
  } else if (d.negPoints >= 15) { score = 1
  } else if (d.negPoints >= 8)  { score = 2
  } else if (d.commendations >= 12 && d.negPoints <= 2 && d.ocwe === 0) { score = 4
  } else { score = 3 }

  var detail = []
  if (d.detentions)    detail.push(d.detentions + ' detention' + (d.detentions > 1 ? 's' : ''))
  if (d.suspensions)   detail.push(d.suspensions + ' suspension' + (d.suspensions > 1 ? 's' : ''))
  if (d.negPoints)     detail.push(d.negPoints + ' neg pts')
  if (d.commendations) detail.push(d.commendations + ' commendations')
  if (d.ocwe)          detail.push(d.ocwe + ' OCWE')

  var el = $('.dash' + user + ' .behaviour')
  el.empty()
  el.append(scoreBadge(score))
  el.append($('<span>').addClass('detail-text').text(detail.join(', ') || 'No entries'))
  if (scopeNote) el.append($('<span>').addClass('detail-text-warning').text(scopeNote).attr('title', noteTitle || ''))
  recordScore(user, 'behaviour', score)
}

// ── Extra Curricular ──────────────────────────────────────────────────────────
// Events attended this year, read from the "Events" row of the attendance
// summary already fetched for the Attendance column (proven source, June
// 2026). The Events.svc/GetEventsByUserId endpoint used in August doesn't
// exist (HTTP 404). Score: 1=none, 2=one, 3=two-three, 4=four+.
// Groups that count towards the Extra Curricular score (decided Nov 2026).
var COUNTED_EVENT_GROUPS = ['Excursion', 'Incursion', 'Camp', 'Sport', 'Performance / arts', 'Leadership / student voice']
// Compass activity types never counted, whatever the title says (Nov 2026: type 10).
var EXCLUDED_ACTIVITY_TYPES = [10]
var excludedTypeLabels = {} // Compass type label -> true, for the class summary

var extraCurricular = {} // user -> { attended, attendanceReady, groups, calendarReady, calendarFailed }
function ecState(user) { return extraCurricular[user] || (extraCurricular[user] = {}) }

function loadExtraCurricular(classes, user) {
  var attended = 0, rowNumbers = ''
  $.each((classes && classes.d) || [], function() {
    if (String(this.sn || '').trim().toLowerCase() === 'events') {
      attended = Number(this.ta) || 0
      // Every number on the Events row (no names), shown in the cell so we can work out what each means.
      rowNumbers = Object.keys(this).filter(function(k) { return typeof this[k] === 'number' }, this)
        .map(function(k) { return k + '=' + this[k] }, this).join(', ')
    }
  })
  var st = ecState(user)
  st.attended = attended
  st.eventsRow = rowNumbers
  st.attendanceReady = true
  renderExtraCurricular(user)
}

// Score from the calendar groups; if the calendar couldn't load, fall back
// to the attendance "Events" count and say so.
function renderExtraCurricular(user) {
  var st = ecState(user)
  var el = $('.dash' + user + ' .extra-curricular')
  var score
  if (st.calendarReady) {
    // Only events the student was marked present or late for (st.attendedGroups).
    var counted = 0, countedParts = [], otherParts = []
    Object.keys(st.attendedGroups).sort(function(a, b) { return st.attendedGroups[b] - st.attendedGroups[a] }).forEach(function(g) {
      counted += st.attendedGroups[g]; countedParts.push(g + ' ' + st.attendedGroups[g])
    })
    Object.keys(st.groups).sort(function(a, b) { return st.groups[b] - st.groups[a] }).forEach(function(g) {
      if (COUNTED_EVENT_GROUPS.indexOf(g) < 0) otherParts.push(g + ' ' + st.groups[g])
    })
    score = scoreFromThresholds(counted, [[4, 4], [2, 3], [1, 2]])
    el.empty()
    el.append(scoreBadge(score))
    el.append($('<span>').addClass('detail-text').text(counted + ' event' + (counted !== 1 ? 's' : '') + ' attended' + (countedParts.length ? ' (' + countedParts.join(', ') + ')' : '')))
    if (st.unknownRolls) {
      el.append($('<span>').addClass('detail-text-warning').text(st.unknownRolls + ' event roll' + (st.unknownRolls !== 1 ? 's' : '') + ' not marked or not readable')
        .attr('title', 'These events are in a counted group but their roll could not be checked, so they are not counted. If the roll gets marked, run the calculator again.'))
    }
    if (otherParts.length) el.append($('<span>').addClass('ec-calendar').text('Not counted: ' + otherParts.join(', ')))
  } else if (st.calendarFailed && st.attendanceReady) {
    // The meaning of the summary's numbers is not confirmed yet: label it.
    score = scoreFromThresholds(st.attended, [[4, 4], [2, 3], [1, 2]])
    el.empty()
    el.append(scoreBadge(score))
    el.append($('<span>').addClass('detail-text').text(st.attended + ' event' + (st.attended !== 1 ? 's' : '') + ' (from attendance summary, not yet confirmed)'))
    el.append($('<span>').addClass('detail-text-warning').text('Calendar unavailable (' + st.calendarFailed + '): rolls not checked'))
    if (st.eventsRow) el.append($('<span>').addClass('ec-calendar').text('Attendance summary, Events row: ' + st.eventsRow))
  } else {
    return // wait for the calendar (or for attendance, if the calendar failed)
  }
  recordScore(user, 'extra-curricular', score)
}

// ── Event groups (calendar) ───────────────────────────────────────────────────
// Lists each student's events this year, grouped by type, so staff can see
// what the Extra Curricular count is made of and choose which groups should
// count. The score counts COUNTED_EVENT_GROUPS (see renderExtraCurricular).
// Request body copied from Compass's own profile page (Nov 2026).
function ymd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) }
function getUserEvents(userId) {
  var now = new Date()
  return compassPost("/Services/Calendar.svc/GetEventsByUser", {
    userId: userId, homePage: true, activityId: null, subjectId: null, locationId: null, staffIds: null,
    startDate: now.getFullYear() + '-01-01', endDate: ymd(now), page: 1, start: 0, limit: 5000
  }, { user: userId })
}

// Keyword groups from the event title. First match wins.
var EVENT_KEYWORDS = [
  ['Excursion', /excursion/i],
  ['Incursion', /incursion/i],
  ['Camp', /\bcamps?\b/i],
  ['Sport', /sport|carnival|athletic|swimming|cross ?country|gala day|interschool|tournament|netball|football|basketball|volleyball|soccer/i],
  ['Performance / arts', /concert|performance|production|music|drama|showcase|art show|band/i],
  ['Assembly / ceremony', /assembly|ceremony|presentation|awards?/i],
  ['Leadership / student voice', /leader|\bSRC\b|student voice|captain/i],
  ['Meeting / interview', /meeting|interview|conference|parent.?teacher|student.?led/i],
  ['Exam / testing', /exam|naplan|\bpat\b|assessment|test/i]
]
function eventKeywordGroup(title) {
  for (var i = 0; i < EVENT_KEYWORDS.length; i++) if (EVENT_KEYWORDS[i][1].test(title || '')) return EVENT_KEYWORDS[i][0]
  return 'Other'
}

// If the one-year request is refused (HTTP 500 seen Dec 2026), ask month by month,
// which is a much smaller request. If any month still fails, report the failure
// (never a quietly partial count).
function getUserEventsWithFallback(user) {
  var out = $.Deferred()
  getUserEvents(user).done(function(r) { out.resolve(r) }).fail(function(firstXhr) {
    if (window.console) console.warn('[Rubric Calculator] calendar: whole-year request failed (HTTP ' + (firstXhr && firstXhr.status) + '), trying month by month')
    var now = new Date(), months = [], m
    for (m = 0; m <= now.getMonth(); m++) months.push(m)
    var lists = [], failure = null
    var pending = months.map(function(mo) {
      var first = new Date(now.getFullYear(), mo, 1), last = new Date(now.getFullYear(), mo + 1, 0)
      if (last > now) last = now
      return compassPost("/Services/Calendar.svc/GetEventsByUser", {
        userId: user, homePage: true, activityId: null, subjectId: null, locationId: null, staffIds: null,
        startDate: ymd(first), endDate: ymd(last), page: 1, start: 0, limit: 500
      }, { user: user }).done(function(r) {
        var list = r && r.d
        if (list && !Array.isArray(list)) list = list.data || list.events || []
        lists.push(Array.isArray(list) ? list : [])
      }).fail(function(xhr) { failure = failure || xhr })
    })
    // Wait for every month, whether it worked or not.
    var waits = pending.map(function(p) { var w = $.Deferred(); p.always(function() { w.resolve() }); return w.promise() })
    $.when.apply($, waits).done(function() {
      if (failure) out.reject(failure)
      else out.resolve({ d: [].concat.apply([], lists) })
    })
  })
  return out.promise()
}

// What fields do calendar events carry? Used to find the field that says whether the student was
// marked present (not known yet). Records every key name seen, and the (few, short) values of any key
// whose name looks like attendance. Never records titles, names or ids.
var eventFieldInfo = { keys: {}, flagged: {}, events: 0 }
var ATTENDANCE_KEY = /attend|present|absen|roll|status|mark|state|late|explain|approv/i
function noteEventFields(e) {
  eventFieldInfo.events++
  Object.keys(e || {}).forEach(function(k) {
    eventFieldInfo.keys[k] = (eventFieldInfo.keys[k] || 0) + 1
    var v = e[k]
    if (!ATTENDANCE_KEY.test(k) || v === null || typeof v === 'object') return
    var vals = eventFieldInfo.flagged[k] || (eventFieldInfo.flagged[k] = {})
    var shown = String(v).slice(0, 30)
    if (Object.keys(vals).length < 8 || vals[shown]) vals[shown] = (vals[shown] || 0) + 1
  })
}
function eventFieldsText() {
  var lines = ['Calendar event fields (' + eventFieldInfo.events + ' events, titles and names not recorded)',
    'All fields: ' + Object.keys(eventFieldInfo.keys).sort().join(', ')]
  Object.keys(eventFieldInfo.flagged).sort().forEach(function(k) {
    var vals = eventFieldInfo.flagged[k]
    lines.push(k + ' = ' + Object.keys(vals).map(function(v) { return JSON.stringify(v) + ' x' + vals[v] }).join(', '))
  })
  lines.push('Event rolls read: ' + rollInfo.read + ', could not be read: ' + rollInfo.failed + ', student not found on a roll: ' + rollInfo.unmatched)
  lines.push('Roll fields: ' + Object.keys(rollInfo.keys).sort().join(', '))
  lines.push('Roll status codes (s): ' + Object.keys(rollInfo.codes).sort().map(function(c) { return c + ' x' + rollInfo.codes[c] }).join(', ') +
    '   (counted as attended: ' + Object.keys(ROLL_ATTENDED).map(function(c) { return c + ' = ' + ROLL_ATTENDED[c] }).join(', ') + ')')
  return lines.join('\n')
}

// ── Event rolls (attendance) ──────────────────────────────────────────────────
// Each event session has a roll: Attendance.svc/GetRollPackage { instanceId } ->
// d.data.rollData[], one row per student with status s (as read by guess-who.js
// and lesson-presenter.js). Present = 1 (lesson-presenter.js); late = 4 (from the
// AttendanceV2 codes in attendance-class.js; NOT yet confirmed for rolls: check
// the status codes in the "Event fields" panel). Anything else is not attended.
var ROLL_ATTENDED = { 1: 'present', 4: 'late' }
// Which field on a roll row holds the student's id is not confirmed: any of these
// matching the student counts; if none match, the event is not counted.
var ROLL_ID_FIELDS = ['uid', 'userId', 'id', 'ui', 'studentId', 'u']
var rollCache = {}, rollQueue = [], rollRunning = 0, ROLL_MAX = 4
var rollInfo = { read: 0, failed: 0, keys: {}, codes: {}, unmatched: 0 }   // diagnostics, no names

function noteRollRow(r) {
  Object.keys(r || {}).forEach(function(k) { rollInfo.keys[k] = (rollInfo.keys[k] || 0) + 1 })
  var code = r && r.s != null ? String(r.s) : '(none)'
  rollInfo.codes[code] = (rollInfo.codes[code] || 0) + 1
}
function pumpRolls() {
  while (rollRunning < ROLL_MAX && rollQueue.length) {
    rollRunning++
    rollQueue.shift()(function() { rollRunning--; pumpRolls() })
  }
}
// One request per event session, shared by every student in the class.
// Resolves with the roll rows, or null if the roll could not be read.
function getRoll(instanceId) {
  if (rollCache[instanceId]) return rollCache[instanceId]
  var d = $.Deferred()
  rollCache[instanceId] = d.promise()
  rollQueue.push(function(done) {
    compassPost('/Services/Attendance.svc/GetRollPackage', { instanceId: instanceId }, {})
      .done(function(r) {
        var rows = r && r.d && r.d.data && r.d.data.rollData
        if (Array.isArray(rows)) { rollInfo.read++; rows.forEach(noteRollRow); d.resolve(rows) }
        else { rollInfo.failed++; d.resolve(null) }
      })
      .fail(function() { rollInfo.failed++; d.resolve(null) })
      .always(done)
  })
  pumpRolls()
  return d.promise()
}
function rollRowFor(rows, user) {
  return rows.filter(function(r) {
    return ROLL_ID_FIELDS.some(function(k) { return r[k] != null && String(r[k]) === String(user) })
  })[0]
}
// 'attended' if present or late on ANY of the event's sessions (a multi-day event
// counts once); 'missed' if a roll shows them not attending and none shows them
// attending; 'unknown' if no roll could be read, marked or matched to the student.
function eventAttendance(instanceIds, user) {
  var out = $.Deferred(), i = 0, missed = false
  function next() {
    if (i >= instanceIds.length) { out.resolve(missed ? 'missed' : 'unknown'); return }
    getRoll(instanceIds[i++]).done(function(rows) {
      if (!rows) return next()
      var row = rollRowFor(rows, user)
      if (!row) { rollInfo.unmatched++; return next() }
      if (ROLL_ATTENDED[row.s]) { out.resolve('attended'); return }
      if (row.s != null && row.s !== 0 && row.s !== '0') missed = true   // 0 / blank = roll not marked
      next()
    })
  }
  next()
  return out.promise()
}

var classEventGroups = {} // "type | group" -> { students: {uid:1}, titles: {title:count}, attended: n }

function loadEventGroups(user) {
  getUserEventsWithFallback(user).done(function(r) {
    try {
      var list = r && r.d
      if (list && !Array.isArray(list)) list = list.data || list.events || []
      if (!Array.isArray(list)) list = []
      var now = Date.now(), seen = {}, counts = {}, total = 0, events = []
      list.forEach(function(e) {
        // Skip normal timetabled lessons (activityType 1 = class) and anything not yet started.
        if (e.activityType === 1) return
        noteEventFields(e)
        var start = Date.parse(e.start)
        if (!isNaN(start) && start > now) return
        var title = String(e.title || e.longTitleWithoutTime || e.longTitle || '').trim()
        // A multi-day event appears once per day: count it once.
        var key = (e.activityId != null ? e.activityId : '') + '|' + title
        if (seen[key]) {
          // Another day of the same event: keep its session so its roll can be checked too.
          if (e.instanceId && seen[key].instances.indexOf(e.instanceId) < 0) seen[key].instances.push(e.instanceId)
          return
        }
        seen[key] = { instances: e.instanceId ? [e.instanceId] : [] }
        var type = String(e.activityTypeName || ('Type ' + e.activityType)).trim()
        var excluded = EXCLUDED_ACTIVITY_TYPES.indexOf(Number(e.activityType)) >= 0
        if (excluded) excludedTypeLabels[type] = true
        // Excluded types get their own group so they never reach the count.
        var group = type + ' | ' + (excluded ? 'Type ' + e.activityType + ' (excluded)' : eventKeywordGroup(title))
        seen[key].group = group
        seen[key].counted = !excluded && COUNTED_EVENT_GROUPS.indexOf(group.split(' | ')[1]) >= 0
        events.push(seen[key])
        counts[group] = (counts[group] || 0) + 1
        total++
        var cg = classEventGroups[group] || (classEventGroups[group] = { students: {}, titles: {} })
        cg.students[user] = 1
        if (title) cg.titles[title] = (cg.titles[title] || 0) + 1
      })
      // Totals by keyword group (Compass type is shown in the class summary).
      var byGroup = {}
      Object.keys(counts).forEach(function(g) { var k = g.split(' | ')[1]; byGroup[k] = (byGroup[k] || 0) + counts[g] })
      var st = ecState(user)
      st.groups = byGroup
      // Check the roll of every event in a counted group (other groups never count).
      var toCheck = events.filter(function(ev) { return ev.counted })
      if (toCheck.length) $('.dash' + user + ' .extra-curricular').empty().append($('<span>').addClass('detail-text').text('Checking ' + toCheck.length + ' event roll' + (toCheck.length !== 1 ? 's' : '') + '…'))
      var attendedGroups = {}, unknownRolls = 0
      var checks = toCheck.map(function(ev) {
        return eventAttendance(ev.instances, user).done(function(result) {
          if (result === 'attended') {
            var g = ev.group.split(' | ')[1]
            attendedGroups[g] = (attendedGroups[g] || 0) + 1
            classEventGroups[ev.group].attended = (classEventGroups[ev.group].attended || 0) + 1
          } else if (result === 'unknown') unknownRolls++
        })
      })
      $.when.apply($, checks).always(function() {
        st.attendedGroups = attendedGroups
        st.unknownRolls = unknownRolls
        st.calendarReady = true
        renderExtraCurricular(user)
        renderEventGroupSummary()
      })
    } catch (e) {
      if (window.console) console.error('[Rubric Calculator] calendar events not understood for user ' + user, e)
      ecState(user).calendarFailed = 'unexpected data'
      renderExtraCurricular(user)
    }
  }).fail(function(xhr) {
    if (window.console) console.warn('[Rubric Calculator] calendar events failed for user ' + user + ' (HTTP ' + (xhr && xhr.status) + ')')
    ecState(user).calendarFailed = 'HTTP ' + (xhr && xhr.status)
    renderExtraCurricular(user)
  })
}

// Class-wide list of every group found, with example event titles.
function renderEventGroupSummary() {
  var groups = Object.keys(classEventGroups)
  if (!groups.length) return
  groups.sort(function(a, b) {
    return Object.keys(classEventGroups[b].titles).length - Object.keys(classEventGroups[a].titles).length
  })
  var box = $('#event-groups').empty()
  box.append($('<h3>').text('Event groups found for this class (calendar, 1 Jan to today)'))
  var t = $('<table>').appendTo(box)
  t.append($('<tr>').append($('<th>').text('Compass type'), $('<th>').text('Group'), $('<th>').text('Counts?'), $('<th>').text('Different events'), $('<th>').text('Students'), $('<th>').text('Attended'), $('<th>').text('Examples')))
  groups.forEach(function(g) {
    var cg = classEventGroups[g], titles = Object.keys(cg.titles).sort(function(a, b) { return cg.titles[b] - cg.titles[a] })
    t.append($('<tr>').append(
      $('<td>').text(g.split(' | ')[0]), $('<td>').text(g.split(' | ')[1]),
      $('<td>').text(!excludedTypeLabels[g.split(' | ')[0]] && COUNTED_EVENT_GROUPS.indexOf(g.split(' | ')[1]) >= 0 ? 'Yes' : 'No'),
      $('<td>').text(titles.length), $('<td>').text(Object.keys(cg.students).length),
      $('<td>').text(!excludedTypeLabels[g.split(' | ')[0]] && COUNTED_EVENT_GROUPS.indexOf(g.split(' | ')[1]) >= 0 ? (cg.attended || 0) : 'not checked'),
      $('<td>').text(titles.slice(0, 5).join('; ') + (titles.length > 5 ? '; …' : ''))))
  })
  // For checking attendance on events: which fields does the calendar give us?
  var det = $('<details>').addClass('ec-fields').appendTo(box)
  $('<summary>').text('Event fields (to check attendance): copy and send to the developer').appendTo(det)
  $('<textarea>').attr({ readonly: true, rows: 8 }).css({ width: '100%', fontSize: '11px' }).val(eventFieldsText()).appendTo(det)
}

// ── Kick off ──────────────────────────────────────────────────────────────────
getStudents(startDate, endDate, activityId).done(loadStudents)

})
