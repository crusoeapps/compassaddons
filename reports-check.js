// Current version at 3 December 2026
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

    #dash .rc-load-all {
      display: inline-flex; align-items: center; gap: 6px; margin: 10px 0;
      padding: 6px 14px; border-radius: 6px; font-size: 12px; font-weight: 500;
      cursor: pointer; background: #0057d9; color: white; border: none;
    }
    #dash .rc-load-all:hover { background: #004ab5; }

    @media print {
      body > *:not(#dash) { display: none !important; }
      #dash { position: static !important; overflow: visible !important; height: auto !important; }
      #dash .rc-topbar-btn { display: none !important; }
      #dash .rc-staff-body,
      #dash .rc-activity-body,
      #dash .rc-summary-detail { display: block !important; }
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

  // ── Overall GPA ───────────────────────────────────────────────────────────
  // Overall GPA, cached per student across ALL classes so a student in
  // several classes is only fetched once. Cleared on every refresh. Resolves to the latest cycle score, or null.
  var overallGpaCache = {}
  function getOverallGPA(userId) {
    if (!overallGpaCache[userId]) {
      var d = $.Deferred()
      $.ajax("/Services/Gpa.svc/GetOverallGraphData", {
        data: JSON.stringify({ userId: userId }),
        contentType: 'application/json', type: 'POST'
      }).done(function(r) {
        var list = r && r.d
        var last = list && list.length ? list[list.length - 1].score : null
        d.resolve(typeof last === 'number' ? last : null)
      }).fail(function() { d.resolve(null) })
      overallGpaCache[userId] = d.promise()
    }
    return overallGpaCache[userId]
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

  function clockTime() {
    var d = new Date()
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2)
  }

  // ── Top bar ───────────────────────────────────────────────────────────────
  var topbar = $('<div>').addClass('rc-topbar').appendTo('#dash')
  $('<h1>').text('Reports Check 2.0').appendTo(topbar)
  $('<div>').addClass('rc-divider').appendTo(topbar)
  var selectCycle = $('<select>').addClass('rc-cycle-select').change(loadCycle).appendTo(topbar)
  $('<div>').addClass('rc-divider').appendTo(topbar)

  $('<div>').addClass('rc-spacer').appendTo(topbar)

  // Refetch everything for the semester on screen: classes, tasks, reports, GPAs.
  function refreshAll() {
    overallGpaCache = {}
    queue.length = 0 // drop any classes still waiting from the previous load
    $('#rc-cycle-' + selectCycle.val()).remove()
    loadCycle()
  }
  window.rcRefreshAll = refreshAll
  $('<div>').addClass('rc-topbar-btn').text('↻ Refresh').attr('title', 'Fetch everything again from Compass').click(refreshAll).appendTo(topbar)

  if (Compass.organisationUserRoles.ReportsAdmin) {
    $('<div>').addClass('rc-topbar-btn').text('Expand all').click(function() {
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

  $('<div>').addClass('rc-topbar-btn primary').html('🖨 Print').click(function() {
    window.print()
  }).appendTo(topbar)

  $('<div>').addClass('rc-topbar-btn close-btn').text('✕ Close').click(function() {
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

  // The single Progress Report cycle ID used for Excellence & Endeavour GPA.
  //
  // Why this exists: GetResultsByCycleAndActivity (the subject-specific GPA
  // endpoint) requires a Progress Report cycle id. Progress Report cycles
  // run on their own schedule, separate from Semester Report cycles, so
  // there's no reliable way to match them by date. Instead we just take
  // whichever Progress Report cycle started most recently — the same
  // "use the current one" approach Class Dashboard already uses for
  // Learning Tasks via its isRelevant flag.
  //
  // IMPORTANT: this must be loaded BEFORE any class tries to use it.
  // Earlier versions fetched this in the background while classes were
  // already loading, which was a race condition — fast-loading classes
  // would ask for the GPA before this had arrived, and silently get
  // "No Progress Report cycle found". Fixing the order, not just the
  // lookup, is what actually fixes the bug.
  var currentProgressCycleId = null

  function pickMostRecentCycle(cycles) {
    if (!cycles.d || !cycles.d.length) return null
    return cycles.d.reduce(function(latest, c) {
      return (!latest || new Date(c.start) > new Date(latest.start)) ? c : latest
    }, null)
  }

  // Load everything Reports Check needs up front, in the correct order:
  // 1. Semester Report cycles (populates the dropdown)
  // 2. Progress Report cycles (published + open, merged, pick most recent)
  // Only once BOTH are ready do we let the dropdown trigger loading classes.
  $.when(getCycles(), getProgress(), getOpenProgress()).done(function(cycles, published, open) {
    loadCycles(cycles[0])

    var publishedCycle = pickMostRecentCycle(published[0])
    var openCycle       = pickMostRecentCycle(open[0])
    var best = [publishedCycle, openCycle].filter(Boolean).sort(function(a, b) {
      return new Date(b.start) - new Date(a.start)
    })[0]
    currentProgressCycleId = best ? best.id : null

    selectCycle.change() // now safe to start loading classes
  })

  // ── API: Cycles ───────────────────────────────────────────────────────────
  function getCycles() {
    return $.ajax("/Services/Reports.svc/GetCycles", {
      data: JSON.stringify({ page: 1, start: 0, limit: 25 }),
      contentType: 'application/json', type: 'POST'
    })
  }
  function loadCycles(cycles) {
    $.each(cycles.d, function(i, n) {
      var opt = $('<option>').val(n.id).attr('data-start', n.start).text(n.name + ' ' + n.year).appendTo(selectCycle)
      if (i === 0) opt.attr('selected', 'selected')
    })
    // selectCycle.change() is now called once, after Progress Report
    // cycles have also loaded — see the $.when() block above.
  }

  // Fetches both published and currently-open Progress Report cycles.
  // pickMostRecentCycle (above) decides which one to actually use.
  function getProgress() {
    return $.ajax("/Services/Gpa.svc/GetPublishedCycles", {
      data: JSON.stringify({ page: 1, start: 0, limit: 25 }),
      contentType: 'application/json', type: 'POST'
    })
  }
  function getOpenProgress() {
    return $.ajax("/Services/Gpa.svc/GetOpenCycles", {
      data: JSON.stringify({ page: 1, start: 0, limit: 25 }),
      contentType: 'application/json', type: 'POST'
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
        $('<button>').addClass('rc-load-all').html('👥 Load All Staff').click(function() {
          cycle.empty()
          getStaff(cycleId).done((users) => loadStaff(users, cycleId, cycle))
          $(this).remove()
        }).appendTo(cycle)
      }
    }
  }

  function renderStaffBlock(container, userId, name, cycleId) {
    var block = $('<div>').addClass('rc-staff-block open').appendTo(container)
    var hdr = $('<div>').addClass('rc-staff-header').appendTo(block)
    $('<span>').addClass('rc-chevron').text('▶').appendTo(hdr)
    $('<div>').addClass('rc-staff-name').text(name).appendTo(hdr)
    var pill = $('<div>').addClass('rc-staff-pill loading').text('Loading…').appendTo(hdr)
    if (Compass.organisationUserRoles.ReportsAdmin) {
      $('<div>').addClass('rc-email-btn').text('✉ Email').click(function(e) {
        e.stopPropagation()
        getUser(userId).done((u) => emailUser(u, cycleId))
      }).appendTo(hdr)
    }
    hdr.click(function() { block.toggleClass('open') })
    var pb = $('<div>').addClass('rc-progress-bar').appendTo(block)
    var pf = $('<div>').addClass('rc-progress-fill').appendTo(pb)
    var staffBody = $('<div>').addClass('rc-staff-body').appendTo(block)
    getActivities(cycleId, userId).done(function(data) {
      loadActivities(data, userId, cycleId, staffBody, pill, pf)
    }).fail(function(xhr) {
      pill.removeClass('loading warning complete').addClass('error').text('Failed')
      pf.css('width', '100%')
      var box = $('<div>').addClass('rc-class-error').appendTo(staffBody)
      $('<span>').text('Failed to load: class list' + (xhr && xhr.status ? ' (HTTP ' + xhr.status + ') ' : ' ')).appendTo(box)
      $('<button>').addClass('rc-retry-btn').text('Retry').click(function() {
        block.remove()
        renderStaffBlock(container, userId, name, cycleId)
      }).appendTo(box)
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
    $(`#rc-cycle-${cycleId} .rc-summary-row`).each(function() {
      var label  = $(this).find('.rc-summary-row-label').text().trim()
      var detail = $(this).next('.rc-summary-detail').text().trim()
      lines.push(label + (detail ? ' — ' + detail : ''))
    })
    if (lines.length) {
      window.location.href = `mailto:${user.d.userEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\n'))}`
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
      var actHdr = $('<div>').addClass('rc-activity-header').click(function() {
        actDiv.toggleClass('open')
      }).appendTo(actDiv)

      var dot = $('<div>').addClass('rc-act-status-dot dot-blue').appendTo(actHdr)
      $('<div>').addClass('rc-act-name').html(
        `<a href="/Organise/Activities/Activity.aspx#activity/${activityId}" target="_blank">${actName}</a>` +
        ` <span class="rc-act-subject">— ${subjectName}</span>`
      ).appendTo(actHdr)
      var katsDiv  = $('<div>').addClass('rc-kats').appendTo(actHdr)
      var elemDiv  = $('<div>').appendTo(actHdr)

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
          totalCount: function() {
            return Object.keys(rows).reduce((sum, k) => sum + rows[k].names.length, 0)
          },
          add: function(key, name, sev) {
            if (!rows[key]) {
              var row = $('<div>').addClass('rc-summary-row').appendTo(body)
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
      var excendHdr   = $('<div>').addClass('rc-excend-hdr').appendTo(excendPanel)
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

      function renderIssues() {
        ltGroup.body.empty();  ltGroup.rows  = {}
        semGroup.body.empty(); semGroup.rows = {}
        excendBody.empty()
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
      }

      // ── Excellence & Endeavour calculation ──
      //
      // Rules (Semester awards):
      //
      // ENDEAVOUR — ALL of:
      //   1. Overall GPA ≥ 3.75. This is the SAME GPA the Advisory Rubric
      //      Calculator shows: the latest cycle score from
      //      Gpa.svc/GetOverallGraphData (see getOverallGPA below).
      //   2. EVERY task in this cycle is submitted (status 3 on time or 4
      //      late). Exam tasks are the exception: Compass exams usually have
      //      no online submission, so an exam is "finished" when a result is
      //      entered and it isn't Absent / Not Assessed / Not Submitted.
      //   3. EVERY task has a grade actually entered (results.length > 0).
      //   4. No result anywhere on the report is "Not Assessed"/"Not
      //      Submitted" (Andrew's "en" flag), and no exam result is "Absent".
      //
      // EXCELLENCE — ALL of the Endeavour rules PLUS:
      //   5. EVERY collected grade value ("Overall Assessment",
      //      "Performance", "Grading: Achievement") is "Working Above
      //      Expected Level" or "Working Well Above Expected Level".
      //
      // A student can only receive one award: Excellence is checked first,
      // then Endeavour. Grades are kept per student so they can be printed
      // next to GPA (abbreviated, e.g. "WWAEL", full text on hover).
      //
      // Limitation: Reports Check works one class at a time, so this checks
      // the tasks of THIS class only. A student must also be checked in each
      // of their other classes before an award is confirmed.

      // Same exam test as the Advisory Rubric Calculator: "exam"/"examination"
      // as a whole word in the task name (so not "example").
      function isExamTask(t) {
        return /\bexam(s|ination|inations)?\b/i.test((t && t.name) || '')
      }

      function processExcellenceEndeavour(results, taskData, cycleId) {
        // userId -> { allSubmitted, allGradesEntered, examFinished }
        var submissionByStudent = {}
        // Cycle-scoped: without this, another semester's unsubmitted tasks
        // would disqualify everyone (see tasksForCycle).
        var cycleTasks = tasksForCycle(taskData, cycleId)
        var classHasExam = cycleTasks.some(isExamTask)
        $.each(cycleTasks, function() {
          var exam = isExamTask(this)
          $.each(this.students, function() {
            var uid = this.userId
            if (!submissionByStudent[uid]) {
              submissionByStudent[uid] = { allSubmitted: true, allGradesEntered: true, examFinished: true }
            }
            var rec = submissionByStudent[uid]
            var hasResult = !!(this.results && this.results.length)
            if (!hasResult) rec.allGradesEntered = false
            if (exam) {
              // Exams: finished = result entered. Submission status ignored.
              if (!hasResult) rec.examFinished = false
            } else if (this.submissionStatus !== 3 && this.submissionStatus !== 4) {
              rec.allSubmitted = false
            }
          })
        })

        var candidates = []
        $.each(results.d.entities, function() {
          var studentName = this.name
          var studentId   = this.id

          // Collect every grade line ("Overall Assessment", "Performance",
          // "Grading: Achievement"); a report can have several.
          var gradeValues = []
          var hasFailingGrade = false // any result Not Assessed/Not Submitted
          var examAbsent = false      // an exam result marked Absent

          $.each(this.results, function() {
            if (this.name == "Overall Assessment" || this.name == "Performance" || this.name == "Grading: Achievement") {
              gradeValues.push(this.displayValue)
            }
            if (this.displayValue == "Not Assessed" || this.displayValue == "Not Submitted") {
              hasFailingGrade = true
            }
            if (this.displayValue == "Absent" && /exam/i.test((this.itemName || '') + ' ' + (this.name || ''))) {
              examAbsent = true
            }
          })

          if (hasFailingGrade || examAbsent) return // disqualifies from any award

          var sub = submissionByStudent[studentId] || { allSubmitted: false, allGradesEntered: false, examFinished: false }
          if (!(sub.allSubmitted && sub.allGradesEntered && sub.examFinished && gradeValues.length > 0)) return

          // Excellence needs every grade to be Working Above / Well Above.
          var allExcellenceGrade = gradeValues.every(function(g) {
            return g === "Working Above Expected Level" || g === "Working Well Above Expected Level"
          })
          candidates.push({ id: studentId, name: studentName, grades: gradeValues, excellence: allExcellenceGrade })
        })

        // Only students who pass everything else need a GPA lookup.
        var tok = loadToken
        $.when.apply($, candidates.map(function(c) { return getOverallGPA(c.id) })).always(function() {
          if (tok !== loadToken) return // a newer load has replaced this one
          var gpas = candidates.length === 1 ? [arguments[0]] : Array.prototype.slice.call(arguments)
          var excellenceNames = []
          var endeavourNames  = []
          var noGpa = 0

          candidates.forEach(function(c, i) {
            var gpa = gpas[i]
            if (typeof gpa !== 'number') { noGpa++; return }
            if (gpa < 3.75) return
            var rec = { name: c.name, gpa: gpa, grades: c.grades }
            if (c.excellence) excellenceNames.push(rec)
            else endeavourNames.push(rec)
          })

          excendCounts.text(`${excellenceNames.length} Excellence, ${endeavourNames.length} Endeavour`)

          // Abbreviate grade text, e.g. "Working Well Above Expected Level" -> "WWAEL"
          function abbreviate(text) {
            var matches = text.match(/\b([A-Z])/g)
            return matches ? matches.join('') : text
          }

          function renderAwardRow(label, sevClass, students) {
            var row  = $('<div>').addClass('rc-excend-row').appendTo(excendBody)
            $('<span>').addClass(`rc-excend-tag ${sevClass}`).text(label).appendTo(row)
            var grid = $('<div>').addClass('rc-excend-names').appendTo(row)
            students.forEach(function(s) {
              var gradesAbbr = s.grades.map(abbreviate).join('/')
              var fullText = `${s.name} (GPA ${s.gpa.toFixed(2)}, ${s.grades.join(', ')})`
              $('<span>').attr('title', fullText).text(`${s.name} — GPA ${s.gpa.toFixed(2)} — ${gradesAbbr}`).appendTo(grid)
            })
          }

          if (excellenceNames.length) renderAwardRow('Excellence', 'excellence', excellenceNames)
          if (endeavourNames.length)  renderAwardRow('Endeavour',  'endeavour',  endeavourNames)
          if (!excellenceNames.length && !endeavourNames.length) {
            $('<div>').addClass('rc-summary-empty').text('No students currently qualify').appendTo(excendBody)
          }
          if (!classHasExam) {
            $('<div>').addClass('rc-summary-empty').text('No exam task found in this class: the exam could not be checked').appendTo(excendBody)
          }
          if (noGpa) {
            $('<div>').addClass('rc-summary-empty').text(`${noGpa} student${noGpa !== 1 ? 's' : ''} passed the task checks but have no GPA in Compass`).appendTo(excendBody)
          }
        })
      }

      function processTaskIssues(tasks, classlist) {
        var katCount = 0
        // Same cycle filter as the other two consumers — see tasksForCycle.
        $.each(tasksForCycle(tasks, cycleId), function() {
          var t = this

          katCount++
          // Real task name on the pill, truncated so it doesn't blow out the row
          var shortName = t.name.length > 28 ? t.name.slice(0, 26) + '…' : t.name
          var kat = $('<div>').addClass('rc-kat').text(shortName).attr('title', t.name).appendTo(katsDiv)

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
          if (!(t.name.startsWith("Key Assessment Task") || t.name.startsWith("Unit") || t.name.startsWith("Exam") || t.name.startsWith("SAC") || t.name.startsWith("Semester") || t.name.startsWith("Structured"))) {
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
          if (t.name.includes(" : ") || titleOnReport.includes(" : ")) {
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
        var elemPill = elemDiv.find('.rc-elem-pill')
        if (!elemPill.length) {
          elemPill = $('<div>').addClass('rc-elem-pill complete').text('Complete').appendTo(elemDiv)
        }

        // Submission data from the Learning Tasks (cross-referenced by numeric
        // student id, as in Andrew's loadGPA pattern), kept PER TASK so a
        // 'Not Submitted' report line is only compared with the task it is for.
        //
        // A report line is matched to its task by line.itemName against the
        // task's "Title on Report" (taskTitleOnReport, else name), ignoring
        // case and spacing. UNVERIFIED against live Compass data: if exactly
        // one task matches, the check is exact. If none or several match, we
        // fall back to "submitted on ANY of the candidate tasks" and say the
        // match is approximate in the message.
        function taskKey(x) { return String(x || '').replace(/\s+/g, ' ').trim().toLowerCase() }
        var submittedAny = {}  // userId -> true if submitted (status 3 or 4) on any task in THIS cycle
        var tasksByTitle = {}  // title key -> [ { label, submitted: { userId: true } } ]
        $.each(tasksForCycle(taskData, cycleId), function() {
          var label = this.taskTitleOnReport || this.name || ''
          var entry = { label: label, submitted: {} }
          $.each(this.students, function() {
            if (this.submissionStatus === 3 || this.submissionStatus === 4) {
              entry.submitted[this.userId] = true
              submittedAny[this.userId] = true
            }
          })
          var key = taskKey(label)
          if (!tasksByTitle[key]) tasksByTitle[key] = []
          tasksByTitle[key].push(entry)
        })

        $.each(results.d.entities, function() {
          var studentName = this.name
          var studentId   = this.id // numeric id — same space as Learning Task userId (per Andrew's loadGPA)

          $.each(this.results, function() {
            var fieldName    = this.name || ''
            var itemName     = this.itemName || ''
            var displayValue = this.displayValue || ''

            if (fieldName === 'Classes Attended' || fieldName === 'Classes Not Present') return

            // ── Missing field check (existing) ──
            if (!this.value || (itemName == "Award" && this.value == "None")) {
              var key = `${fieldName} missing`
              semGroup.add(key, studentName, 'error')
              elemPill.removeClass('complete').addClass('error').text('Incomplete')
              markSeverity('error')
              return // skip the warning checks below if it's already missing
            }

            // ── "Absent" exam result — Learning Task issues, not Semester Reporting ──
            // (this reflects a task-grading outcome on a Semester Exam, same family as
            // Not Assessed and the submitted/Not Submitted mismatch below)
            if (displayValue === 'Absent' && itemName.toLowerCase().includes('semester exam')) {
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
              var cands = itemName ? (tasksByTitle[taskKey(itemName)] || []) : []
              var next = 'fix the task in Compass, then press Refresh. If it still shows, the report may need regenerating in Compass'
              var k3 = null
              if (cands.length === 1) {
                // Exact: this task is submitted but this report line says Not Submitted.
                if (cands[0].submitted[studentId]) {
                  var shortTask = cands[0].label.length > 40 ? cands[0].label.slice(0, 38) + '…' : cands[0].label
                  k3 = `${shortTask} — ${fieldName}: marked submitted but report shows 'Not Submitted' — ${next}`
                }
              } else {
                // Approximate: no unique task match, so use the student's other tasks.
                var someSubmitted = cands.length ? cands.some(function(c) { return c.submitted[studentId] }) : submittedAny[studentId]
                if (someSubmitted) {
                  k3 = `${fieldName}: marked submitted on a task but report shows 'Not Submitted' (task match approximate) — ${next}`
                }
              }
              if (k3) {
                ltGroup.add(k3, studentName, 'warning')
                markSeverity('warning')
              }
            }
          })
        })
      }

      // ── Loading, failing and refreshing this class ──
      var loadedLabel = $('<span>').addClass('rc-loaded-at').appendTo(actHdr)
      var errBox      = $('<div>').addClass('rc-class-error').hide().prependTo(actBody)
      var counted = false // the progress bar counts a class once, even if refreshed
      var loadToken = 0   // a newer load makes any older, slower one ignore its result

      function reload() {
        overallGpaCache = {}
        queueTask(loadClass)
      }
      $('<span>').addClass('rc-refresh-btn').text('↻').attr('title', 'Refresh this class').click(function(e) {
        e.stopPropagation()
        reload()
      }).appendTo(actHdr)

      function showFailure(what, status) {
        dot.removeClass('dot-blue dot-green dot-amber').addClass('dot-red')
        errBox.empty().append($('<span>').text('Failed to load: ' + what + (status ? ' (HTTP ' + status + ') ' : ' ')))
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
        recomputeStats()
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

  // ── GPA (for Excellence & Endeavour) ────────────────────────────────────────
  // Pulls the subject-specific GPA from the Progress Report for this class —
  // NOT the school-wide overall GPA used in the Advisory Rubric Calculator.
  // Andrew's original script also had a "Work Habits" fallback method; per
  // a deliberate decision, this rebuild uses ONLY the Progress Report GPA.
  function getGPA(activityId, progressCycleId) {
    return $.ajax("/Services/Gpa.svc/GetResultsByCycleAndActivity", {
      data: JSON.stringify({ cycleId: progressCycleId, entityId: activityId, editing: false }),
      contentType: 'application/json', type: 'POST'
    })
  }
  function loadGPA(results, userId) {
    try {
      return results.d.entities
        .filter(s => s.id == userId)[0] // match student by numeric id
        .results.map(r => [r.result, results.d.aoas.filter(a => a.id == r.id)])
        .map(a => a[1][0].options.filter(b => b.id == a[0]))
        .map(a => a[0].value)
        .filter(x => x)
    } catch {
      return false // no Progress Report GPA available for this student
    }
  }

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
