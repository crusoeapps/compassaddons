// Real Rewards Points Lookup - real-points.js
// Crusoe College | crusoeapps.github.io/compassaddons
// Type a student's name, see their REAL points total read live from Compass
// Chronicle. The student list loads as soon as the tool opens, and if a student's
// Compass profile is open their points show straight away. Runs in the teacher's
// own browser with their own Compass login and talks only to Compass.
//
// Counted: REAL Commendation (+), and as
// negatives: Attitudes/Behaviour (Other and Classroom Management), Confiscation,
// REAL Behaviours - Not Shown, Suspension, Out of Class without Explanation,
// REAL Rewards spending. Detention is optional (tick the box), as before.
// Anything else in the Chronicle is listed as "not counted".
//
// TODO(unverified) -- search "TODO(unverified)" for each site. Do not guess;
// confirm against a real Compass response and then remove the tag.

(function () {
  var PANEL_ID = 'crusoe-real-points'
  var old = document.getElementById(PANEL_ID)
  if (old) { old.remove(); return }

  // ---- Compass calls ---------------------------------------------------------
  function post(url, body) {
    return fetch(url + '?_dc=' + Date.now(), {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; throw e }
      return r.json()
    })
  }
  function get(url) {
    return fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() })
  }

  // One page of the school's people list. Same request the Birthdays tool makes
  // (it is known to work): students and staff together, filtered to students below.
  var PAGE = 1000
  var lastSeen = ''   // what Compass last returned, shown if no students are found
  function fetchPeople(searchString, page) {
    return post('/Services/UserRecords.svc/GetAllPeopleThin', {
      advancedFilterString: JSON.stringify({ yearLevels: [], formGroups: [], userHouses: [], userStatuses: [1], userRoles: [1, 2],
        searchString: searchString || '', authModes: [], customFlags: [], contactNumber: '', addressString: '', googlePlace: false }),
      page: page, start: (page - 1) * PAGE, limit: PAGE,
      sort: JSON.stringify([{ property: 'currentOrganisationBaseRole', direction: 'ASC' }, { property: 'currentOrganisationFormGroup', direction: 'ASC' }, { property: 'username', direction: 'ASC' }]),
      filter: '[{"value":null}]'
    }).then(function (res) {
      var d = res && res.d
      var rows = (d && Array.isArray(d.data) ? d.data : (Array.isArray(d) ? d : [])) || []
      lastSeen = 'rows=' + rows.length + ', total=' + (d && d.total) + ', response keys=' + (d ? Object.keys(d).join('/') : 'none') +
        (rows[0] ? ', first row fields=' + Object.keys(rows[0]).join('/') : '')
      var raw = rows.length
      // Students only (base role 1). If a row has no role field, keep it.
      rows = rows.filter(function (p) { return p.currentOrganisationBaseRole == null || p.currentOrganisationBaseRole == 1 })
      return { rows: rows, rawCount: raw, total: d && typeof d.total === 'number' ? d.total : null }
    })
  }
  function toStudent(p) {
    // TODO(unverified) #1: the id field name on GetAllPeopleThin rows. Birthdays
    // only reads displayName / form group, so `id` is a best guess.
    var id = p.id != null ? p.id : (p.userId != null ? p.userId : p.uid)
    var shown = String(p.displayName || '').trim()
    // Searchable text also includes any first/last/preferred name fields Compass sends.
    var extra = [p.firstName, p.lastName, p.preferredName, p.username, p.name].filter(Boolean).join(' ')
    return { id: id, name: shown || extra.trim(), search: (shown + ' ' + extra).trim(), form: p.currentOrganisationFormGroup || '' }
  }

  // Every current student, fetched page by page (Compass may cap one page).
  var roster = null
  function loadRoster() {
    if (roster) return Promise.resolve(roster)
    var all = [], seen = {}
    function next(page) {
      return fetchPeople('', page).then(function (r) {
        var added = 0
        r.rows.forEach(function (p) {
          var st = toStudent(p), key = String(st.id)
          if (st.id != null && st.name && !seen[key]) { seen[key] = 1; all.push(st); added++ }
        })
        var more = page < 40 && r.rawCount >= PAGE && (added > 0 || r.rows.length === 0)
        return more ? next(page + 1) : all
      })
    }
    return next(1).then(function (list) {
      if (!list.length) throw new Error('No students came back from Compass. Compass said: ' + (lastSeen || 'nothing'))
      roster = list
      return roster
    })
  }

  var categoryNames = null
  function loadCategories() {
    if (categoryNames) return Promise.resolve(categoryNames)
    return get('/Services/ReferenceDataCache.svc/GetChronicleCategories').then(function (r) {
      categoryNames = {}
      ;((r && r.d) || []).forEach(function (c) { if (c && c.id != null && c.name) categoryNames[c.id] = c.name })
      return categoryNames
    })
  }

  // Whole school-year Chronicle feed, same request Compass's profile page sends.
  function loadEntries(userId) {
    var year = new Date().getFullYear(), entries = [], seen = 0, calls = 0, PAGE = 50
    function next() {
      calls++
      return post('/Services/ChronicleV2.svc/GetUserChronicleFeedThin', {
        targetUserId: userId,
        startDate: new Date(Date.UTC(year, 0, 1)).toISOString(),
        endDate: new Date(Date.UTC(year, 11, 31, 12, 59, 59)).toISOString(),
        filterCategoryIds: [-1], asParent: false, start: seen, pageSize: PAGE, sortOrder: 0
      }).then(function (feed) {
        var d = feed && feed.d, groups = (d && (d.data || d)) || []
        if (!Array.isArray(groups)) throw new Error('Chronicle feed was not a list')
        var total = (d && typeof d.total === 'number') ? d.total : groups.length
        groups.forEach(function (g) {
          if (Array.isArray(g.chronicleEntries)) entries.push.apply(entries, g.chronicleEntries)
          else entries.push(g)
        })
        seen += groups.length
        return (groups.length && seen < total && calls < 60) ? next() : entries
      })
    }
    return next()
  }

  // ---- Counting --------------------------------------------------------------
  // Compass decorates category names with symbols and stray spaces, so match a
  // lowercase core phrase. sign: +1 adds points, -1 takes them off.
  // TODO(unverified) #2: the Compass name of the spending category. "real rewards"
  // / "spending" are best guesses at the Compass category name.
  function classify(name) {
    var n = String(name || '').trim().toLowerCase()
    if (n.indexOf('detention') >= 0) return { key: 'Detention', sign: -1, optional: true }
    if (n.indexOf('real rewards') >= 0 || n.indexOf('rewards spending') >= 0) return { key: 'REAL Rewards spending', sign: -1 }
    if (n.indexOf('real commendation') >= 0) return { key: 'REAL Commendation', sign: 1 }
    if (n.indexOf('real behaviour') >= 0) return { key: 'REAL Behaviours - Not Shown', sign: -1 }
    if (n.indexOf('suspension') >= 0) return { key: 'Suspension', sign: -1 }
    if (n.indexOf('out of class') >= 0) return { key: 'Out of Class without Explanation', sign: -1 }
    if (n.indexOf('confiscation') >= 0) return { key: 'Confiscation', sign: -1 }
    if (n.indexOf('classroom management') >= 0) return { key: 'Attitudes/Behaviour - Classroom Management', sign: -1 }
    if (n.indexOf('attitude') >= 0) return { key: 'Attitudes/Behaviour - Other', sign: -1 }
    return null
  }
  // An entry can cover several students; use this student's own points.
  function pointsFor(e, userId) {
    if (Array.isArray(e.attendees)) {
      for (var i = 0; i < e.attendees.length; i++) {
        var a = e.attendees[i]
        if (String(a.userIdAttendee) === String(userId) && a.points != null) return Number(a.points) || 0
      }
    }
    return Number(e.points) || 0
  }
  function tally(entries, userId, names, includeDetention) {
    var by = {}, skipped = {}, total = 0
    entries.forEach(function (e) {
      var name = e.categoryName || e.category || names[e.categoryId]
      if (!name) return
      var k = classify(name)
      if (!k || (k.optional && !includeDetention)) {
        var label = String(name).trim()
        skipped[label] = (skipped[label] || 0) + 1
        return
      }
      // Size of the points decides the amount; the category decides the sign
      // (Compass may store negatives as either -3 or 3).
      var pts = k.sign * Math.abs(pointsFor(e, userId))
      if (!pts) return
      by[k.key] = (by[k.key] || 0) + pts
      total += pts
    })
    return { total: total, by: by, skipped: skipped, read: entries.length }
  }

  // ---- Panel -----------------------------------------------------------------
  function el(tag, style, text) {
    var x = document.createElement(tag)
    if (style) x.setAttribute('style', style)
    if (text != null) x.textContent = text
    return x
  }
  var panel = el('div', [
    'position:fixed', 'top:16px', 'right:16px', 'z-index:2147483647', 'width:340px', 'max-height:90vh', 'overflow:auto',
    'background:#fff', 'color:#1f2937', 'border:1px solid #d1d5db', 'border-radius:10px',
    'box-shadow:0 10px 30px rgba(0,0,0,.2)', 'font:14px/1.4 system-ui,-apple-system,Segoe UI,sans-serif', 'padding:12px'
  ].join(';'))
  panel.id = PANEL_ID

  var head = el('div', 'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px')
  head.appendChild(el('strong', '', 'Real Rewards Points'))
  var close = el('button', 'border:0;background:none;font-size:20px;line-height:1;cursor:pointer;color:#6b7280', '×')
  close.setAttribute('aria-label', 'Close')
  close.onclick = function () { panel.remove() }
  head.appendChild(close)
  panel.appendChild(head)

  var row = el('div', 'display:flex;gap:6px')
  var input = el('input', 'flex:1;min-width:0;padding:8px;border:1px solid #d1d5db;border-radius:8px;font:inherit')
  input.type = 'search'; input.placeholder = 'Student name, e.g. Emily Ahearn'; input.autocomplete = 'off'
  var go = el('button', 'padding:8px 12px;border:1px solid #0b5c7a;background:#0b5c7a;color:#fff;border-radius:8px;font:inherit;font-weight:600;cursor:pointer', 'Look up')
  row.appendChild(input); row.appendChild(go)
  panel.appendChild(row)

  var detLabel = el('label', 'display:flex;gap:6px;align-items:center;margin:8px 0 0;font-size:12px;color:#6b7280')
  var det = document.createElement('input'); det.type = 'checkbox'
  detLabel.appendChild(det); detLabel.appendChild(document.createTextNode('Also count Detention'))
  panel.appendChild(detLabel)

  var list = el('div', 'margin-top:8px')
  var out = el('div', 'margin-top:8px')
  panel.appendChild(list); panel.appendChild(out)
  document.body.appendChild(panel)
  input.focus()

  function say(text, bad) {
    out.innerHTML = ''
    out.appendChild(el('div', 'padding:8px 10px;border-radius:8px;background:' + (bad ? '#fef2f2;color:#b3261e' : '#f3f4f6'), text))
  }
  function tokens(s) { return s.toLowerCase().replace(/[,.'’\-]/g, ' ').split(/\s+/).filter(Boolean) }
  function matchIn(list, q) {
    var qt = tokens(q)
    if (!qt.length) return []
    return list.filter(function (p) {
      var nt = tokens(p.search || p.name)
      return qt.every(function (t) { return nt.some(function (n) { return n.indexOf(t) === 0 }) })
    }).sort(function (a, b) { return a.name.localeCompare(b.name) })
  }
  // Search the loaded list; if nobody matches, ask Compass to search for the name
  // (the list may be incomplete), trying the whole name and then each word.
  function find(q) {
    var local = matchIn(roster, q)
    if (local.length) return Promise.resolve(local)
    var tries = [q].concat(tokens(q).filter(function (t) { return t.length > 1 }))
    function attempt(i) {
      if (i >= tries.length) return Promise.resolve([])
      return fetchPeople(tries[i], 1).then(function (r) {
        var found = r.rows.map(toStudent).filter(function (p) { return p.id != null && p.name })
        found.forEach(function (st) { if (!roster.some(function (x) { return String(x.id) === String(st.id) })) roster.push(st) })
        var m = matchIn(found, q)
        return m.length ? m : attempt(i + 1)
      })
    }
    return attempt(0)
  }

  var current = null, currentEntries = null
  function render() {
    if (!current) return
    var names = categoryNames || {}
    var t = tally(currentEntries, current.id, names, det.checked)
    out.innerHTML = ''
    out.appendChild(el('div', 'font-weight:700;font-size:16px', current.name))
    if (current.form) out.appendChild(el('div', 'color:#6b7280;font-size:12px', current.form))
    out.appendChild(el('div', 'font-size:56px;font-weight:700;line-height:1.1;margin:6px 0;color:' + (t.total < 0 ? '#b3261e' : '#17703f'), String(t.total)))
    out.appendChild(el('div', 'color:#6b7280;font-size:12px', 'Total points this year, read from Compass (' + t.read + ' Chronicle entr' + (t.read === 1 ? 'y' : 'ies') + ').'))
    var keys = Object.keys(t.by)
    var tbl = el('table', 'width:100%;border-collapse:collapse;margin-top:8px')
    keys.forEach(function (k) {
      var tr = document.createElement('tr')
      var a = el('td', 'padding:4px 0;border-bottom:1px solid #e5e7eb', k)
      var b = el('td', 'padding:4px 0;border-bottom:1px solid #e5e7eb;text-align:right;font-variant-numeric:tabular-nums;color:' + (t.by[k] < 0 ? '#b3261e' : '#17703f'), (t.by[k] > 0 ? '+' : '') + t.by[k])
      tr.appendChild(a); tr.appendChild(b); tbl.appendChild(tr)
    })
    if (!keys.length) tbl.appendChild(el('tr', '', 'No counted points recorded.'))
    out.appendChild(tbl)
    var sk = Object.keys(t.skipped)
    if (sk.length) out.appendChild(el('div', 'color:#6b7280;font-size:11px;margin-top:8px', 'Not counted: ' +
      sk.map(function (n) { return n + ' ×' + t.skipped[n] }).join(', ')))
  }

  function show(p) {
    list.innerHTML = ''
    current = p
    say('Loading ' + p.name + '…')
    Promise.all([loadCategories().catch(function () { return {} }), loadEntries(p.id)]).then(function (r) {
      if (current !== p) return
      currentEntries = r[1]; render()
    }).catch(function (e) {
      say('Could not read ' + p.name + '’s points from Compass (' + (e && e.message || 'error') + ').', true)
    })
  }

  function lookup() {
    var q = input.value.trim()
    if (!q) { input.focus(); return }
    list.innerHTML = ''; out.innerHTML = ''; current = null
    say('Loading student list…')
    loadRoster().then(function () { return find(q) }).then(function (ms) {
      if (!ms.length) { say('No student matches “' + q + '” among ' + roster.length + ' students loaded. Check the spelling or try just a surname.', true); return }
      out.innerHTML = ''
      if (ms.length === 1) { show(ms[0]); return }
      var exact = ms.filter(function (p) { return tokens(p.name).length === tokens(q).length })
      if (exact.length === 1) { show(exact[0]); return }
      list.appendChild(el('div', 'color:#6b7280;font-size:12px;margin-bottom:4px', ms.length + ' students match. Pick one:'))
      ms.slice(0, 12).forEach(function (p) {
        var b = el('button', 'display:flex;justify-content:space-between;gap:8px;width:100%;text-align:left;margin:3px 0;padding:6px 10px;border:1px solid #e5e7eb;border-radius:8px;background:#f9fafb;font:inherit;cursor:pointer')
        b.appendChild(el('span', '', p.name)); b.appendChild(el('span', 'color:#6b7280', p.form))
        b.onclick = function () { show(p) }
        list.appendChild(b)
      })
    }).catch(function (e) { say('Could not load the student list from Compass (' + (e && e.message || 'error') + ').', true) })
  }
  // Read the student list from Compass straight away, and if a student's profile
  // is open (Records/User.aspx?userId=...) show their points without typing.
  var profileId = (/[?&]userId=(\d+)/i.exec(window.location.search) || [])[1]
  say('Loading students from Compass\u2026')
  loadRoster().then(function () {
    out.innerHTML = ''
    var me = profileId && roster.filter(function (p) { return String(p.id) === profileId })[0]
    if (me) { input.value = me.name; show(me) }
  }).catch(function (e) { say('Could not load the student list from Compass (' + (e && e.message || 'error') + ').', true) })
  go.onclick = lookup
  input.addEventListener('keydown', function (e) { if (e.key === 'Enter') lookup() })
  det.addEventListener('change', render)
})()
