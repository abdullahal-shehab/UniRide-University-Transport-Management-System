/* Admin panel. Combines core admin CRUD, audit log search, backup/restore,
   and all transport officer modules (maps, scheduling, crew, live tracking, analytics, reports). */
(function () {
  'use strict';

  var U = window.UniRide;
  var ROLES = ['student', 'faculty', 'transport_officer', 'driver', 'conductor', 'helper', 'admin'];
  var $ = function (id) { return document.getElementById(id); };
  var data = {};

  if (!U || !U.token()) return U ? U.signOut() : window.location.replace('../login.html');
  $('admin-signout').addEventListener('click', U.signOut);

  function api(method, path, body) { return U.request(method, path, body); }
  function el(tag, text, parent) { return U.el(tag, text, parent); }

  var same = function (values) { return values.map(function (v) { return [v, v.replace('_', ' ')]; }); };

  /* CRUD table views */
  var VIEWS = {
    overview: { title: 'Overview', custom: function (id) { window.UniRideTransport.renderOfficerOverview(id); } },
    users: {
      title: 'Users', one: 'user',
      cols: [
        ['ID', 'studentId'],
        ['Name', function (r) { return r.firstName + ' ' + r.lastName; }],
        ['Email', 'email'],
        ['Role', function (r) { return String(r.role || '').replace('_', ' '); }],
        ['Status', function (r) { return r.active === false ? 'Disabled' : 'Active'; }],
        ['Long distance', function (r) { return r.longDistance ? 'Yes' : 'No'; }],
        ['Female verified', function (r) { return r.female ? 'Yes' : 'No'; }]
      ],
      fields: function () {
        return [
          ['firstName', 'First name'], ['lastName', 'Last name'], ['email', 'Email', 'email'],
          ['studentId', 'University ID'], ['password', 'Temporary password', 'password'],
          ['role', 'Role', 'select', same(ROLES)]
        ];
      },
      actions: function (r) {
        var off = r.active === false;
        var list = [[off ? 'Enable' : 'Disable', function () { return api('PATCH', '/admin/users/' + r.id, { active: off }); }]];
        if (r.role === 'student' || r.role === 'faculty') {
          list.push([r.female ? 'Remove female verification' : 'Verify female', function () {
            return api('PATCH', '/admin/users/' + r.id, { female: !r.female });
          }]);
        }
        if (r.role === 'student') {
          list.push([r.longDistance ? 'Remove long distance' : 'Mark long distance', function () {
            return api('PATCH', '/admin/users/' + r.id, { longDistance: !r.longDistance });
          }]);
        }
        return list;
      }
    },
    cards: {
      title: 'RFID Cards', one: 'RFID card',
      cols: [['Card', 'id'], ['University ID', 'studentId'], ['Status', 'status']],
      fields: function () { return [['uid', 'Card number (type it; no reader needed)'], ['studentId', 'University ID']]; },
      actions: function (r) {
        return r.status === 'active'
          ? [['Revoke', function () { return api('POST', '/admin/cards/' + encodeURIComponent(r.id) + '/revoke'); }]] : [];
      }
    },
    buses: {
      title: 'Buses', one: 'bus', editable: true,
      cols: [
        ['Bus', 'name'], ['Fleet', 'fleet'], ['Capacity', 'capacity'],
        ['Plate', function (r) { return r.plateNumber || '-'; }],
        ['Female only', function (r) { return r.femaleOnly ? 'Yes' : 'No'; }]
      ],
      fields: function () {
        return [
          ['name', 'Bus name or number'], ['fleet', 'Fleet', 'select', same(['student', 'faculty'])],
          ['capacity', 'Capacity', 'number'], ['plateNumber', 'Plate number (optional)'],
          ['femaleOnly', 'Female only', 'checkbox']
        ];
      }
    },
    routes: { title: 'Routes & Stops', custom: function (id) { window.UniRideTransport.renderRoutes(id); } },
    trips: { title: 'Trips & Schedules', custom: function (id) { window.UniRideTransport.renderTrips(id); } },
    crew: { title: 'Drivers & Helpers', custom: function (id) { window.UniRideTransport.renderCrew(id); } },
    rosters: { title: 'Duty Rosters', custom: function (id) { window.UniRideTransport.renderRosters(id); } },
    tracking: { title: 'Live Tracking', custom: function (id) { window.UniRideTracking.renderInto(id); } },
    announcements: { title: 'Announcements', custom: function (id) { window.UniRideTransport.renderAnnouncements(id); } },
    analytics: { title: 'Analytics', custom: function (id) { window.UniRideTransport.renderAnalytics(id); } },
    reports: { title: 'Reports', custom: function (id) { window.UniRideTransport.renderReports(id); } },
    audit: { title: 'Audit Logs', custom: renderAudit },
    backup: { title: 'Backup & Restore', custom: renderBackup },
    profile: { title: 'Profile', custom: renderProfile }
  };

  /* Searchable Audit Logs */
  function renderAudit(containerId) {
    var root = $(containerId);
    U.clear(root);

    var card = U.el('section', null, root, 'dash__card dash__card--wide');
    var bar = U.el('div', null, card, 'toolbar');
    var qLbl = U.el('label', 'Search', bar);
    var qIn = U.el('input', null, qLbl, 'form-input'); qIn.placeholder = 'Actor, action, target, details…';
    var catLbl = U.el('label', 'Category', bar);
    var catSel = U.el('select', null, catLbl, 'form-input');
    ['', 'user', 'card', 'buses', 'routes', 'trips', 'booking', 'staff', 'roster', 'notification', 'report', 'system', 'subscription']
      .forEach(function (c) { U.el('option', c || 'All categories', catSel).value = c; });
    var fromLbl = U.el('label', 'From', bar);
    var fromIn = U.el('input', null, fromLbl, 'form-input'); fromIn.type = 'date';
    var toLbl = U.el('label', 'To', bar);
    var toIn = U.el('input', null, toLbl, 'form-input'); toIn.type = 'date';
    bar.appendChild(U.btn('Filter', load, 'primary'));

    var countEl = U.el('p', '', card, 'muted');
    var table = U.el('table', null, card, 'dash__table');

    function load() {
      var p = ['limit=200'];
      if (qIn.value.trim()) p.push('q=' + encodeURIComponent(qIn.value.trim()));
      if (catSel.value) p.push('category=' + encodeURIComponent(catSel.value));
      if (fromIn.value) p.push('from=' + encodeURIComponent(fromIn.value));
      if (toIn.value) p.push('to=' + encodeURIComponent(toIn.value));
      api('GET', '/admin/audit?' + p.join('&')).then(function (json) {
        countEl.textContent = 'Showing ' + (json.items || []).length + ' of ' + (json.total || 0) + ' audit events';
        U.clear(table);
        var h = U.el('tr', null, table);
        ['Time', 'Actor', 'Role', 'Action', 'Target', 'Details'].forEach(function (c) { U.el('th', c, h); });
        if (!(json.items || []).length) U.el('td', 'No audit events match.', U.el('tr', null, table));
        (json.items || []).forEach(function (r) {
          var tr = U.el('tr', null, table);
          U.el('td', new Date(r.at).toLocaleString(), tr);
          U.el('td', r.actor || '-', tr);
          U.el('td', r.actorRole || '-', tr);
          var actTd = U.el('td', null, tr); actTd.appendChild(U.badge(r.action || '-', 'primary'));
          U.el('td', r.target || '-', tr);
          U.el('td', r.details || '-', tr);
        });
      }).catch(function (e) { U.toast(e.message, 'danger'); });
    }
    load();
  }

  /* Backup & Restore */
  function renderBackup(containerId) {
    var root = $(containerId);
    U.clear(root);

    var statsCard = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Database Backup & Snapshot', statsCard);
    U.el('p', 'Download a full SHA-256 verified JSON snapshot of all UniRide collections.', statsCard, 'muted');
    var statsGrid = U.el('div', null, statsCard, 'kpi-grid');
    statsGrid.style.marginTop = '14px';
    var dlRow = U.el('div', null, statsCard, 'btn-row');
    dlRow.appendChild(U.btn('Download full backup (JSON)', function () {
      U.download('/admin/backup?download=1', 'uniride-backup.json')
        .then(function (n) { U.toast('Backup saved: ' + n, 'ok'); })
        .catch(function (e) { U.toast(e.message, 'danger'); });
    }, 'primary'));
    dlRow.appendChild(U.btn('Refresh stats', loadStats));

    var restoreCard = U.el('section', null, root, 'dash__card dash__card--narrow');
    U.el('h2', 'Restore from Backup', restoreCard);
    U.el('p', 'Choose a UniRide backup JSON file. Merge adds/updates records safely; Replace overwrites collections.', restoreCard, 'muted');
    var form = U.el('form', null, restoreCard, 'dash__form');
    var fileLbl = U.el('label', 'Backup JSON file', form);
    var fileIn = U.el('input', null, fileLbl, 'form-input');
    fileIn.type = 'file'; fileIn.accept = '.json,application/json'; fileIn.required = true;
    var modeLbl = U.el('label', 'Restore mode', form);
    var modeSel = U.el('select', null, modeLbl, 'form-input');
    U.el('option', 'Merge (safe — keeps existing records not in file)', modeSel).value = 'merge';
    U.el('option', 'Replace (overwrites collections with backup)', modeSel).value = 'replace';
    var subBtn = U.el('button', 'Restore backup', form, 'btn btn--primary'); subBtn.type = 'submit';
    var msg = U.el('p', '', form, 'muted');

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var file = fileIn.files && fileIn.files[0];
      if (!file) return;
      if (modeSel.value === 'replace' && !window.confirm('Replace mode will overwrite existing collections with the backup file. Continue?')) return;
      var reader = new FileReader();
      reader.onload = function () {
        var parsed;
        try { parsed = JSON.parse(String(reader.result)); } catch (err) {
          msg.textContent = 'Invalid JSON file.';
          return;
        }
        msg.textContent = 'Restoring…';
        api('POST', '/admin/restore', { mode: modeSel.value, backup: parsed })
          .then(function (res) {
            msg.textContent = res.message + ' (' + Object.keys(res.restored || {}).length + ' collections processed)';
            U.toast('Backup restored successfully!', 'ok');
            loadStats();
          }).catch(function (err) {
            msg.textContent = err.message;
            U.toast(err.message, 'danger');
          });
      };
      reader.readAsText(file);
    });

    function loadStats() {
      api('GET', '/admin/backup/stats').then(function (res) {
        U.clear(statsGrid);
        var totalCard = U.el('div', null, statsGrid, 'kpi-card kpi-card--primary');
        U.el('span', 'Total Records', totalCard, 'kpi-card__label');
        U.el('span', String(res.totalRecords), totalCard, 'kpi-card__value');
        Object.keys(res.collections || {}).forEach(function (name) {
          var count = res.collections[name];
          if (!count && name !== 'users' && name !== 'buses' && name !== 'routes' && name !== 'trips') return;
          var c = U.el('div', null, statsGrid, 'kpi-card');
          U.el('span', name, c, 'kpi-card__label');
          U.el('span', String(count), c, 'kpi-card__value');
        });
      }).catch(function (e) { U.toast(e.message, 'danger'); });
    }
    loadStats();
  }

  var current = 'overview';
  var editing = null;

  function say(text, busy) {
    $('admin-msg').textContent = text;
    $('admin-msg').classList.toggle('is-loading', !!busy);
  }
  function fail(err, retryFn) {
    say(err.message);
    U.toast(err.message, 'danger', retryFn || function () { show(current).catch(fail); });
  }

  function buildForm(row) {
    var view = VIEWS[current];
    editing = row ? row.id : null;
    $('admin-editor').hidden = !!(view.readOnly || view.custom);
    if (view.readOnly || view.custom) return;
    $('admin-form-title').textContent = (row ? 'Edit ' : 'Add ') + view.one;
    var form = $('admin-form');
    form.textContent = '';
    view.fields().forEach(function (f) {
      var label = el('label', f[1], form);
      var input;
      if (f[2] === 'select') {
        input = el('select', undefined, label);
        f[3].forEach(function (o) { el('option', o[1], input).value = o[0]; });
      } else {
        input = el('input', undefined, label);
        input.type = f[2] || 'text';
      }
      input.name = f[0];
      input.className = 'form-input';
      if (f[2] === 'checkbox') {
        input.className = '';
        label.className = 'dash__check';
        input.checked = !!(row && row[f[0]]);
      } else if (row && row[f[0]] !== undefined) {
        input.value = row[f[0]];
      }
    });
    el('button', row ? 'Save changes' : 'Add', form).className = 'btn btn--primary';
    if (row) {
      var cancel = el('button', 'Cancel', form);
      cancel.type = 'button';
      cancel.className = 'btn btn--outline';
      cancel.addEventListener('click', function () { buildForm(); });
    }
  }

  function run(promise, done) {
    say('Working…', true);
    promise.then(function () { return show(current); })
      .then(function () { say(done); U.toast(done, 'ok'); }).catch(fail);
  }

  function drawTable() {
    var view = VIEWS[current];
    var table = $('admin-table');
    table.textContent = '';
    var head = el('tr', undefined, table);
    view.cols.concat(view.readOnly ? [] : [['Actions']]).forEach(function (c) { el('th', c[0], head); });
    (data[current] || []).forEach(function (row) {
      var tr = el('tr', undefined, table);
      view.cols.forEach(function (c) {
        el('td', String((typeof c[1] === 'function' ? c[1](row) : row[c[1]]) ?? '-'), tr);
      });
      if (view.readOnly) return;
      var cell = el('td', undefined, tr);
      var rowBtns = U.el('div', null, cell, 'btn-row');
      (view.actions ? view.actions(row) : []).forEach(function (a) {
        rowBtns.appendChild(U.btn(a[0], function () { run(a[1](), 'Done.'); }));
      });
      if (view.editable) {
        rowBtns.appendChild(U.btn('Edit', function () { buildForm(row); $('admin-editor').scrollIntoView(); }));
        rowBtns.appendChild(U.btn('Delete', function () {
          if (window.confirm('Delete this record?')) run(api('DELETE', '/admin/' + current + '/' + row.id), 'Deleted.');
        }, 'danger'));
      }
    });
    if (!(data[current] || []).length) el('td', 'Nothing here yet.', el('tr', undefined, table));
  }

  function show(name) {
    current = name;
    var view = VIEWS[name];
    $('admin-title').textContent = view.title;
    if (window.UniRideTracking && name !== 'tracking') window.UniRideTracking.stopPolling();
    Array.prototype.forEach.call($('admin-menu').children, function (b) {
      if (b.dataset.view === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });

    if (view.custom) {
      $('admin-editor').hidden = true;
      $('admin-table-card').hidden = true;
      $('admin-custom-root').hidden = false;
      view.custom('admin-custom-root');
      return Promise.resolve();
    }

    $('admin-custom-root').hidden = true;
    $('admin-table-card').hidden = false;
    return api('GET', '/admin/' + name).then(function (json) {
      if (current !== name) return;
      data[name] = json.items || [];
      drawTable();
      buildForm();
    });
  }

  Object.keys(VIEWS).forEach(function (name) {
    var b = el('button', VIEWS[name].title, $('admin-menu'));
    b.type = 'button';
    b.dataset.view = name;
    b.addEventListener('click', function () { say(''); show(name).catch(fail); });
  });

  $('admin-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var form = e.target;
    var body = Object.fromEntries(new FormData(form));
    Array.prototype.forEach.call(form.querySelectorAll('input[type=checkbox]'), function (c) { body[c.name] = c.checked; });
    var path = '/admin/' + current + (editing ? '/' + editing : '');
    run(api(editing ? 'PUT' : 'POST', path, body), 'Saved.');
  });

  show(current).catch(fail);

  // Live API / DB status in sidebar footer
  var side = document.querySelector('.dash__side');
  if (side && !side.querySelector('.dash__side-footer')) {
    var footer = U.el('div', null, side, 'dash__side-footer');
    var dot = U.el('span', null, footer, 'status-dot');
    var label = U.el('span', 'Checking server…', footer);
    fetch(U.API + '/health')
      .then(function (r) { return r.json(); })
      .then(function (h) {
        dot.classList.add('status-dot--ok');
        label.textContent = 'Connected · ' + (h.database === 'firebase' ? 'Firebase' : 'Local store');
      })
      .catch(function () {
        dot.classList.add('status-dot--warn');
        label.textContent = 'Server unreachable';
      });
  }
})();
