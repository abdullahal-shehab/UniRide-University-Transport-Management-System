/* Shared dashboard shell: checks the session, builds role menu, live overview hero, and switches views */
(function () {
  'use strict';

  var API = (window.UniRide && window.UniRide.API) || 'http://localhost:3001/api/v1';
  var MENUS = {
    student: ['Overview', 'Book a Seat', 'My Bookings', 'Live Tracking', 'Route Subscriptions', 'Notifications', 'Profile'],
    faculty: ['Overview', 'Book a Seat', 'My Bookings', 'Live Tracking', 'Route Subscriptions', 'Notifications', 'Profile'],
    transport_officer: ['Overview', 'Trips & Schedules', 'Routes & Stops', 'Drivers & Helpers', 'Duty Rosters', 'Live Tracking', 'Announcements', 'Analytics', 'Reports', 'Notifications', 'Profile'],
    driver: ['Overview', 'My Duty Roster', 'Share Location', 'Report Delay', 'Live Tracking', 'Notifications', 'Profile'],
    conductor: ['Overview', 'My Duty Roster', 'Boarding', 'Report Delay', 'Live Tracking', 'Notifications', 'Profile'],
    helper: ['Overview', 'My Duty Roster', 'Boarding', 'Report Delay', 'Live Tracking', 'Notifications', 'Profile'],
    admin: ['Overview', 'Users & Roles', 'Audit Logs', 'Backup & Restore', 'Profile']
  };

  function read(key) {
    try { return sessionStorage.getItem(key) || localStorage.getItem(key); } catch (e) { return null; }
  }
  function signOut() {
    ['uniride_token', 'uniride_user'].forEach(function (k) {
      try { sessionStorage.removeItem(k); localStorage.removeItem(k); } catch (e) { /* ignore */ }
    });
    window.location.replace('../login.html');
  }
  function add(parent, tag, text, cls) {
    var el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    parent.appendChild(el);
    return el;
  }

  function clickMenu(name) {
    var btns = document.querySelectorAll('#dash-menu button');
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].dataset.viewName === name) {
        btns[i].click();
        return;
      }
    }
  }

  function openView(name, button) {
    document.querySelectorAll('[data-view]').forEach(function (v) { v.hidden = v.dataset.view !== name; });
    document.querySelectorAll('#dash-menu button').forEach(function (b) { b.removeAttribute('aria-current'); });
    if (button) button.setAttribute('aria-current', 'page');
    document.dispatchEvent(new CustomEvent('uniride:view', { detail: name }));
  }

  function renderHealthFooter() {
    var side = document.querySelector('.dash__side');
    if (!side || side.querySelector('.dash__side-footer')) return;
    var footer = add(side, 'div', '', 'dash__side-footer');
    var dot = add(footer, 'span', '', 'status-dot');
    var label = add(footer, 'span', 'Checking server…');
    fetch(API + '/health')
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

  function renderOverviewSummary(u) {
    var root = document.getElementById('overview-summary-root');
    if (!root || !window.UniRide || u.role === 'transport_officer' || u.role === 'admin') return;
    var U = window.UniRide;
    U.clear(root);

    var isRider = u.role === 'student' || u.role === 'faculty';
    var hero = U.el('div', null, root, 'overview-hero');
    var left = U.el('div', null, hero);
    U.el('h2', isRider ? 'Ready for your next campus ride?' : 'Shift command center', left);
    U.el('p', isRider
      ? 'Book seats, track live buses with ETA, subscribe to routes, and receive instant delay alerts.'
      : 'View assigned trips, share live GPS, check in passengers, and send instant delay alerts.', left);
    hero.appendChild(U.btn(isRider ? 'Book a Seat' : 'My Duty Roster', function () {
      clickMenu(isRider ? 'Book a Seat' : 'My Duty Roster');
    }));

    var kpis = U.el('div', null, root, 'kpi-grid');
    function kpiCard(label, value, sub, variant) {
      var c = U.el('div', null, kpis, 'kpi-card kpi-card--' + variant);
      U.el('span', label, c, 'kpi-card__label');
      U.el('span', String(value), c, 'kpi-card__value');
      if (sub) U.el('span', sub, c, 'kpi-card__sub');
    }

    var actions = U.el('div', null, root, 'quick-actions');
    var items = isRider
      ? [
          ['Book a Seat', 'Pick an upcoming trip & seat', 'Book a Seat'],
          ['Live Bus Tracking', 'Leaflet map with real-time ETA', 'Live Tracking'],
          ['Route Subscriptions', 'Customize route delay alerts', 'Route Subscriptions'],
          ['Notifications', 'Delays, cancellations & updates', 'Notifications']
        ]
      : [
          ['My Duty Roster', 'Assigned trips & shifts', 'My Duty Roster'],
          ['Share Location', 'Live GPS or route simulation', 'Share Location'],
          [u.role === 'driver' ? 'Report Delay' : 'Boarding Check-In', u.role === 'driver' ? 'Alert riders immediately' : 'Manual & RFID attendance', u.role === 'driver' ? 'Report Delay' : 'Boarding'],
          ['Live Tracking', 'Monitor all active buses', 'Live Tracking']
        ];

    items.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'quick-action';
      U.el('span', it[0], b, 'quick-action__title');
      U.el('span', it[1], b, 'quick-action__sub');
      b.addEventListener('click', function () { clickMenu(it[2]); });
      actions.appendChild(b);
    });

    if (isRider) {
      Promise.all([
        U.request('GET', '/bookings').catch(function () { return { items: [] }; }),
        U.request('GET', '/subscriptions').catch(function () { return { items: [] }; }),
        U.request('GET', '/notifications').catch(function () { return { unreadCount: 0 }; }),
        U.request('GET', '/tracking/live').catch(function () { return { items: [] }; })
      ]).then(function (res) {
        U.clear(kpis);
        var active = (res[0].items || []).filter(function (b) { return b.state === 'booked'; }).length;
        kpiCard('Active Bookings', active, 'Upcoming reserved seats', 'primary');
        kpiCard('Subscribed Routes', (res[1].items || []).length, 'Receiving route alerts', 'ok');
        kpiCard('Unread Alerts', res[2].unreadCount || 0, 'Delays & announcements', (res[2].unreadCount || 0) ? 'warn' : 'ok');
        kpiCard('Live Buses', (res[3].items || []).length, 'Broadcasting GPS now', 'primary');
      });
    } else {
      Promise.all([
        U.request('GET', '/staff/my-trips').catch(function () { return { items: [] }; }),
        U.request('GET', '/staff/my-roster').catch(function () { return { items: [] }; }),
        U.request('GET', '/notifications').catch(function () { return { unreadCount: 0 }; }),
        U.request('GET', '/tracking/live').catch(function () { return { items: [] }; })
      ]).then(function (res) {
        U.clear(kpis);
        kpiCard('Assigned Trips', (res[0].items || []).length, 'View in My Duty Roster', 'primary');
        kpiCard('Duty Shifts', (res[1].items || []).length, 'Scheduled shifts', 'ok');
        kpiCard('Unread Alerts', res[2].unreadCount || 0, 'Updates from office', (res[2].unreadCount || 0) ? 'warn' : 'ok');
        kpiCard('Live Buses', (res[3].items || []).length, 'Broadcasting GPS now', 'primary');
      });
    }
  }

  function wire(id, path, done) {
    var form = document.getElementById(id);
    if (!form) return;
    var msg = form.querySelector('.dash__msg');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      msg.textContent = 'Saving…';
      fetch(API + path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify(Object.fromEntries(new FormData(form)))
      }).then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok) throw new Error(data.message);
          msg.textContent = done(data, form);
        });
      }).catch(function (err) { msg.textContent = err.message; });
    });
  }

  function setupForms(u) {
    var form = document.getElementById('profile-form');
    if (!form) return;
    ['firstName', 'lastName', 'phone'].forEach(function (k) { form.elements[k].value = u[k] || ''; });
    wire('profile-form', '/auth/me', function (data) {
      document.getElementById('dash-title').textContent = 'Welcome, ' + data.user.firstName;
      return 'Profile saved.';
    });
    wire('password-form', '/auth/password', function (data, f) {
      token = data.token;
      [sessionStorage, localStorage].forEach(function (s) {
        if (s.getItem('uniride_token')) s.setItem('uniride_token', token);
      });
      f.reset();
      return data.message;
    });
  }

  var status = document.getElementById('dash-status');
  document.getElementById('dash-signout').addEventListener('click', signOut);
  renderHealthFooter();

  var token = read('uniride_token');
  if (!token) return signOut();

  fetch(API + '/auth/me', { headers: { Authorization: 'Bearer ' + token } })
    .then(function (res) {
      if (res.status === 401 || res.status === 404) return signOut();
      if (!res.ok) throw new Error();
      return res.json().then(function (data) {
        var u = data.user;
        window.UniRideUser = u;
        document.getElementById('dash-title').textContent = 'Welcome, ' + u.firstName;
        var pill = document.getElementById('dash-role-pill');
        if (pill) {
          pill.textContent = String(u.role || '').replace('_', ' ');
          pill.hidden = false;
        }
        var menu = document.getElementById('dash-menu');
        menu.textContent = '';
        (MENUS[u.role] || MENUS.student).forEach(function (name, i) {
          var li = add(menu, 'li', '');
          if (i && !document.querySelector('[data-view="' + name + '"]')) {
            li.textContent = name + ' (coming soon)';
            return;
          }
          var button = add(li, 'button', name);
          button.type = 'button';
          button.dataset.viewName = name;
          if (!i) button.setAttribute('aria-current', 'page');
          button.addEventListener('click', function () { openView(name, button); });
        });
        var dl = document.getElementById('dash-profile');
        dl.textContent = '';
        setupForms(u);
        [['Name', u.firstName + ' ' + u.lastName], ['Email', u.email], ['ID', u.studentId], ['Role', u.role.replace('_', ' ')]]
          .forEach(function (row) { add(dl, 'dt', row[0]); add(dl, 'dd', row[1] || '-'); });
        status.textContent = 'Your profile';
        status.classList.remove('is-loading');

        var bellBtn = document.getElementById('dash-alerts-btn');
        if (bellBtn) {
          bellBtn.hidden = false;
          bellBtn.addEventListener('click', function () { clickMenu('Notifications'); });
        }

        renderOverviewSummary(u);
        document.dispatchEvent(new CustomEvent('uniride:ready', { detail: u }));
        if (window.UniRideNotifications) window.UniRideNotifications.refreshUnreadBadge();
      });
    })
    .catch(function () {
      status.textContent = 'Cannot reach the server. Check your connection and try again.';
      status.classList.remove('is-loading');
      var retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn--sm btn--outline';
      retry.textContent = 'Retry';
      retry.style.marginTop = '10px';
      retry.addEventListener('click', function () { window.location.reload(); });
      status.parentNode.appendChild(retry);
    });
})();
