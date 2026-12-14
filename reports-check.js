// Current version at 8 December 2026 (tick to confirm warnings) (keep RC_VERSION below in step)
$(document).ready(function() {

  if (!window.single) {
    window.single = true
  } else {
    // Already open: clicking the bookmarklet again refreshes the data
    // instead of silently doing nothing.
    if (window.rcRefreshAll) window.rcRefreshAll()
    return
  }

  if ($('body #dash').length) {
    $('body #dash').remove()
  }

  // ── Request queue ─────────────────────────────────────────────────────────
  // Only this many classes fetch data from Compass at the same time.
  // Without this, a teacher with 25 classes fires 75 requests all at once,
  // which is what was causing the slow loading.
  var MAX_CONCURRENT = 4
  var queue = []
  var runningCount = 0

  function queueTask(fn) {
    queue.push(fn)
    runNext()
  }
  function runNext() {
    if (runningCount >= MAX_CONCURRENT || queue.length === 0) return
    runningCount++
    var fn = queue.shift()
    fn(function() {
      runningCount--
      runNext()
    })
  }

  // ── Year level & minimum task logic ──────────────────────────────────────
  var HIGH_TASK_SUBJECTS = ['English', 'Mathematics']
  var CORE_SUBJECTS      = ['English', 'Mathematics', 'Humanities', 'Science', 'Physical Education']

  function detectYearLevel(subjectName, activityName) {
    var subjectMatch = subjectName.match(/^Year\s+([78])\b/i)
    if (subjectMatch) return parseInt(subjectMatch[1])
    var activityMatch = activityName.match(/^([78])[A-Z]/i)
    if (activityMatch) return parseInt(activityMatch[1])
    return null
  }

  // ── Cycle-scoped task filter ─────────────────────────────────────────────
  // GetAllLearningTasksByActivityId is scoped to an ACTIVITY only — it has no
  // cycle parameter, so for a full-year class it returns BOTH semesters'
  // learning tasks. Compass itself is not at fault here: the activities list
  // (GetOpenCycleActivitiesByUserId) is correctly cycle-scoped, and every
  // task carries semesterReportCycles telling us which cycle it belongs to.
  //
  // Previously only processTaskIssues applied this filter. That meant
  // processExcellenceEndeavour saw Semester Two's tasks while reporting on
  // Semester One — and because those tasks are unsubmitted and ungraded
  // until that semester is marked, they set allOnTime/allGradesEntered to
  // false and silently disqualified students from Semester One awards.
  //
  // Defined once, used by all three consumers, so the three can't drift apart.
  function tasksForCycle(taskData, cycleId) {
    if (!taskData || !taskData.d || !taskData.d.data) return []
    return taskData.d.data.filter(function(t) {
      return t.semesterReportCycles && t.semesterReportCycles.some(function(s) {
        return s.includeInSemesterReports === true && s.reportCycleId == cycleId
      })
    })
  }

  // Same exam test as the Advisory Rubric Calculator: "exam"/"examination"
  // as a whole word in the task name (so not "example").
  function isExamTask(t) {
    return /\bexam(s|ination|inations)?\b/i.test((t && t.name) || '')
  }

  // ── Matching a report line to its Learning Task ───────────────────────────
  // A report line is matched to its task by line.itemName against the task's
  // "Title on Report" (taskTitleOnReport, else name), ignoring case and
  // spacing. UNVERIFIED against live Compass data: use "Copy diagnostics" on a
  // class to see what the real itemName values are.
  function taskKey(x) { return String(x || '').replace(/\s+/g, ' ').trim().toLowerCase() }

  // Per-task submission data for one cycle (students matched by numeric id, as
  // in Andrew's loadGPA pattern).
  function buildTaskIndex(taskData, cycleId) {
    var idx = { byTitle: {}, exams: [], submittedAny: {}, tasks: [] }
    $.each(tasksForCycle(taskData, cycleId), function() {
      var label = this.taskTitleOnReport || this.name || ''
      var entry = { label: label, name: this.name || '', exam: isExamTask(this), submitted: {}, listed: {} }
      $.each(this.students || [], function() {
        entry.listed[this.userId] = true
        if (this.submissionStatus === 3 || this.submissionStatus === 4) {
          entry.submitted[this.userId] = true
          idx.submittedAny[this.userId] = true
        }
      })
      var key = taskKey(label)
      if (!idx.byTitle[key]) idx.byTitle[key] = []
      idx.byTitle[key].push(entry)
      if (entry.exam) idx.exams.push(entry)
      idx.tasks.push(entry)
    })
    return idx
  }

  // How many of this cycle's tasks the student is on but has NOT submitted:
  // { tasks: non-exam tasks, exams: exam tasks, listed: tasks they are on }.
  // Used to count 'Not Submitted' report lines against real unsubmitted tasks.
  function unsubmittedFor(idx, studentId) {
    var r = { tasks: 0, exams: 0, listed: 0 }
    $.each(idx.tasks, function() {
      if (!this.listed[studentId]) return
      r.listed++
      if (this.submitted[studentId]) return
      if (this.exam) r.exams++; else r.tasks++
    })
    return r
  }

  // Which task(s) does this report line belong to?
  //   how: 'exact' (one task with that title) | 'several' (same title on more
  //   than one task) | 'exam' (one exam task, line looks like an exam line) |
  //   'several exams' | 'none'.
  // The exam line's itemName is often not the task's title, so an exam-looking
  // line (itemName contains "exam", or field "Performance") that matched no
  // title is compared with the cycle's exam task(s) only, never with the KATs.
  function matchReportLine(idx, itemName, fieldName) {
    var cands = itemName ? (idx.byTitle[taskKey(itemName)] || []) : []
    var how = cands.length === 1 ? 'exact' : (cands.length > 1 ? 'several' : 'none')
    if (!cands.length && idx.exams.length && (/exam/i.test(itemName || '') || fieldName === 'Performance')) {
      cands = idx.exams
      how = cands.length === 1 ? 'exam' : 'several exams'
    }
    return { cands: cands, how: how }
  }

  // ── GPA = the class's Progress Report average ────────────────────────────
  // The GPA for awards is the student's average in THIS class on the latest
  // Progress Report of the semester: the "Avg." at the end of the class's row in
  // Compass's Progress Reports grid (each Area of Assessment option has a value,
  // e.g. Consistently 4 ... Rarely 1; Absent has none and is left out).
  // Compass dates: report cycles give 'dd/mm/yyyy' text, progress cycles a date.
  function parseCompassDate(v) {
    if (v instanceof Date) return isNaN(v) ? null : v
    var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(v == null ? '' : v).trim())
    var d = m ? new Date(+m[3], +m[2] - 1, +m[1]) : new Date(v)
    return v == null || v === '' || isNaN(d) ? null : d
  }

  // The latest progress cycle that starts inside the report cycle (on or after
  // its start, before the next report cycle starts) and has already begun.
  function pickProgressCycle(cycles, from, to, now) {
    var best = null
    $.each(cycles || [], function() {
      var s = parseCompassDate(this.start)
      if (!s || s > now) return
      if (from && s < from) return
      if (to && s >= to) return
      if (!best || s > best.s) best = { s: s, id: this.id, name: this.name || ('Progress cycle ' + this.id) }
    })
    return best
  }

  // GetResultsByCycleAndActivity -> { userId: average } (the grid's Avg. column).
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

  // ── Excellence & Endeavour: who passes, and if not, why ───────────────────
  // One small function per rule, shared by the awards panel and Diagnostics.
  //   assessAwardStudents  everything except GPA (submitted, results, exam, grades)
  //   isExamLine           is this report line the exam's, not a KAT's?
  // Every student ends with ONE outcome (s.final): 'excellence', 'endeavour',
  // or the first reason they miss out, so the panel can always say why.
  var AWARD_GPA_MIN = 3.75
  var AWARD_GRADE_FIELDS = { 'Overall Assessment': true, 'Performance': true, 'Grading: Achievement': true }
  var AWARD_GOOD_GRADES = { 'Working Above Expected Level': true, 'Working Well Above Expected Level': true }
  var AWARD_REASON_TEXT = {
    'not-in-tasks': "not found in this class's tasks",
    'not-submitted': 'a task is not submitted',
    'no-result': 'a task has no grade entered',
    'exam-not-finished': 'exam result not entered',
    'exam-absent': 'absent for the exam',
    'not-assessed': 'Not Assessed or Not Submitted on the report',
    'no-grade': 'no Working-level grade on the report',
    'gpa-low': 'GPA below ' + AWARD_GPA_MIN,
    'no-gpa': 'no Progress Report GPA for this class'
  }

  function isNumericText(v) { return /^-?\d+(\.\d+)?$/.test(String(v == null ? '' : v).trim()) }

  // The exam's grade line (named "Performance", or its item name says exam, or
  // it matches only exam tasks). An exam must be FINISHED but is not graded
  // for Excellence, which is about the KAT grades.
  function isExamLine(idx, line) {
    if (/exam/i.test(line.itemName || '') || line.name === 'Performance') return true
    var m = matchReportLine(idx, line.itemName, line.name)
    return m.cands.length > 0 && m.cands.every(function(c) { return c.exam })
  }

  // Everything except GPA. Returns { students: [...], hasExam, hasTasks }.
  // Each student: id, name, code (null = passes so far), why (text), kat
  // (KAT grade lines), overall, exam, excellence, weak (first KAT grade below
  // Working Above).
  function assessAwardStudents(reportData, taskData, cycleId) {
    var idx = buildTaskIndex(taskData, cycleId)
    var byStudent = {}
    $.each(tasksForCycle(taskData, cycleId), function() {
      var exam = isExamTask(this)
      var label = this.taskTitleOnReport || this.name || '(unnamed task)'
      $.each(this.students || [], function() {
        var rec = byStudent[this.userId] || (byStudent[this.userId] = {})
        var hasResult = !!(this.results && this.results.length)
        if (exam) {
          // Exams usually have no online submission: finished = a result is entered.
          if (!hasResult) rec.examNotFinished = true
        } else {
          if (this.submissionStatus !== 3 && this.submissionStatus !== 4 && !rec.notSubmitted) rec.notSubmitted = label
          if (!hasResult && !rec.noResult) rec.noResult = label
        }
      })
    })

    var students = []
    $.each((reportData && reportData.d && reportData.d.entities) || [], function() {
      var s = { id: this.id, name: this.name, code: null, why: '', kat: [], overall: [], exam: [], excellence: false, weak: '' }
      var notAssessed = false, examAbsent = false
      $.each(this.results || [], function() {
        var v = this.displayValue
        if (v == 'Not Assessed' || v == 'Not Submitted') notAssessed = true
        if (v == 'Absent' && /exam/i.test((this.itemName || '') + ' ' + (this.name || ''))) examAbsent = true
        // A bare number (an exam mark) or a blank is not a labelled grade.
        if (AWARD_GRADE_FIELDS[this.name] && v != null && String(v).trim() !== '' && !isNumericText(v)) {
          if (this.name === 'Overall Assessment') s.overall.push(v)
          else if (isExamLine(idx, this)) s.exam.push(v)
          else s.kat.push({ label: this.itemName || '', grade: v })
        }
      })

      var rec = byStudent[s.id]
      if (!rec) s.code = 'not-in-tasks'
      else if (rec.notSubmitted) { s.code = 'not-submitted'; s.why = rec.notSubmitted }
      else if (rec.noResult) { s.code = 'no-result'; s.why = rec.noResult }
      else if (rec.examNotFinished) s.code = 'exam-not-finished'
      else if (examAbsent) s.code = 'exam-absent'
      else if (notAssessed) s.code = 'not-assessed'
      else if (!s.kat.length && !s.overall.length && !s.exam.length) s.code = 'no-grade'

      // Excellence is judged on the KAT grade lines. Only if the report has no
      // per-task grade lines at all do we fall back to the Overall Assessment.
      var judged = s.kat.length ? s.kat : s.overall.map(function(g) { return { label: 'Overall Assessment', grade: g } })
      s.excellence = judged.length > 0 && judged.every(function(j) { return AWARD_GOOD_GRADES[j.grade] })
      var weak = judged.filter(function(j) { return !AWARD_GOOD_GRADES[j.grade] })[0]
      if (weak) s.weak = (weak.label ? weak.label + ': ' : '') + weak.grade
      s.grades = judged.length ? judged.map(function(j) { return j.grade }) : s.exam
      s.final = s.code
      students.push(s)
    })
    return { students: students, hasExam: idx.exams.length > 0, hasTasks: idx.tasks.length > 0 }
  }

  function awardWhy(s) {
    var t = AWARD_REASON_TEXT[s.code] || s.code
    return s.why ? t + ': ' + s.why : t
  }

  // Counts only (no names): outcome -> number of students.
  function awardCounts(students) {
    var c = {}
    $.each(students, function() {
      var k = this.final || 'endeavour'
      c[k] = (c[k] || 0) + 1
      if (this.final === 'endeavour' && this.weak) c['endeavour-held-back-from-excellence-by-a-KAT-grade'] = (c['endeavour-held-back-from-excellence-by-a-KAT-grade'] || 0) + 1
    })
    return c
  }

  // Plain-text diagnostics for one class. Contains NO student names, ids or
  // per-student grades: only task titles, the names of the report lines, how
  // many students have each, and the kinds of value seen. Free text (comments)
  // is never copied.
  function diagnosticsText(reportData, taskData, cycleId, finalCounts, gpaSource) {
    var idx = buildTaskIndex(taskData, cycleId)
    var out = ['Reports Check diagnostics (no student names, ids or grades)', '', 'Tasks in this cycle: ' + idx.tasks.length]
    $.each(idx.tasks, function() {
      out.push('  - name="' + this.name + '" | titleOnReport="' + this.label + '" | exam=' + (this.exam ? 'yes' : 'no'))
    })
    var lines = {}
    var entities = (reportData && reportData.d && reportData.d.entities) || []
    $.each(entities, function() {
      $.each(this.results || [], function() {
        var key = (this.name || '') + ' | ' + (this.itemName || '')
        if (!lines[key]) lines[key] = { n: 0, values: {}, field: this.name || '', item: this.itemName || '' }
        lines[key].n++
        var v = String(this.displayValue || '')
        var kind = /^-?\d+(\.\d+)?$/.test(v) ? '(number)'
          : (/^(Not Submitted|Not Assessed|Absent)$/.test(v) || /^Working [A-Za-z ]+ Level$/.test(v)) ? v
          : (v ? '(text)' : '(blank)')
        lines[key].values[kind] = true
      })
    })
    out.push('', 'Report lines: ' + Object.keys(lines).length + ' (field | itemName | students | values | matched to)')
    $.each(lines, function(key, l) {
      var m = matchReportLine(idx, l.item, l.field)
      var vals = Object.keys(l.values)
      var role = !AWARD_GRADE_FIELDS[l.field] ? '-' : l.field === 'Overall Assessment' ? 'overall (fallback)' : isExamLine(idx, { name: l.field, itemName: l.item }) ? 'exam (not graded)' : 'KAT grade'
      out.push('  - ' + key + ' | ' + l.n + ' | ' + (vals.length > 8 ? vals.slice(0, 8).join(', ') + ', …' : vals.join(', ')) + ' | ' + m.how +
        (m.cands.length ? ' (' + m.cands.map(function(c) { return c.label }).join('; ') + ')' : '') + ' | award role: ' + role)
    })
    // Why students do or don't get an award (counts only). Before the GPA
    // lookups finish, only the task and grade checks are known.
    var counts = finalCounts
    var pending = !counts
    if (!counts) { var a = assessAwardStudents(reportData, taskData, cycleId); counts = awardCounts(a.students); if (!a.hasTasks) counts['no tasks linked to this semester'] = 1; if (!a.hasExam) counts['no exam task found'] = 1 }
    out.push('', 'GPA source: ' + (gpaSource || 'not looked up yet'))
    out.push('Awards check for this class (counts of students, no names)' + (pending ? ' - before GPA:' : ':'))
    $.each(counts, function(k, n) { out.push('  - ' + (AWARD_REASON_TEXT[k] || k) + ': ' + n) })
    return out.join('\n')
  }

  function getMinTasks(subjectName, activityName) {
    var yr = detectYearLevel(subjectName, activityName)
    if (yr !== 7 && yr !== 8) return 3
    var isHighTask = HIGH_TASK_SUBJECTS.some(function(s) {
      return subjectName.toLowerCase().includes(s.toLowerCase())
    })
    if (isHighTask) return 4
    var isCore = CORE_SUBJECTS.some(function(core) {
      return subjectName.toLowerCase().includes(core.toLowerCase())
    })
    return isCore ? 3 : 2
  }

  // ── Styles ────────────────────────────────────────────────────────────────
  $(`<div id="dash"><style>
    #dash * { box-sizing: border-box; margin: 0; padding: 0; }
    #dash {
      position: fixed;
      top: 0; left: 0; right: 0; bottom: 0;
      z-index: 10000;
      background: #f0f2f5;
      font-family: 'Inter', system-ui, -apple-system, sans-serif;
      font-size: 14px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      color: #1a1d23;
    }

    #dash .rc-topbar {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 0 20px;
      height: 52px;
      background: white;
      border-bottom: 1px solid #e2e5ea;
      flex-shrink: 0;
      box-shadow: 0 1px 3px rgba(0,0,0,0.06);
    }
    #dash .rc-version { font-size: 11px; color: #6b7280; white-space: nowrap; }
    #dash .rc-topbar h1 { font-size: 15px; font-weight: 600; white-space: nowrap; }
    #dash .rc-divider { width: 1px; height: 18px; background: #e2e5ea; flex-shrink: 0; }
    #dash .rc-cycle-select {
      font-family: inherit;
      font-size: 13px;
      font-weight: 500;
      padding: 5px 10px;
      border: 1px solid #e2e5ea;
      border-radius: 6px;
      background: #f8f9fa;
      color: #1a1d23;
      cursor: pointer;
      min-width: 180px;
    }
    #dash .rc-cycle-select:focus { outline: none; border-color: #0057d9; }

    #dash .rc-loaded-at { margin-left: auto; padding: 0 8px; font-size: 11px; color: #6b7280; white-space: nowrap; }
    #dash .rc-refresh-btn { cursor: pointer; padding: 0 6px; font-size: 14px; color: #0057d9; user-select: none; }
    #dash .rc-refresh-btn:hover { color: #003b94; }
    #dash .rc-class-error { margin: 8px 14px; padding: 8px 12px; background: #fee2e2; border: 1px solid #fca5a5; border-radius: 6px; color: #991b1b; font-size: 12px; font-weight: 500; }
    #dash .rc-retry-btn { margin-left: 8px; padding: 2px 10px; border: 1px solid #b91c1c; border-radius: 4px; background: white; color: #991b1b; font-size: 12px; cursor: pointer; }

    #dash .rc-diag { margin: 8px 14px; padding: 10px 12px; background: #f8f9fa; border: 1px solid #e2e5ea; border-radius: 6px; font-size: 12px; }
    #dash .rc-diag-note { color: #374151; margin-bottom: 6px; }
    #dash .rc-diag textarea { width: 100%; font-family: ui-monospace, monospace; font-size: 11px; margin-bottom: 6px; }
    #dash .rc-diag-btn { cursor: pointer; padding: 0 6px; font-size: 11px; color: #0057d9; text-decoration: underline; user-select: none; }
    #dash [role=button]:focus-visible, #dash .rc-load-all:focus-visible, #dash .rc-retry-btn:focus-visible { outline: 2px solid #0057d9; outline-offset: 2px; }

    #dash .rc-spacer { flex: 1; }
    #dash .rc-topbar-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 12px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      border: 1px solid #e2e5ea;
      background: white;
      color: #374151;
      white-space: nowrap;
      transition: background 0.12s;
    }
    #dash .rc-topbar-btn:hover { background: #f3f4f6; }
    #dash .rc-topbar-btn.primary { background: #0057d9; color: white; border-color: #0057d9; }
    #dash .rc-topbar-btn.primary:hover { background: #004ab5; }
    #dash .rc-topbar-btn.close-btn { background: #1a1d23; color: white; border-color: #1a1d23; }
    #dash .rc-topbar-btn.close-btn:hover { background: #374151; }

    #dash .rc-body { flex: 1; overflow-y: auto; padding: 16px 20px 40px; }

    #dash .rc-stats { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
    #dash .rc-stat {
      display: flex; align-items: center; gap: 8px;
      background: white; border: 1px solid #e2e5ea; border-radius: 8px;
      padding: 7px 13px; font-size: 12px; font-weight: 500; color: #6b7280;
    }
    #dash .rc-stat strong { font-size: 15px; font-weight: 700; color: #1a1d23; }
    #dash .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
    #dash .dot-green  { background: #16a34a; }
    #dash .dot-amber  { background: #d97706; }
    #dash .dot-red    { background: #dc2626; }
    #dash .dot-blue   { background: #0057d9; }

    #dash .rc-allclear {
      display: none;
      align-items: flex-start;
      gap: 10px;
      background: #f0fdf4;
      border: 1px solid #86efac;
      border-left: 4px solid #16a34a;
      border-radius: 8px;
      padding: 12px 16px;
      margin-bottom: 12px;
      font-size: 13px;
      color: #15803d;
      line-height: 1.6;
    }
    #dash .rc-allclear strong { font-weight: 600; display: block; margin-bottom: 2px; }

    #dash .rc-rule-note {
      font-size: 11.5px;
      color: #374151;
      background: #e8f0fe;
      border: 1px solid #c7d9fb;
      border-radius: 6px;
      padding: 7px 12px;
      margin-bottom: 12px;
      line-height: 1.6;
    }

    #dash .rc-staff-block {
      background: white;
      border: 1px solid #e2e5ea;
      border-radius: 10px;
      margin-bottom: 10px;
      overflow: hidden;
      box-shadow: 0 1px 2px rgba(0,0,0,0.04);
    }
    #dash .rc-staff-header {
      display: flex; align-items: center; gap: 10px;
      padding: 10px 14px;
      background: #fafbfc;
      border-bottom: 1px solid #e2e5ea;
      cursor: pointer;
      user-select: none;
    }
    #dash .rc-staff-header:hover { background: #f3f4f6; }
    #dash .rc-chevron { font-size: 9px; color: #9ca3af; transition: transform 0.15s; flex-shrink: 0; }
    #dash .rc-staff-block.open .rc-staff-header .rc-chevron { transform: rotate(90deg); }
    #dash .rc-staff-name { font-weight: 600; font-size: 13px; flex: 1; }
    #dash .rc-staff-pill {
      font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 20px; white-space: nowrap;
    }
    #dash .rc-staff-pill.complete { background: #dcfce7; color: #15803d; }
    #dash .rc-staff-pill.warning  { background: #fef3c7; color: #92400e; }
    #dash .rc-staff-pill.error    { background: #fee2e2; color: #991b1b; }
    #dash .rc-staff-pill.loading  { background: #f3f4f6; color: #6b7280; }
    #dash .rc-email-btn {
      font-size: 11px; font-weight: 500; padding: 3px 9px; border-radius: 5px;
      border: 1px solid #c7d9fb; background: #e8f0fe; color: #0057d9; cursor: pointer; white-space: nowrap;
    }
    #dash .rc-email-btn:hover { background: #d1e3fc; }
    #dash .rc-staff-body { display: none; }
    #dash .rc-staff-block.open .rc-staff-body { display: block; }
    #dash .rc-progress-bar { height: 2px; background: #f0f2f5; }
    #dash .rc-progress-fill { height: 100%; background: #0057d9; width: 0%; transition: width 0.3s ease; }

    #dash .rc-activity { border-bottom: 1px solid #f3f4f6; }
    #dash .rc-activity:last-child { border-bottom: none; }
    #dash .rc-activity-header {
      display: flex; align-items: center; gap: 8px;
      padding: 8px 14px 8px 26px; cursor: pointer; transition: background 0.1s;
    }
    #dash .rc-activity-header:hover { background: #f9fafb; }
    #dash .rc-act-status-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
    #dash .rc-act-name { flex: 1; font-size: 12.5px; }
    #dash .rc-act-name a { color: #0057d9; text-decoration: none; font-weight: 500; }
    #dash .rc-act-name a:hover { text-decoration: underline; }
    #dash .rc-act-name .rc-act-subject { color: #9ca3af; font-weight: 400; }

    #dash .rc-kats { display: flex; gap: 4px; flex-wrap: wrap; }
    #dash .rc-kat {
      font-size: 10.5px; font-weight: 600; padding: 2px 6px; border-radius: 4px;
      background: #dcfce7; color: #15803d; white-space: nowrap; cursor: default;
    }
    #dash .rc-kat.warning { background: #fef3c7; color: #92400e; }
    #dash .rc-kat.error   { background: #fee2e2; color: #991b1b; }
    #dash .rc-elem-pill {
      font-size: 10.5px; font-weight: 600; padding: 2px 8px; border-radius: 20px; white-space: nowrap;
    }
    #dash .rc-elem-pill.complete { background: #dcfce7; color: #15803d; }
    #dash .rc-elem-pill.error    { background: #fee2e2; color: #991b1b; }
    #dash .rc-elem-pill.warning  { background: #fef3c7; color: #92400e; }
    #dash .rc-elem-pill + .rc-elem-pill { margin-left: 4px; }

    #dash .rc-activity-body { display: none; padding: 0 14px 12px 26px; }
    #dash .rc-activity.open .rc-activity-body { display: block; }

    /* ── Option C: two-column summary groups ── */
    #dash .rc-summary-cols {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    #dash .rc-summary-group {
      border: 1px solid #e2e5ea;
      border-radius: 8px;
      overflow: hidden;
    }
    #dash .rc-summary-group-hdr {
      padding: 6px 10px;
      font-size: 11.5px;
      font-weight: 600;
    }
    #dash .rc-summary-group.lt .rc-summary-group-hdr {
      background: #eff6ff; border-bottom: 1px solid #bfdbfe; color: #1d40ae;
    }
    #dash .rc-summary-group.sem .rc-summary-group-hdr {
      background: #f0fdf4; border-bottom: 1px solid #bbf7d0; color: #15803d;
    }
    #dash .rc-summary-row {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 10px;
      font-size: 11.5px;
      border-bottom: 1px solid #f3f4f6;
      cursor: pointer;
      user-select: none;
    }
    #dash .rc-summary-row:last-child { border-bottom: none; }
    #dash .rc-summary-row:hover { background: #f9fafb; }
    #dash .rc-summary-row-label { flex: 1; color: #374151; }
    #dash .rc-summary-count {
      font-size: 10px;
      font-weight: 700;
      padding: 1px 7px;
      border-radius: 20px;
      flex-shrink: 0;
    }
    #dash .rc-summary-count.error   { background: #fee2e2; color: #991b1b; }
    #dash .rc-summary-count.warning { background: #fef3c7; color: #92400e; }
    #dash .rc-summary-detail {
      display: none;
      padding: 6px 10px 8px 22px;
      background: #fafbfc;
      border-bottom: 1px solid #f3f4f6;
      font-size: 11px;
      color: #6b7280;
      line-height: 1.7;
    }
    #dash .rc-summary-row.open + .rc-summary-detail { display: block; }
    #dash .rc-summary-chevron {
      font-size: 9px;
      color: #9ca3af;
      transition: transform 0.15s;
      flex-shrink: 0;
    }
    #dash .rc-summary-row.open .rc-summary-chevron { transform: rotate(90deg); }
    #dash .rc-summary-row.checked { background: #dcfce7; }
    #dash .rc-summary-row.checked .rc-summary-row-label { color: #166534; }
    #dash .rc-summary-row.checked .rc-summary-count { background: #bbf7d0; color: #166534; }
    #dash .rc-summary-tick { flex-shrink: 0; width: 15px; height: 15px; margin: 0; cursor: pointer; accent-color: #16a34a; }
    #dash .rc-summary-confirm {
      padding: 7px 10px 8px 22px; background: #f0fdf4; border-bottom: 1px solid #bbf7d0;
      font-size: 11.5px; color: #166534; display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
    }
    #dash .rc-summary-confirm button {
      font: inherit; font-weight: 600; padding: 3px 10px; border-radius: 6px; cursor: pointer;
      border: 1px solid #16a34a; background: #16a34a; color: #fff;
    }
    #dash .rc-summary-confirm button.rc-confirm-no { background: #fff; color: #166534; }
    #dash .rc-summary-empty {
      padding: 10px;
      font-size: 11.5px;
      color: #9ca3af;
      text-align: center;
    }

    /* ── Excellence & Endeavour panel ── */
    #dash .rc-excend-panel {
      border: 1px solid #fde68a;
      border-radius: 8px;
      overflow: hidden;
      margin-top: 8px;
    }
    #dash .rc-excend-hdr {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 10px;
      font-size: 11.5px;
      font-weight: 600;
      background: #fffbeb;
      color: #92400e;
      cursor: pointer;
      user-select: none;
    }
    #dash .rc-excend-counts {
      font-size: 11px;
      font-weight: 500;
      color: #b45309;
    }
    #dash .rc-excend-body { background: #fffefb; }
    #dash .rc-excend-row {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 8px 10px;
      font-size: 11.5px;
      border-bottom: 1px solid #fef3c7;
    }
    #dash .rc-excend-row:last-child { border-bottom: none; }
    #dash .rc-excend-tag {
      flex-shrink: 0;
      font-size: 10px;
      font-weight: 700;
      padding: 1px 7px;
      border-radius: 20px;
      margin-top: 1px;
    }
    #dash .rc-excend-tag.excellence { background: #dbeafe; color: #1d40ae; }
    #dash .rc-excend-tag.endeavour  { background: #dcfce7; color: #15803d; }
    #dash .rc-excend-names {
      flex: 1;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
      gap: 4px 16px;
      color: #374151;
      line-height: 1.5;
    }
    #dash .rc-excend-names span { white-space: normal; }
    #dash .rc-excend-why { margin-top: 8px; font-size: 12px; color: #6b7280; }
    #dash .rc-excend-why summary { cursor: pointer; font-weight: 500; }
    #dash .rc-excend-why-sum { margin: 4px 0; }
    #dash .rc-excend-source { margin-top: 8px; font-size: 11px; color: #6b7280; }
    #dash .rc-excend-why-row { padding: 1px 0; }

    #dash .rc-load-all {
      display: inline-flex; align-items: center; gap: 6px; margin: 10px 0;
      padding: 6px 14px; border-radius: 6px; font-size: 12px; font-weight: 500;
      cursor: pointer; background: #0057d9; color: white; border: none;
    }
    #dash .rc-load-all:hover { background: #004ab5; }

    @media print {
      body > *:not(#dash) { display: none !important; }
      #dash { position: static !important; overflow: visible !important; height: auto !important; }
      #dash .rc-topbar-btn, #dash .rc-refresh-btn, #dash .rc-retry-btn, #dash .rc-diag-btn, #dash .rc-diag, #dash .rc-load-all { display: none !important; }
      #dash .rc-staff-body,
      #dash .rc-activity-body,
      #dash .rc-summary-detail { display: block !important; }
      #dash .rc-summary-confirm, #dash .rc-summary-tick { display: none !important; }
    }

  </style></div>`).appendTo('body')

  // ── Stat counters ─────────────────────────────────────────────────────────
  var stats = { complete: 0, warning: 0, error: 0, total: 0 }

  function updateStats() {
    $('#rc-stat-complete strong').text(stats.complete)
    $('#rc-stat-warning strong').text(stats.warning)
    $('#rc-stat-error strong').text(stats.error)
    $('#rc-stat-total strong').text(stats.total)
    if (stats.total > 0 && stats.complete === stats.total) {
      $('#rc-allclear').css('display', 'flex')
    } else {
      $('#rc-allclear').css('display', 'none')
    }
  }

  // ── Class GPA (Progress Report) ───────────────────────────────────────────
  // One request per class (not per student), cached until Refresh. Resolves
  // (never fails) to { avg: {userId: average} | null, cycleName, problem }.
  var progressCyclesPromise = null
  var classGpaCache = {}

  function getProgressCycles() {
    if (!progressCyclesPromise) {
      var one = function(url) {
        var d = $.Deferred()
        $.ajax(url, { data: JSON.stringify({ page: 1, start: 0, limit: 25 }), contentType: 'application/json', type: 'POST' })
          .done(function(r) { d.resolve((r && r.d) || []) }).fail(function() { d.resolve(null) })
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

  // Start of the report cycle and of the next one, from the cycle dropdown.
  function reportCycleBounds(reportCycleId) {
    var from = null, starts = []
    selectCycle.children().each(function() {
      var d = parseCompassDate($(this).attr('data-start'))
      if (!d) return
      starts.push(d)
      if (String($(this).val()) === String(reportCycleId)) from = d
    })
    var to = null
    if (from) $.each(starts, function() { if (this > from && (!to || this < to)) to = this })
    return { from: from, to: to }
  }

  function getClassGPAs(activityId, reportCycleId) {
    var key = activityId + '|' + reportCycleId
    if (!classGpaCache[key]) {
      var d = $.Deferred()
      getProgressCycles().done(function(cycles) {
        if (cycles === null) { d.resolve({ avg: null, cycleName: '', problem: 'the Progress Report list could not be loaded from Compass' }); return }
        var b = reportCycleBounds(reportCycleId)
        var pc = pickProgressCycle(cycles, b.from, b.to, new Date())
        if (!pc) { d.resolve({ avg: null, cycleName: '', problem: 'no Progress Report has started in this semester' }); return }
        $.ajax('/Services/Gpa.svc/GetResultsByCycleAndActivity', {
          data: JSON.stringify({ cycleId: pc.id, entityId: activityId, editing: false }),
          contentType: 'application/json', type: 'POST'
        }).done(function(r) {
          d.resolve({ avg: progressAverages(r), cycleName: pc.name, problem: '' })
        }).fail(function() { d.resolve({ avg: null, cycleName: pc.name, problem: 'the results for "' + pc.name + '" could not be loaded from Compass' }) })
      })
      classGpaCache[key] = d.promise()
    }
    return classGpaCache[key]
  }

  // Rebuild the stat counters from the class dots of the semester on screen,
  // so they stay right after a refresh, a retry or switching semesters.
  function recomputeStats() {
    var acts = $('#rc-cycle-' + selectCycle.val() + ' .rc-activity')
    stats = { complete: 0, warning: 0, error: 0, total: acts.length }
    acts.each(function() {
      var d = $(this).find('.rc-act-status-dot')
      if (d.hasClass('dot-red')) stats.error++
      else if (d.hasClass('dot-amber')) stats.warning++
      else if (d.hasClass('dot-green')) stats.complete++
    })
    updateStats()
  }

  // ── "I have checked this" ticks on warning rows ──────────────────────────
  // A teacher can tick a warning once they have checked it in Compass. The tick
  // is kept in this browser only (no names stored: the key is a hash of the
  // class, the row and the affected students, so it resets if those change).
  var CHECKED_KEY = 'rcChecked'
  function checkHash(str) {
    var h = 5381
    for (var i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0
    return h.toString(36)
  }
  function readChecked() {
    try { return JSON.parse(localStorage.getItem(CHECKED_KEY)) || {} } catch (e) { return {} }
  }
  function writeChecked(id, on) {
    try {
      var all = readChecked()
      if (on) all[id] = 1; else delete all[id]
      localStorage.setItem(CHECKED_KEY, JSON.stringify(all))
    } catch (e) { /* storage blocked: the tick lasts until refresh */ }
  }

  // The dashboard's buttons are <div>/<span>s. Make them reachable with Tab and
  // usable with Enter/Space, and give icon-only ones a spoken name.
  function asButton($el, label) {
    $el.attr({ role: 'button', tabindex: 0 })
    if (label) $el.attr('aria-label', label)
    return $el
  }
  $('#dash').on('keydown', '[role=button]', function(e) {
    if (e.target !== this) return // ignore keys pressed inside a nested button
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $(this).click() }
  })

  function clockTime() {
    var d = new Date()
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2)
  }

  // ── Top bar ───────────────────────────────────────────────────────────────
  // Shown in the top bar. GitHub Pages and the browser can serve an older copy
  // for up to ~15 minutes after an update; this shows which one is running.
  var RC_VERSION = '8 December 2026 (tick to confirm warnings)'
  var topbar = $('<div>').addClass('rc-topbar').appendTo('#dash')
  $('<h1>').text('Reports Check 2.0').appendTo(topbar)
  $('<span>').addClass('rc-version').text('version ' + RC_VERSION).appendTo(topbar)
  $('<div>').addClass('rc-divider').appendTo(topbar)
  var selectCycle = $('<select>').addClass('rc-cycle-select').change(loadCycle).appendTo(topbar)
  $('<div>').addClass('rc-divider').appendTo(topbar)

  $('<div>').addClass('rc-spacer').appendTo(topbar)

  // Refetch everything for the semester on screen: classes, tasks, reports, GPAs.
  function refreshAll() {
    if (!selectCycle.val()) { loadStartup(); return } // nothing loaded yet: start again
    classGpaCache = {}
    progressCyclesPromise = null
    queue.length = 0 // drop any classes still waiting from the previous load
    $('#rc-cycle-' + selectCycle.val()).remove()
    loadCycle()
  }
  window.rcRefreshAll = refreshAll
  asButton($('<div>').addClass('rc-topbar-btn').text('↻ Refresh').attr('title', 'Fetch everything again from Compass').click(refreshAll)).appendTo(topbar)

  if (Compass.organisationUserRoles.ReportsAdmin) {
    asButton($('<div>').addClass('rc-topbar-btn').text('Expand all')).click(function() {
      var isExpand = $(this).text() === 'Expand all'
      $(this).text(isExpand ? 'Collapse all' : 'Expand all')
      if (isExpand) {
        $('.rc-staff-block').addClass('open')
        $('.rc-activity').addClass('open')
        $('.rc-issue-group').addClass('open')
      } else {
        $('.rc-staff-block').removeClass('open')
        $('.rc-activity').removeClass('open')
      }
    }).appendTo(topbar)
  }

  asButton($('<div>').addClass('rc-topbar-btn primary').text('🖨 Print')).click(function() {
    window.print()
  }).appendTo(topbar)

  asButton($('<div>').addClass('rc-topbar-btn close-btn').text('✕ Close')).click(function() {
    window.single = false
    window.rcRefreshAll = null
    $('#dash').remove()
  }).appendTo(topbar)

  // ── Body ──────────────────────────────────────────────────────────────────
  var body = $('<div>').addClass('rc-body').appendTo('#dash')

  var statsBar = $('<div>').addClass('rc-stats').appendTo(body)
  statsBar.append('<div class="rc-stat" id="rc-stat-total"><div class="dot dot-blue"></div><strong>0</strong>&nbsp;Classes</div>')
  statsBar.append('<div class="rc-stat" id="rc-stat-complete"><div class="dot dot-green"></div><strong>0</strong>&nbsp;Complete</div>')
  statsBar.append('<div class="rc-stat" id="rc-stat-warning"><div class="dot dot-amber"></div><strong>0</strong>&nbsp;Warnings</div>')
  statsBar.append('<div class="rc-stat" id="rc-stat-error"><div class="dot dot-red"></div><strong>0</strong>&nbsp;Errors</div>')

  $('<div>').attr('id', 'rc-allclear').addClass('rc-allclear').html(
    '<span style="font-size:20px;flex-shrink:0">✅</span>' +
    '<div><strong>Reports Check 2.0 has no detectable errors.</strong>' +
    'Please download a report from each class in Compass and check the report looks how it should. ' +
    'Completed reports still require proofreading before publishing.</div>'
  ).appendTo(body)

  $('<div>').addClass('rc-rule-note').html(
    '📋 <strong>Task minimums:</strong> Yr 7/8 English &amp; Mathematics = min <strong>4</strong> tasks. ' +
    'Yr 7/8 other core subjects (Humanities, Science, Physical Education) = min <strong>3</strong> tasks. ' +
    'Yr 7/8 non-core subjects = min <strong>2</strong> tasks. Yr 9+ = min <strong>3</strong> tasks. ' +
    '&nbsp;|&nbsp; ⚠️ Tasks must be assigned to <strong>Subjects</strong>, not Classes.'
  ).appendTo(body)

  var cycleContainer = $('<div>').attr('id', 'rc-cycles').appendTo(body)

  // Load the Semester Report cycles (fills the dropdown), then load the classes.
  function loadStartup() {
    $('#rc-startup-error').remove()
    getCycles().done(function(cycles) {
      selectCycle.empty()
      loadCycles(cycles)
      if (!selectCycle.children().length) {
        $('<div>').attr('id', 'rc-startup-error').addClass('rc-class-error')
          .text('Compass has no report cycles for you to check yet.').prependTo(cycleContainer)
        return
      }
      selectCycle.change()
    }).fail(function(xhr) {
      var box = $('<div>').attr('id', 'rc-startup-error').addClass('rc-class-error').prependTo(cycleContainer)
      $('<span>').text('Could not load the report cycles from Compass' + (xhr && xhr.status ? ' (HTTP ' + xhr.status + ')' : '') + '. Check you are still signed in to Compass, then press Retry. ').appendTo(box)
      $('<button>').addClass('rc-retry-btn').text('Retry').click(loadStartup).appendTo(box)
    })
  }
  loadStartup()

  // ── API: Cycles ───────────────────────────────────────────────────────────
  function getCycles() {
    return $.ajax("/Services/Reports.svc/GetCycles", {
      data: JSON.stringify({ page: 1, start: 0, limit: 25 }),
      contentType: 'application/json', type: 'POST'
    })
  }
  function loadCycles(cycles) {
    $.each((cycles && cycles.d) || [], function(i, n) {
      var opt = $('<option>').val(n.id).attr('data-start', n.start).text(n.name + ' ' + n.year).appendTo(selectCycle)
      if (i === 0) opt.attr('selected', 'selected')
    })
  }

  // ── Cycle ─────────────────────────────────────────────────────────────────
  function loadCycle() {
    var cycleId = selectCycle.val()
    $('#rc-cycles .rc-cycle').hide()
    stats = { complete: 0, warning: 0, error: 0, total: 0 }
    updateStats()
    if ($(`#rc-cycle-${cycleId}`).length) {
      $(`#rc-cycle-${cycleId}`).show()
      recomputeStats()
    } else {
      var cycle = $('<div>').addClass('rc-cycle').attr('id', `rc-cycle-${cycleId}`).appendTo(cycleContainer)
      renderStaffBlock(cycle, Compass.organisationUserId, selectCycle.children('option:selected').text(), cycleId)
      if (Compass.organisationUserRoles.ReportsAdmin) {
        $('<button>').addClass('rc-load-all').text('👥 Load All Staff').click(function() {
          var btn = $(this)
          btn.prop('disabled', true).text('Loading staff…')
          getStaff(cycleId).done(function(users) {
            cycle.empty()
            loadStaff(users, cycleId, cycle)
          }).fail(function(xhr) {
            btn.prop('disabled', false).text('👥 Load All Staff — failed' + (xhr && xhr.status ? ' (HTTP ' + xhr.status + ')' : '') + ', click to retry')
          })
        }).appendTo(cycle)
      }
    }
  }

  function renderStaffBlock(container, userId, name, cycleId) {
    var block = $('<div>').addClass('rc-staff-block open').appendTo(container)
    var hdr = asButton($('<div>').addClass('rc-staff-header')).appendTo(block)
    $('<span>').addClass('rc-chevron').text('▶').appendTo(hdr)
    $('<div>').addClass('rc-staff-name').text(name).appendTo(hdr)
    var pill = $('<div>').addClass('rc-staff-pill loading').text('Loading…').appendTo(hdr)
    if (Compass.organisationUserRoles.ReportsAdmin) {
      asButton($('<div>').addClass('rc-email-btn').text('✉ Email')).click(function(e) {
        e.stopPropagation()
        getUser(userId).done((u) => emailUser(u, cycleId)).fail(function() {
          alert('Could not look up this staff member in Compass. Please try again.')
        })
      }).appendTo(hdr)
    }
    hdr.click(function() { block.toggleClass('open') })
    var pb = $('<div>').addClass('rc-progress-bar').appendTo(block)
    var pf = $('<div>').addClass('rc-progress-fill').appendTo(pb)
    var staffBody = $('<div>').addClass('rc-staff-body').appendTo(block)
    function staffFailure(what) {
      pill.removeClass('loading warning complete').addClass('error').text('Failed')
      pf.css('width', '100%')
      var box = $('<div>').addClass('rc-class-error').appendTo(staffBody)
      $('<span>').text('Failed to load: ' + what + '. Press Retry; if it keeps failing, tell your data leader. ').appendTo(box)
      $('<button>').addClass('rc-retry-btn').text('Retry').click(function() {
        block.remove()
        renderStaffBlock(container, userId, name, cycleId)
      }).appendTo(box)
    }
    getActivities(cycleId, userId).done(function(data) {
      try {
        loadActivities(data, userId, cycleId, staffBody, pill, pf)
      } catch (e) {
        if (window.console) console.error('[Reports Check]', e)
        staffFailure('could not read the class list (' + (e && e.message ? e.message : e) + ')')
      }
    }).fail(function(xhr) {
      staffFailure('class list' + (xhr && xhr.status ? ' (HTTP ' + xhr.status + ')' : ''))
    })
  }

  // ── Staff ─────────────────────────────────────────────────────────────────
  function getStaff(cycleId) {
    return $.ajax("/Services/Reports.svc/GetReportsStaff", {
      data: JSON.stringify({ cycleId: cycleId }),
      contentType: 'application/json', type: 'POST'
    })
  }
  function loadStaff(users, cycleId, container) {
    users.d.sort(function(a, b) { return a.ln.localeCompare(b.ln) || a.fn.localeCompare(b.fn) })
    $.each(users.d, function() { renderStaffBlock(container, this.id, this.n, cycleId) })
  }
  function getUser(userId) {
    return $.ajax("/Services/User.svc/GetUserDetailsBlobByUserId", {
      data: JSON.stringify({ targetUserId: userId, targetSchoolId: Compass.schoolId, page: 1, start: 0, limit: 25 }),
      contentType: 'application/json', type: 'POST'
    })
  }
  function emailUser(user, cycleId) {
    var subject = 'Reports Check — please action the following issues'
    var lines = []
    // FIX: .rc-issue-item no longer exists — the issue list was rebuilt
    // into the grouped Option C summary cards (.rc-summary-row +
    // .rc-summary-detail) but this function was never updated to match,
    // so Email always reported "no outstanding issues" regardless of the
    // real state. Read from the current structure instead.
    $(`#rc-cycle-${cycleId} .rc-summary-row`).not('.checked').each(function() {
      var label  = $(this).find('.rc-summary-row-label').text().trim()
      var detail = $(this).next('.rc-summary-detail').text().trim()
      lines.push(label + (detail ? ' — ' + detail : ''))
    })
    var addr = user && user.d && user.d.userEmail
    if (lines.length && !addr) {
      alert('Compass has no email address for ' + ((user && user.d && user.d.userDisplayName) || 'this staff member') + '.')
    } else if (lines.length) {
      // Very long mailto: links are cut off by mail programs; keep the body short.
      var bodyText = lines.join('\n')
      if (bodyText.length > 1500) bodyText = bodyText.slice(0, 1500) + '\n… (more issues in Reports Check)'
      window.location.href = `mailto:${addr}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyText)}`
    } else {
      alert((user.d.userDisplayName || 'This staff member') + ' has no outstanding issues.')
    }
  }

  // ── Activities ────────────────────────────────────────────────────────────
  function getActivities(cycleId, userId) {
    return $.ajax("/Services/Reports.svc/GetOpenCycleActivitiesByUserId", {
      data: JSON.stringify({ cycleId: cycleId, userId: userId }),
      contentType: 'application/json', type: 'POST'
    })
  }

  function loadActivities(data, userId, cycleId, staffBody, pill, pf) {
    var filtered = data.d.filter(function(a) {
      return !(a.subjectName === "Advisory" || a.subjectName === "YDuties" || a.subjectName === "YDBUS")
    })
    var total = filtered.length, count = 0

    if (total === 0) {
      // Compass returned an empty activity list for this cycle. This is not a
      // script fault — it means no activities are attached to this report
      // cycle for this teacher yet (typical for a future semester whose
      // reports haven't been set up in Compass Reports admin).
      $('<div>').css({ padding: '12px 14px', fontSize: '12px', color: '#9ca3af' })
        .text('No classes attached to this report cycle in Compass yet — nothing to check.')
        .appendTo(staffBody)
      pill.removeClass('loading').addClass('complete').text('No classes')
      return
    }

    $.each(filtered, function() {
      var entityId    = this.id
      var activityId  = this.activityId
      var subjectName = this.subjectName
      var actName     = this.activityName

      stats.total++
      updateStats()

      var actDiv = $('<div>').addClass('rc-activity').appendTo(staffBody)
      var actHdr = asButton($('<div>').addClass('rc-activity-header')).click(function() {
        actDiv.toggleClass('open')
      }).appendTo(actDiv)

      var dot = $('<div>').addClass('rc-act-status-dot dot-blue').appendTo(actHdr)
      var actNameEl = $('<div>').addClass('rc-act-name').appendTo(actHdr)
      $('<a>').attr({ href: '/Organise/Activities/Activity.aspx#activity/' + encodeURIComponent(activityId), target: '_blank', rel: 'noopener' })
        .text(actName).click(function(e) { e.stopPropagation() }).appendTo(actNameEl)
      $('<span>').addClass('rc-act-subject').text(' — ' + subjectName).appendTo(actNameEl)
      var katsDiv  = $('<div>').addClass('rc-kats').appendTo(actHdr)
      var elemDiv  = $('<div>').css('display', 'flex').appendTo(actHdr)

      var actBody  = $('<div>').addClass('rc-activity-body').appendTo(actDiv)
      var summaryCols = $('<div>').addClass('rc-summary-cols').appendTo(actBody)

      // ── Summary group factory (Option C) ──
      // Groups issues by FIELD/ISSUE TYPE rather than listing every student.
      // Each row shows a count badge; click to expand and see affected names.
      function makeSummaryGroup(colClass, label) {
        var grp = $('<div>').addClass(`rc-summary-group ${colClass}`).appendTo(summaryCols)
        $('<div>').addClass('rc-summary-group-hdr').text(label).appendTo(grp)
        var body = $('<div>').appendTo(grp)
        var rows = {} // key -> { row, detail, names: [], sev }
        return {
          grp: grp, body: body, rows: rows,
          // Empty the group for a re-render. Must clear the SAME rows object
          // that add() writes to: assigning a new {} to group.rows (as
          // renderIssues used to) left add() and group.rows pointing at
          // different objects, so any task-level issue threw a TypeError.
          reset: function() {
            body.empty()
            Object.keys(rows).forEach(function(k) { delete rows[k] })
          },
          totalCount: function() {
            return Object.keys(rows).reduce((sum, k) => sum + rows[k].names.length, 0)
          },
          add: function(key, name, sev) {
            if (!rows[key]) {
              var row = asButton($('<div>').addClass('rc-summary-row')).appendTo(body)
              $('<span>').addClass('rc-summary-chevron').text('▶').appendTo(row)
              $('<span>').addClass('rc-summary-row-label').text(key).appendTo(row)
              var count = $('<span>').addClass(`rc-summary-count ${sev}`).appendTo(row)
              var detail = $('<div>').addClass('rc-summary-detail').appendTo(body)
              row.click(function() { row.toggleClass('open') })
              rows[key] = { row: row, count: count, detail: detail, names: [], sev: sev }
            }
            var r = rows[key]
            if (name && !r.names.includes(name)) r.names.push(name)
            r.count.text(r.names.length + (r.names.length === 1 ? ' student' : ' students'))
            r.detail.text(r.names.join(', '))
          },
          // Add a tick box to each warning row. onChange runs after any tick change.
          addTicks: function(scope, onChange) {
            var saved = readChecked()
            Object.keys(rows).forEach(function(k) {
              var r = rows[k]
              if (r.sev !== 'warning' || r.tick) return
              var id = checkHash(scope + '|' + k + '|' + r.names.slice().sort().join(','))
              var tick = $('<input type="checkbox">').addClass('rc-summary-tick')
                .attr('aria-label', 'I have checked: ' + k).prependTo(r.row)
              r.tick = tick
              function setChecked(on) {
                r.row.toggleClass('checked', on); tick.prop('checked', on)
                writeChecked(id, on)
                onChange()
              }
              tick.click(function(e) { e.stopPropagation() }) // don't open/close the row
              tick.on('change', function() {
                if (!tick.prop('checked')) { setChecked(false); return }
                tick.prop('checked', false) // only ticked once confirmed
                if (r.confirm) return
                r.confirm = $('<div>').addClass('rc-summary-confirm').attr('role', 'alert').insertAfter(r.detail)
                $('<span>').text('Have you checked this in Compass? Only confirm if you are sure.').appendTo(r.confirm)
                $('<button type="button">').text('I am sure I have checked').appendTo(r.confirm).click(function() {
                  r.confirm.remove(); r.confirm = null; setChecked(true)
                })
                $('<button type="button">').addClass('rc-confirm-no').text('Not yet').appendTo(r.confirm).click(function() {
                  r.confirm.remove(); r.confirm = null
                })
              })
              if (saved[id]) { r.row.addClass('checked'); tick.prop('checked', true) }
            })
          },
          // true if any warning row has not been ticked
          hasUncheckedWarning: function() {
            return Object.keys(rows).some(function(k) { return rows[k].sev === 'warning' && !rows[k].row.hasClass('checked') })
          },
          renderEmptyIfNone: function() {
            if (Object.keys(rows).length === 0) {
              $('<div>').addClass('rc-summary-empty').text('No issues').appendTo(body)
            }
          }
        }
      }

      var ltGroup  = makeSummaryGroup('lt',  'Compass Learning Task issues')
      var semGroup = makeSummaryGroup('sem', 'Semester Reporting issues')

      // ── Excellence & Endeavour panel ──
      // Sits below the two issue groups since it's a recommendation list,
      // not an issue list. GPA is the overall GPA (same as the Advisory Rubric
      // Calculator); the exam must be finished — see the rules below.
      var excendPanel = $('<div>').addClass('rc-excend-panel').appendTo(actBody)
      var excendHdr   = asButton($('<div>').addClass('rc-excend-hdr')).appendTo(excendPanel)
      $('<span>').text('🏆 Excellence & Endeavour').appendTo(excendHdr)
      var excendCounts = $('<span>').addClass('rc-excend-counts').appendTo(excendHdr)
      var excendBody   = $('<div>').addClass('rc-excend-body').hide().appendTo(excendPanel)
      excendHdr.click(function() { excendBody.toggle() })

      function markSeverity(sev) {
        if (sev === 'error') {
          dot.removeClass('dot-blue dot-amber').addClass('dot-red')
        } else if (sev === 'warning' && !dot.hasClass('dot-red')) {
          dot.removeClass('dot-blue').addClass('dot-amber')
        }
      }

      var storedTaskData, storedReportData, storedEnrolments
      var awardSummary = null // outcome counts from the last awards check (for Diagnostics)
      var awardGpaSource = ''  // which Progress Report the GPA came from (for Diagnostics)

      function renderIssues() {
        ltGroup.reset()
        semGroup.reset()
        excendBody.empty()
        awardSummary = null
        awardGpaSource = ''
        dot.removeClass('dot-red dot-amber').addClass('dot-blue')
        katsDiv.empty(); elemDiv.empty()

        if (storedTaskData)   processTaskIssues(storedTaskData, storedEnrolments)
        if (storedReportData) processReportIssues(storedReportData, storedTaskData)
        if (storedReportData) processExcellenceEndeavour(storedReportData, storedTaskData, cycleId)

        if (!dot.hasClass('dot-red') && !dot.hasClass('dot-amber')) {
          dot.removeClass('dot-blue').addClass('dot-green')
        }
        ltGroup.renderEmptyIfNone()
        semGroup.renderEmptyIfNone()
        var scope = cycleId + '|' + entityId
        ltGroup.addTicks(scope + '|lt', refreshTickDot)
        semGroup.addTicks(scope + '|sem', refreshTickDot)
        refreshTickDot()
      }

      // Warnings the teacher has ticked no longer count: the class goes green
      // when nothing but ticked warnings is left (errors always stay red).
      function refreshTickDot() {
        if (dot.hasClass('dot-red') || dot.hasClass('dot-blue')) return
        var open = ltGroup.hasUncheckedWarning() || semGroup.hasUncheckedWarning()
        dot.removeClass('dot-amber dot-green').addClass(open ? 'dot-amber' : 'dot-green')
        dot.attr('title', open ? 'Has warnings' : 'No issues found (warnings checked)')
        recomputeStats()
        updatePill()
      }

      // ── Excellence & Endeavour (semester awards) ──
      //
      // ENDEAVOUR: every task in this cycle submitted (on time or late); the
      //   exam finished (a result entered: exams usually have no online
      //   submission; not Absent / Not Assessed / Not Submitted); no Not
      //   Assessed / Not Submitted anywhere on the report; at least one grade
      //   on the report; and GPA 3.75 or higher. The GPA is the student's average
      //   in this class on the latest Progress Report of the semester (the "Avg."
      //   in Compass's Progress Reports grid; see getClassGPAs).
      // EXCELLENCE: Endeavour plus every KAT grade Working Above or Working
      //   Well Above. The exam's grade and the Overall Assessment line are not
      //   judged (Overall Assessment only if the report has no per-task grades).
      // One award per student: Excellence if eligible for both.
      //
      // The rules live in assessAwardStudents (top of file). This function adds
      // the GPA, then shows the awards AND, for everyone else, why not.
      //
      // Limitation: Reports Check works one class at a time, so this checks
      // the tasks of THIS class only. Check a student in each of their classes.

      function processExcellenceEndeavour(results, taskData, cycleId) {
        var assessed = assessAwardStudents(results, taskData, cycleId)
        var candidates = assessed.students.filter(function(s) { return !s.code })
        var tok = loadToken
        // One request for the whole class; only students who pass everything else use it.
        getClassGPAs(activityId, cycleId).done(function(g) {
          if (tok !== loadToken) return // a newer load has replaced this one
          var excellenceNames = []
          var endeavourNames  = []

          candidates.forEach(function(c) {
            var gpa = g.avg ? g.avg[c.id] : undefined
            if (typeof gpa !== 'number') { c.code = c.final = 'no-gpa'; c.why = g.problem || ('not on "' + g.cycleName + '"'); return }
            if (gpa < AWARD_GPA_MIN) { c.code = c.final = 'gpa-low'; c.why = 'GPA ' + gpa.toFixed(2); return }
            var rec = { name: c.name, gpa: gpa, grades: c.grades, note: c.excellence ? '' : c.weak }
            c.final = c.excellence ? 'excellence' : 'endeavour'
            if (c.excellence) excellenceNames.push(rec)
            else endeavourNames.push(rec)
          })
          awardSummary = awardCounts(assessed.students)
          awardGpaSource = g.cycleName ? 'class average from "' + g.cycleName + '"' : g.problem

          excendCounts.text(`${excellenceNames.length} Excellence, ${endeavourNames.length} Endeavour`)

          // Abbreviate grade text, e.g. "Working Well Above Expected Level" -> "WWAEL"
          // "Working At" must not collapse to the same letters as "Working Above".
          var GRADE_ABBR = { 'Working Well Above Expected Level': 'WWAEL', 'Working Above Expected Level': 'WAEL', 'Working At Expected Level': 'WATEL', 'Working Towards Expected Level': 'WTEL' }
          function abbreviate(text) {
            if (GRADE_ABBR[text]) return GRADE_ABBR[text]
            var matches = text.match(/\b([A-Z])/g)
            return matches ? matches.join('') : text
          }

          function renderAwardRow(label, sevClass, students) {
            var row  = $('<div>').addClass('rc-excend-row').appendTo(excendBody)
            $('<span>').addClass(`rc-excend-tag ${sevClass}`).text(label).appendTo(row)
            var grid = $('<div>').addClass('rc-excend-names').appendTo(row)
            students.forEach(function(s) {
              var gradesAbbr = s.grades.map(abbreviate).join('/')
              var fullText = `${s.name} (GPA ${s.gpa.toFixed(2)}, ${s.grades.join(', ')})` + (s.note ? ` — not Excellence because ${s.note}` : '')
              $('<span>').attr('title', fullText).text(`${s.name} — GPA ${s.gpa.toFixed(2)} — ${gradesAbbr}`).appendTo(grid)
            })
          }

          if (excellenceNames.length) renderAwardRow('Excellence', 'excellence', excellenceNames)
          if (endeavourNames.length)  renderAwardRow('Endeavour',  'endeavour',  endeavourNames)
          if (!excellenceNames.length && !endeavourNames.length) {
            $('<div>').addClass('rc-summary-empty').text('No students currently qualify').appendTo(excendBody)
          }
          $('<div>').addClass('rc-excend-source').text(g.cycleName ? `GPA = this class's average on "${g.cycleName}"` : `GPA unavailable: ${g.problem}`).appendTo(excendBody)
          if (!assessed.hasTasks) {
            $('<div>').addClass('rc-summary-empty').text('No tasks in this class are linked to this semester, so nobody can be checked').appendTo(excendBody)
          } else if (!assessed.hasExam) {
            $('<div>').addClass('rc-summary-empty').text('No exam task found in this class: the exam could not be checked').appendTo(excendBody)
          }

          // Why everyone else misses out, so "No students currently qualify" is never a mystery.
          var others = assessed.students.filter(function(s) { return s.code }).sort(function(x, y) { return String(x.name).localeCompare(String(y.name)) })
          if (others.length) {
            var tally = {}
            others.forEach(function(s) { tally[s.code] = (tally[s.code] || 0) + 1 })
            var summary = Object.keys(tally).map(function(k) { return `${tally[k]} × ${AWARD_REASON_TEXT[k] || k}` }).join('; ')
            var why = $('<details>').addClass('rc-excend-why').appendTo(excendBody)
            $('<summary>').text(`Why ${others.length} student${others.length !== 1 ? 's' : ''} did not qualify`).appendTo(why)
            $('<div>').addClass('rc-excend-why-sum').text(summary).appendTo(why)
            others.forEach(function(s) { $('<div>').addClass('rc-excend-why-row').text(`${s.name} — ${awardWhy(s)}`).appendTo(why) })
          }
        })
      }

      function processTaskIssues(tasks, classlist) {
        var katCount = 0
        // Same cycle filter as the other two consumers — see tasksForCycle.
        $.each(tasksForCycle(tasks, cycleId), function() {
          var t = this

          katCount++
          var taskName = t.name || ''
          // Real task name on the pill, truncated so it doesn't blow out the row
          var shortName = taskName.length > 28 ? taskName.slice(0, 26) + '…' : (taskName || '(unnamed task)')
          var kat = $('<div>').addClass('rc-kat').text(shortName).attr('title', taskName).appendTo(katsDiv)

          function ltErr(key)  { ltGroup.add(key, null, 'error');   ltGroup.rows[key].names = ['—']; ltGroup.rows[key].count.text('error'); ltGroup.rows[key].detail.text(key); if (!kat.hasClass('error')) kat.addClass('error'); markSeverity('error') }
          function ltWarn(key) { ltGroup.add(key, null, 'warning'); ltGroup.rows[key].names = ['—']; ltGroup.rows[key].count.text('warning'); ltGroup.rows[key].detail.text(key); if (!kat.hasClass('error') && !kat.hasClass('warning')) kat.addClass('warning'); markSeverity('warning') }

          if (t.activityType && t.activityType !== 1) {
            ltErr(`${shortName}: assigned to a Class not a Subject — reassign to the Subject`)
          }
          if (!t.semesterReportCycles || !t.semesterReportCycles.length) {
            ltErr(`${shortName}: not linked to a reporting cycle — add Semester Report Cycle`)
          }
          if (!t.taskReportDescription) {
            ltErr(`${shortName}: no description — add Task Summary Description`)
          }
          if (t.gradingItems && t.gradingItems.filter(function(g) { return g.includeInSemesterReport === true }).length < 1) {
            ltErr(`${shortName}: grading components disabled — tick Components`)
          }
          if (t.securityOptions && t.securityOptions.filter(function(g) { return g.gradingVisible === false }).length) {
            ltWarn(`${shortName}: grading not visible — tick Grading Visible`)
          }
          if (t.taskReportDescription && t.taskReportDescription.includes("\n\n")) {
            ltWarn(`${shortName}: extra blank line in description`)
          }
          if (!(taskName.startsWith("Key Assessment Task") || taskName.startsWith("Unit") || taskName.startsWith("Exam") || taskName.startsWith("SAC") || taskName.startsWith("Semester") || taskName.startsWith("Structured"))) {
            ltWarn(`${shortName}: does not follow naming format`)
          }
          // "Title on Report" is genuinely optional in Compass — a task that
          // has never had it set returns undefined, and calling .startsWith()
          // on undefined throws. Because that throw happens mid-loop inside
          // processTaskIssues, it aborted the whole function: the class lost
          // every remaining check AND its Excellence & Endeavour panel, with
          // nothing on screen to indicate anything had gone wrong.
          //
          // Defaulting to '' keeps the check working and still correctly
          // flags a blank title as a naming-format warning, rather than
          // skipping it or taking the class down.
          var titleOnReport = t.taskTitleOnReport || ''
          if (!(titleOnReport.startsWith("Key Assessment Task") || titleOnReport.startsWith("Unit") || titleOnReport.startsWith("Exam") || titleOnReport.startsWith("SAC") || titleOnReport.startsWith("Semester") || titleOnReport.startsWith("Structured"))) {
            ltWarn(`${shortName}: title on report '${titleOnReport || '(blank)'}' does not follow naming format`)
          }
          if (t.includeInOverall) {
            ltWarn(`${shortName}: is emphasised — untick Emphasise in Task Summary`)
          }
          if (t.showTaskDueDates) {
            ltWarn(`${shortName}: shows due date on report — untick Display Task Due Dates`)
          }
          if (taskName.includes(" : ") || titleOnReport.includes(" : ")) {
            ltWarn(`${shortName}: space before colon in name`)
          }
          if (!t.dueDateTimestamp) {
            ltWarn(`${shortName}: no due date`)
          }

          $.each(t.students, function() {
            var student = this
            if (!student.results.length && classlist && classlist.includes(student.userId)) {
              ltGroup.add(`${shortName}: results missing`, student.userName, 'error')
              if (!kat.hasClass('error')) kat.addClass('error')
              markSeverity('error')
            }
          })
        })

        var minTasks = getMinTasks(subjectName, actName)
        var yr       = detectYearLevel(subjectName, actName)
        if (katCount < minTasks) {
          var isHighTask = HIGH_TASK_SUBJECTS.some(function(s) {
            return subjectName.toLowerCase().includes(s.toLowerCase())
          })
          var ctx
          if (isHighTask && (yr === 7 || yr === 8)) {
            ctx = `Year ${yr} English/Mathematics — minimum is ${minTasks} tasks`
          } else if (yr === 7 || yr === 8) {
            ctx = `Year ${yr} non-core subject — minimum is ${minTasks} tasks`
          } else {
            ctx = `minimum is ${minTasks} tasks`
          }
          var key = `Only ${katCount} task${katCount !== 1 ? 's' : ''} found (${ctx})`
          ltGroup.add(key, null, 'warning')
          ltGroup.rows[key].names = ['—']
          ltGroup.rows[key].count.text('warning')
          ltGroup.rows[key].detail.text('Check Semester Report Cycles are added to existing tasks.')
          markSeverity('warning')
        }
      }

      function processReportIssues(results, taskData) {
        var NEXT_STEP = 'fix the task in Compass, then press Refresh. If it still shows, the report may need regenerating in Compass'
        var elemPill = elemDiv.find('.rc-elem-pill')
        if (!elemPill.length) {
          elemPill = $('<div>').addClass('rc-elem-pill complete').text('Complete').appendTo(elemDiv)
        }

        // Submission data kept PER TASK so a 'Not Submitted' report line is
        // only compared with the task it is for (see matchReportLine).
        var taskIndex = buildTaskIndex(taskData, cycleId)

        // Excellence / Endeavour award lines: red if any student's value is
        // blank or the word "None", green otherwise (grey if no such line).
        var awardState = { Excellence: { seen: 0, bad: 0, none: 0 }, Endeavour: { seen: 0, bad: 0, none: 0 } }

        $.each(results.d.entities, function() {
          var studentName = this.name
          var studentId   = this.id // numeric id — same space as Learning Task userId (per Andrew's loadGPA)
          var open = unsubmittedFor(taskIndex, studentId) // real unsubmitted tasks
          var unmatched = [] // 'Not Submitted' lines we couldn't tie to one task
          var explained = 0  // unsubmitted tasks already accounted for by an exact line

          $.each(this.results, function() {
            var fieldName    = this.name || ''
            var itemName     = this.itemName || ''
            var displayValue = this.displayValue || ''

            if (fieldName === 'Classes Attended' || fieldName === 'Classes Not Present') return

            // ── Missing field check (existing) ──
            var awardText = fieldName + ' ' + itemName
            var awardKind = /award/i.test(awardText) ? (/excellence/i.test(awardText) ? 'Excellence' : /endeavour/i.test(awardText) ? 'Endeavour' : null) : null
            var isNone = /^\s*none\s*$/i.test(String(this.value || '')) || /^\s*none\s*$/i.test(displayValue)
            if (awardKind) {
              awardState[awardKind].seen++
              if (!this.value || isNone) awardState[awardKind].bad++
              if (isNone) awardState[awardKind].none++
            }
            if (!this.value || (itemName == "Award" && isNone) || (awardKind && isNone)) {
              var key = isNone ? `${fieldName}: 'None' used — choose Yes or No` : `${fieldName} missing`
              semGroup.add(key, studentName, 'error')
              elemPill.removeClass('complete').addClass('error').text('Incomplete')
              markSeverity('error')
              return // skip the warning checks below if it's already missing
            }

            // ── "Absent" exam result — Learning Task issues, not Semester Reporting ──
            // (this reflects a task-grading outcome on a Semester Exam, same family as
            // Not Assessed and the submitted/Not Submitted mismatch below)
            if (displayValue === 'Absent' && (itemName.toLowerCase().includes('semester exam') || /exam/.test(matchReportLine(taskIndex, itemName, fieldName).how))) {
              var k2 = `${fieldName}: 'Absent' exam result — confirm this is correct`
              ltGroup.add(k2, studentName, 'warning')
              markSeverity('warning')
            }

            // ── "Not Assessed" — Compass Learning Task issues ──
            // (this reflects a task-grading outcome, not a report-field issue)
            if (displayValue === 'Not Assessed') {
              var k1 = `${fieldName}: 'Not Assessed' — check Exemption list or change to Not Submitted`
              ltGroup.add(k1, studentName, 'warning')
              markSeverity('warning')
            }

            // ── Marked submitted on a task but report shows Not Submitted ──
            // (Compass Learning Task issues — this is a task/report mismatch)
            if (displayValue === 'Not Submitted') {
              var match = matchReportLine(taskIndex, itemName, fieldName)
              var cands = match.cands
              if (cands.length === 1) {
                // Exact: this task is submitted but this report line says Not Submitted.
                if (cands[0].submitted[studentId]) {
                  var shortTask = cands[0].label.length > 40 ? cands[0].label.slice(0, 38) + '…' : cands[0].label
                  ltGroup.add(`${shortTask} — ${fieldName}: marked submitted but report shows 'Not Submitted' — ${NEXT_STEP}`, studentName, 'warning')
                  markSeverity('warning')
                } else if (!cands[0].exam) {
                  explained++ // a real unsubmitted task accounts for this line
                }
              } else {
                // Can't tell which task: settled by counting after this student's lines.
                unmatched.push({ fieldName: fieldName, examLike: match.how === 'several exams' })
              }
            }
          })

          // Lines we couldn't match to one task. A 'Not Submitted' line is only
          // suspicious if the report has MORE of them than the student has
          // unsubmitted tasks: each real unsubmitted task can explain one line.
          // (A student who simply missed one task and handed in others is fine.)
          if (unmatched.length && open.listed > 0) {
            var examLines = unmatched.filter(function(u) { return u.examLike })
            var otherLines = unmatched.filter(function(u) { return !u.examLike })
            var over = []
            if (otherLines.length > Math.max(0, open.tasks - explained)) over = over.concat(otherLines)
            if (examLines.length > open.exams) over = over.concat(examLines)
            var seen = {}
            $.each(over, function() {
              if (seen[this.fieldName]) return
              seen[this.fieldName] = true
              ltGroup.add(`${this.fieldName}: the report shows more 'Not Submitted' lines than this student has unsubmitted tasks, so a task may be marked submitted by mistake. Check the Grid View for which task, ${NEXT_STEP}`, studentName, 'warning')
              markSeverity('warning')
            })
          }
        })

        // Red: 'None' used. Yellow: left blank. Green: every student filled.
        $.each(awardState, function(kind, st) {
          if (!st.seen) return
          var cls = st.none > 0 ? 'error' : st.bad > 0 ? 'warning' : 'complete'
          var tip = st.none > 0 ? st.none + ' student' + (st.none !== 1 ? 's' : '') + ' with "None" for ' + kind
            : st.bad > 0 ? st.bad + ' student' + (st.bad !== 1 ? 's' : '') + ' with ' + kind + ' not filled in'
            : 'All ' + kind + ' values entered'
          $('<div>').addClass('rc-elem-pill ' + cls).text(kind + ' Award').attr('title', tip).appendTo(elemDiv)
        })
      }

      // ── Loading, failing and refreshing this class ──
      var loadedLabel = $('<span>').addClass('rc-loaded-at').appendTo(actHdr)
      var errBox      = $('<div>').addClass('rc-class-error').hide().prependTo(actBody)
      var counted = false // the progress bar counts a class once, even if refreshed
      var loadToken = 0   // a newer load makes any older, slower one ignore its result

      function reload() {
        classGpaCache = {}
        progressCyclesPromise = null
        queueTask(loadClass)
      }
      asButton($('<span>').addClass('rc-refresh-btn').text('↻').attr('title', 'Refresh this class'), 'Refresh this class').click(function(e) {
        e.stopPropagation()
        reload()
      }).appendTo(actHdr)

      // Diagnostics: shows how report lines were matched to tasks, with no
      // student names, ids or grades, so it is safe to send to the data leader.
      var diagBox = $('<div>').addClass('rc-diag').hide().prependTo(actBody)
      asButton($('<span>').addClass('rc-diag-btn').text('Diagnostics').attr('title', 'Show details you can send to the data leader (no student names)'), 'Show diagnostics for this class').click(function(e) {
        e.stopPropagation()
        if (diagBox.css('display') !== 'none') { diagBox.hide(); return }
        var text
        try { text = diagnosticsText(storedReportData, storedTaskData, cycleId, awardSummary, awardGpaSource) } catch (err) { text = 'Could not build diagnostics: ' + (err && err.message ? err.message : err) }
        diagBox.empty()
        $('<div>').addClass('rc-diag-note').text('No student names, ids or grades are included. Copy this and send it to your data leader.').appendTo(diagBox)
        var ta = $('<textarea>').attr({ readonly: 'readonly', rows: 12, 'aria-label': 'Diagnostics text' }).val(text).appendTo(diagBox)
        $('<button>').addClass('rc-retry-btn').text('Copy').click(function(ev) {
          ev.stopPropagation()
          ta[0].select()
          try { if (navigator.clipboard) navigator.clipboard.writeText(text) } catch (x) { /* select() is enough to Ctrl+C */ }
        }).appendTo(diagBox)
        diagBox.show()
        actDiv.addClass('open')
      }).appendTo(actHdr)

      function showFailure(what, status) {
        dot.removeClass('dot-blue dot-green dot-amber').addClass('dot-red')
        dot.attr('title', 'Could not load')
        errBox.empty().append($('<span>').text('Failed to load: ' + what + (status ? ' (HTTP ' + status + ')' : '') + '. Press Retry; if it keeps failing, tell your data leader. '))
        $('<button>').addClass('rc-retry-btn').text('Retry').click(function(e) {
          e.stopPropagation()
          reload()
        }).appendTo(errBox)
        errBox.show()
        actDiv.addClass('open') // make the failure visible
        loadedLabel.text('Failed ' + clockTime())
      }

      function classFinished() {
        if (!counted) {
          counted = true
          count++
          pf.css('width', (count / total * 100) + '%')
        }
        dot.attr('title', dot.hasClass('dot-red') ? 'Has errors' : dot.hasClass('dot-amber') ? 'Has warnings' : dot.hasClass('dot-green') ? 'No issues found' : 'Loading')
        recomputeStats()
        updatePill()
      }

      function updatePill() {
        var dots = staffBody.find('.rc-act-status-dot')
        if (dots.filter('.dot-blue').length) return // other classes still loading
        if (dots.filter('.dot-red').length) {
          pill.removeClass('loading warning complete').addClass('error').text('Errors')
        } else if (dots.filter('.dot-amber').length) {
          pill.removeClass('loading error complete').addClass('warning').text('Warnings')
        } else {
          pill.removeClass('loading error warning').addClass('complete').text('Complete ✓')
        }
      }

      // Names the request that failed, so the message can say which one.
      function tagFailure(name, req) {
        return req.then(null, function(xhr) {
          return $.Deferred().reject({ request: name, status: xhr && xhr.status }).promise()
        })
      }

      function loadClass(done) {
        var tok = ++loadToken
        errBox.hide().empty()
        loadedLabel.text('Loading…')
        excendCounts.text('')
        dot.removeClass('dot-red dot-amber dot-green').addClass('dot-blue')
        pill.removeClass('error warning complete').addClass('loading').text('Loading…')

        $.when(tagFailure('class report', getReports(entityId, cycleId)),
               tagFailure('learning tasks', getTasks(activityId)),
               tagFailure('enrolments', getEnrolments(activityId)))
          .done(function(results, tasks, enrolments) {
            if (tok !== loadToken) return
            // A thrown error here used to stop the queue slot being freed
            // and left every class on "Loading…". Catch it and report it.
            try {
              storedTaskData   = tasks[0]
              storedReportData = results[0]
              storedEnrolments = loadEnrolments(enrolments[0])

              $('<div>').addClass('rc-elem-pill complete').text('Complete').appendTo(elemDiv)
              renderIssues()
              loadedLabel.text('Loaded ' + clockTime())
            } catch (e) {
              if (window.console) console.error('[Reports Check]', e)
              showFailure('could not read the data (' + (e && e.message ? e.message : e) + ')')
            }
          })
          .fail(function(err) {
            if (tok !== loadToken) return
            showFailure((err && err.request) || 'request', err && err.status)
          })
          .always(function() {
            if (tok === loadToken) classFinished()
            done() // tell the queue this class is finished, free up a slot
          })
      }

      queueTask(loadClass)
    })
  }

  // ── Enrolments ────────────────────────────────────────────────────────────
  function getEnrolments(activityId) {
    return $.ajax("/Services/Activity.svc/GetEnrolmentsByActivityId", {
      data: JSON.stringify({ activityId: activityId, page: 1, start: 0, limit: 100 }),
      contentType: 'application/json', type: 'POST'
    })
  }
  function loadEnrolments(results) { return results.d.map(s => s.uid) }

  // ── Reports ───────────────────────────────────────────────────────────────
  function getReports(entityId, cycleId) {
    return $.ajax("/Services/Reports.svc/GetReportReviewerBlob", {
      data: JSON.stringify({ entityType: 1, entityId: entityId, cycleId: cycleId }),
      contentType: 'application/json', type: 'POST'
    })
  }

  // ── Tasks ─────────────────────────────────────────────────────────────────
  function getTasks(activityId) {
    return $.ajax("/Services/LearningTasks.svc/GetAllLearningTasksByActivityId", {
      data: JSON.stringify({ activityId: activityId, page: 1, start: 0, limit: 2000 }),
      contentType: 'application/json', type: 'POST'
    })
  }

})
