// My Real Rewards Points - my-points.js
// Crusoe College | crusoeapps.github.io/compassaddons
// For STUDENTS: shows the logged-in student's own REAL points total, read live
// from Compass. No search and no student list - it only ever asks Compass about
// the person who is signed in, and Compass itself only shares a student's own
// record with them. Runs in the student's browser and talks only to Compass.
//
// The counting rules are the same as real-points.js (staff tool). If you change
// one, change the other.
//
// TODO(unverified) -- search "TODO(unverified)" for each site. Do not guess;
// confirm against a real student login and then remove the tag.

(function () {
  var PANEL_ID = 'crusoe-my-points'
  var old = document.getElementById(PANEL_ID)
  if (old) { old.remove(); return }
  if (!window.Compass || window.Compass.organisationUserId == null) {
    alert('Open this from your Compass page after you have signed in.'); return
  }
  // TODO(unverified) #3: Compass.organisationUserId is the signed-in user's id on a
  // staff login (reports-check.js uses it). Not yet confirmed on a student login.
  var me = window.Compass.organisationUserId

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
    'position:fixed', 'top:16px', 'right:16px', 'z-index:2147483647', 'width:320px', 'max-width:calc(100vw - 32px)', 'max-height:90vh', 'overflow:auto',
    'background:#fff', 'color:#1f2937', 'border:1px solid #d1d5db', 'border-radius:10px',
    'box-shadow:0 10px 30px rgba(0,0,0,.2)', 'font:14px/1.4 system-ui,-apple-system,Segoe UI,sans-serif', 'padding:14px'
  ].join(';'))
  panel.id = PANEL_ID
  var head = el('div', 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px')
  head.appendChild(el('strong', '', 'My REAL Points'))
  var close = el('button', 'border:0;background:none;font-size:20px;line-height:1;cursor:pointer;color:#6b7280', '\u00d7')
  close.setAttribute('aria-label', 'Close')
  close.onclick = function () { panel.remove() }
  head.appendChild(close)
  panel.appendChild(head)
  var out = el('div', '')
  panel.appendChild(out)
  document.body.appendChild(panel)

  function say(text, bad) {
    out.innerHTML = ''
    out.appendChild(el('div', 'padding:8px 10px;border-radius:8px;background:' + (bad ? '#fef2f2;color:#b3261e' : '#f3f4f6'), text))
  }
  var entries = null
  function render(includeDetention) {
    var t = tally(entries, me, categoryNames || {}, includeDetention)
    out.innerHTML = ''
    out.appendChild(el('div', 'font-size:64px;font-weight:700;line-height:1.1;margin:4px 0;color:' + (t.total < 0 ? '#b3261e' : '#17703f'), String(t.total)))
    out.appendChild(el('div', 'color:#6b7280;font-size:12px', 'Your points this year, read from Compass.'))
    var tbl = el('table', 'width:100%;border-collapse:collapse;margin-top:8px')
    Object.keys(t.by).forEach(function (k) {
      var tr = document.createElement('tr')
      tr.appendChild(el('td', 'padding:4px 0;border-bottom:1px solid #e5e7eb', k))
      tr.appendChild(el('td', 'padding:4px 0;border-bottom:1px solid #e5e7eb;text-align:right;font-variant-numeric:tabular-nums;color:' + (t.by[k] < 0 ? '#b3261e' : '#17703f'), (t.by[k] > 0 ? '+' : '') + t.by[k]))
      tbl.appendChild(tr)
    })
    out.appendChild(tbl)
    if (!Object.keys(t.by).length) out.appendChild(el('div', 'color:#6b7280;margin-top:6px', 'No points recorded yet.'))
  }

  say('Loading your points from Compass\u2026')
  Promise.all([loadCategories().catch(function () { return {} }), loadEntries(me)]).then(function (r) {
    entries = r[1]; render(false)
  }).catch(function (e) {
    say('Could not read your points from Compass (' + (e && e.message || 'error') + '). Try again, or ask a teacher.', true)
  })
})()
