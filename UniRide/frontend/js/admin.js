/* Admin panel. All data goes through the API, which checks the admin role. */
(function () {
  'use strict';

  var API = 'http://localhost:3001/api/v1';
  var ROLES = ['student', 'faculty', 'driver', 'conductor', 'admin'];
  var $ = function (id) { return document.getElementById(id); };
  var data = {};

  function read(key) {
    try { return sessionStorage.getItem(key) || localStorage.getItem(key); } catch (e) { return null; }
  }
  function signOut() {
    ['uniride_token', 'uniride_user'].forEach(function (k) {
      try { sessionStorage.removeItem(k); localStorage.removeItem(k); } catch (e) { /* ignore */ }
    });
    window.location.replace('../login.html');
  }
  var token = read('uniride_token');
  if (!token) return signOut();
  $('admin-signout').addEventListener('click', signOut);

  function api(method, path, body) {
    return fetch(API + path, {
      method: method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: body ? JSON.stringify(body) : undefined
    }).then(function (res) {
      if (res.status === 401) signOut();
      return res.json().then(function (json) {
        if (!res.ok) throw new Error(json.message);
        return json;
      });
    });
  }

  // textContent keeps user-entered text from being run as HTML
  function el(tag, text, parent) {
    var node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }
  function nameOf(list, id) {
    var row = (data[list] || []).find(function (r) { return r.id === id; });
    if (!row) return '-';
    return row.name || row.firstName + ' ' + row.lastName;
  }
  function options(list, role) {
    return (data[list] || []).filter(function (r) { return !role || (r.role === role && r.active !== false); })
      .map(function (r) { return [r.id, nameOf(list, r.id)]; });
  }
  var same = function (values) { return values.map(function (v) { return [v, v]; }); };
  var stopText = function (stops) {
    return stops.map(function (s) { return [s.name, s.lat, s.lng].join(', '); }).join('\n');
  };

  /* One entry per screen: what to load, the columns, the form fields and the row buttons */
  var VIEWS = {
    users: {
      title: 'Users', one: 'user',
      cols: [['ID', 'studentId'], ['Name', function (r) { return r.firstName + ' ' + r.lastName; }], ['Email', 'email'],
        ['Role', 'role'], ['Status', function (r) { return r.active === false ? 'Disabled' : 'Active'; }],
        ['Long distance', function (r) { return r.longDistance ? 'Yes' : 'No'; }]],
      fields: function () {
        return [['firstName', 'First name'], ['lastName', 'Last name'], ['email', 'Email', 'email'], ['studentId', 'University ID'],
          ['password', 'Temporary password', 'password'], ['role', 'Role', 'select', same(ROLES)]];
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
      cols: [['Bus', 'name'], ['Fleet', 'fleet'], ['Capacity', 'capacity'], ['Female only', function (r) { return r.femaleOnly ? 'Yes' : 'No'; }]],
      fields: function () {
        return [['name', 'Bus name or number'], ['fleet', 'Fleet', 'select', same(['student', 'faculty'])],
          ['capacity', 'Capacity', 'number'], ['femaleOnly', 'Female only', 'checkbox']];
      }
    },
    routes: {
      title: 'Routes', one: 'route', editable: true,
      cols: [['Route', 'name'], ['Stops', function (r) { return r.stops.map(function (s) { return s.name; }).join(' → '); }]],
      fields: function () {
        return [['name', 'Route name'], ['stops', 'Stops, one per line: name, latitude, longitude', 'textarea']];
      }
    },
    trips: {
      title: 'Trips', one: 'trip', editable: true, needs: ['routes', 'buses', 'users'],
      cols: [['Date', 'date'], ['Time', 'time'], ['Route', function (r) { return nameOf('routes', r.routeId); }],
        ['Bus', function (r) { return nameOf('buses', r.busId); }], ['Driver', function (r) { return nameOf('users', r.driverId); }],
        ['Conductor', function (r) { return nameOf('users', r.conductorId); }], ['Status', 'status']],
      fields: function () {
        return [['routeId', 'Route', 'select', options('routes')], ['busId', 'Bus', 'select', options('buses')],
          ['driverId', 'Driver', 'select', options('users', 'driver')], ['conductorId', 'Conductor', 'select', options('users', 'conductor')],
          ['date', 'Date', 'date'], ['time', 'Time', 'time'], ['reservedSeats', 'Reserved seats (long distance)', 'number'],
          ['releaseCutoff', 'Release reserved seats (minutes before departure)', 'number'],
          ['status', 'Status', 'select', same(['scheduled', 'cancelled'])]];
      }
    },
    audit: {
      title: 'Audit Log', readOnly: true,
      cols: [['Time', function (r) { return new Date(r.at).toLocaleString(); }], ['By', 'actor'], ['Action', 'action'],
        ['Target', 'target'], ['Details', 'details']]
    }
  };
  var current = 'users';
  var editing = null;

  // Shows a message under the title, with the driving bus while working
  function say(text, busy) {
    $('admin-msg').textContent = text;
    $('admin-msg').classList.toggle('is-loading', !!busy);
  }
  function fail(err) { say(err.message); }

  function buildForm(row) {
    var view = VIEWS[current];
    editing = row ? row.id : null;
    $('admin-editor').hidden = !!view.readOnly;
    if (view.readOnly) return;
    $('admin-form-title').textContent = (row ? 'Edit ' : 'Add ') + view.one;
    var form = $('admin-form');
    form.textContent = '';
    view.fields().forEach(function (f) {
      var label = el('label', f[1], form);
      var input;
      if (f[2] === 'select') {
        input = el('select', undefined, label);
        f[3].forEach(function (o) { el('option', o[1], input).value = o[0]; });
      } else if (f[2] === 'textarea') {
        input = el('textarea', undefined, label);
        input.rows = 5;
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
      } else if (row) {
        input.value = f[0] === 'stops' ? stopText(row.stops) : row[f[0]];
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
      .then(function () { say(done); }).catch(fail);
  }

  function drawTable() {
    var view = VIEWS[current];
    var table = $('admin-table');
    table.textContent = '';
    var head = el('tr', undefined, table);
    view.cols.concat(view.readOnly ? [] : [['Actions']]).forEach(function (c) { el('th', c[0], head); });
    data[current].forEach(function (row) {
      var tr = el('tr', undefined, table);
      view.cols.forEach(function (c) {
        el('td', String((typeof c[1] === 'function' ? c[1](row) : row[c[1]]) ?? '-'), tr);
      });
      if (view.readOnly) return;
      var cell = el('td', undefined, tr);
      var button = function (text, click) {
        var b = el('button', text, cell);
        b.type = 'button';
        b.className = 'btn btn--outline';
        b.addEventListener('click', click);
      };
      (view.actions ? view.actions(row) : []).forEach(function (a) {
        button(a[0], function () { run(a[1](), 'Done.'); });
      });
      if (view.editable) {
        button('Edit', function () { buildForm(row); $('admin-editor').scrollIntoView(); });
        button('Delete', function () {
          if (window.confirm('Delete this record?')) run(api('DELETE', '/admin/' + current + '/' + row.id), 'Deleted.');
        });
      }
    });
    if (!data[current].length) el('td', 'Nothing here yet.', el('tr', undefined, table));
  }

  function show(name) {
    current = name;
    var view = VIEWS[name];
    $('admin-title').textContent = view.title;
    Array.prototype.forEach.call($('admin-menu').children, function (b) {
      if (b.dataset.view === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    return Promise.all((view.needs || []).concat(name).map(function (list) {
      return api('GET', '/admin/' + list).then(function (json) { data[list] = json.items; });
    })).then(function () {
      if (current !== name) return;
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
})();
