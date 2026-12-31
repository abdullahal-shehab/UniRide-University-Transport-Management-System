/* Shared dashboard shell: checks the session, then shows the profile */
(function () {
  'use strict';

  var API = 'http://localhost:3001/api/v1';
  var STAFF_MODULES = ['Overview', 'Trips & Schedules', 'Routes & Stops', 'Announcements'];
  var MENUS = {
    student: ['Overview', 'Book a Seat', 'My Bookings', 'Live Tracking', 'Route Subscriptions', 'Notifications'],
    faculty: ['Overview', 'Book a Seat', 'My Bookings', 'Live Tracking', 'Route Subscriptions', 'Notifications'],
    transport_officer: STAFF_MODULES.concat(['Drivers & Helpers', 'Live Tracking', 'Analytics', 'Reports']),
    driver: ['Overview', 'My Duty Roster', 'Share Location', 'Report Delay', 'Notifications'],
    conductor: ['Overview', 'My Duty Roster', 'Boarding', 'Notifications'],
    admin: ['Overview', 'Users & Roles', 'Audit Logs', 'Backup & Restore']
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
  // textContent keeps user-entered names from being run as HTML
  function add(parent, tag, text) {
    var el = document.createElement(tag);
    el.textContent = text;
    parent.appendChild(el);
    return el;
  }

  function openView(name, button) {
    document.querySelectorAll('[data-view]').forEach(function (v) { v.hidden = v.dataset.view !== name; });
    document.querySelectorAll('#dash-menu button').forEach(function (b) { b.removeAttribute('aria-current'); });
    button.setAttribute('aria-current', 'page');
    document.dispatchEvent(new CustomEvent('uniride:view', { detail: name }));
  }

  // Sends a form to the API and shows the result under it
  function wire(id, path, done) {
    var form = document.getElementById(id);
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
    ['firstName', 'lastName', 'phone'].forEach(function (k) { form.elements[k].value = u[k] || ''; });
    wire('profile-form', '/auth/me', function (data) {
      document.getElementById('dash-title').textContent = 'Welcome, ' + data.user.firstName;
      return 'Profile saved.';
    });
    wire('password-form', '/auth/password', function (data, f) {
      // Keep this window signed in with the new token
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

  var token = read('uniride_token');
  if (!token) return signOut();

  fetch(API + '/auth/me', { headers: { Authorization: 'Bearer ' + token } })
    .then(function (res) {
      if (res.status === 401 || res.status === 404) return signOut();
      if (!res.ok) throw new Error();
      return res.json().then(function (data) {
        var u = data.user;
        if (u.role === 'admin' || u.role === 'transport_officer') return window.location.replace('../admin/dashboard.html');
        document.getElementById('dash-title').textContent = 'Welcome, ' + u.firstName;
        (MENUS[u.role] || MENUS.student).forEach(function (name, i) {
          var li = add(document.getElementById('dash-menu'), 'li', '');
          // A menu item works when the page has a matching screen
          if (i && !document.querySelector('[data-view="' + name + '"]')) {
            li.textContent = name + ' (coming soon)';
            return;
          }
          var button = add(li, 'button', name);
          button.type = 'button';
          if (!i) button.setAttribute('aria-current', 'page');
          button.addEventListener('click', function () { openView(name, button); });
        });
        var dl = document.getElementById('dash-profile');
        setupForms(u);
        [['Name', u.firstName + ' ' + u.lastName], ['Email', u.email], ['ID', u.studentId], ['Role', u.role.replace('_', ' ')]]
          .forEach(function (row) { add(dl, 'dt', row[0]); add(dl, 'dd', row[1] || '-'); });
        status.textContent = 'Your profile';
        status.classList.remove('is-loading');
      });
    })
    .catch(function () {
      status.textContent = 'Cannot reach the server.';
      status.classList.remove('is-loading');
    });
})();
