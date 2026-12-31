/* Tracking, subscriptions, notifications and the driver and conductor screens */
(function () {
  'use strict';

  var U = window.UniRide;
  var main = document.querySelector('.dash__main');
  var stopMap = null;
  var sharing = null;

  function view(name) {
    var node = U.el('div', undefined, main);
    node.dataset.view = name;
    node.hidden = true;
    return node;
  }
  var isStaffPage = !document.querySelector('[data-view="Book a Seat"]');
  if (isStaffPage) {
    // Everything already on the staff page belongs to Overview
    var overview = U.el('div', undefined, main);
    overview.dataset.view = 'Overview';
    Array.prototype.slice.call(main.querySelectorAll(':scope > section')).forEach(function (s) { overview.appendChild(s); });
  }
  var names = isStaffPage ? ['My Duty Roster', 'Share Location', 'Report Delay', 'Boarding', 'Notifications']
    : ['Live Tracking', 'Route Subscriptions', 'Notifications'];
  var views = {};
  names.forEach(function (n) { views[n] = view(n); });

  function message(root) {
    var p = U.el('p', '', root, 'dash__msg');
    p.setAttribute('role', 'status');
    return p;
  }
  function tripPicker(root, trips, label) {
    var wrap = U.el('label', label, root);
    var select = U.el('select', undefined, wrap, 'form-input');
    trips.forEach(function (t) { U.el('option', t.date + ' ' + t.time + ' · ' + t.route + ' · ' + t.bus, select).value = t.id; });
    return select;
  }
  function duty() {
    return U.api('GET', '/duty').then(function (json) {
      return json.items.filter(function (t) { return t.status === 'scheduled'; });
    });
  }

  function stopSharing() {
    if (!sharing) return Promise.resolve();
    var s = sharing;
    sharing = null;
    s.stop();
    return U.api('DELETE', '/trips/' + s.tripId + '/location');
  }
  document.getElementById('dash-signout').addEventListener('click', stopSharing, true);

  var render = {
    'Live Tracking': function (root) { stopMap = U.liveMap(root); },

    'Route Subscriptions': function (root, msg) {
      return U.api('GET', '/routes').then(function (json) {
        U.table(U.card(root, 'Routes'), ['Route', 'Stops', 'Alerts'], json.items, function (r, tr) {
          U.el('td', r.name, tr);
          U.el('td', r.stops.map(function (s) { return s.name; }).join(' → '), tr);
          var on = r.subscribed;
          var b = U.button(on ? 'Unsubscribe' : 'Subscribe', U.el('td', undefined, tr), function () {
            U.api('PUT', '/subscriptions/' + r.id, { on: !on }).then(function () {
              on = !on;
              b.textContent = on ? 'Unsubscribe' : 'Subscribe';
              msg.textContent = 'Saved.';
            }).catch(function (e) { msg.textContent = e.message; });
          });
        });
      });
    },

    Notifications: function (root) {
      return U.api('GET', '/notifications').then(function (json) {
        U.table(U.card(root, 'Notifications'), ['Time', 'Title', 'Message'], json.items, function (n, tr) {
          [new Date(n.at).toLocaleString(), n.title, n.body].forEach(function (c) { U.el('td', c, tr); });
        });
      });
    },

    'My Duty Roster': function (root) {
      return U.api('GET', '/duty').then(function (json) {
        U.table(U.card(root, 'My trips'), ['Date', 'Time', 'Route', 'Bus', 'Driver', 'Conductor', 'Booked', 'Status'], json.items, function (t, tr) {
          [t.date, t.time, t.route, t.bus, t.driver, t.conductor, t.booked + '/' + t.capacity, t.status]
            .forEach(function (c) { U.el('td', String(c), tr); });
        });
      });
    },

    'Share Location': function (root, msg) {
      return duty().then(function (trips) {
        var box = U.card(root, 'Share location');
        if (!trips.length) return U.el('p', 'You have no upcoming trip.', box);
        var form = U.el('div', undefined, box, 'dash__form');
        var select = tripPicker(form, trips, 'Trip');
        function send(tripId, lat, lng) {
          U.api('POST', '/trips/' + tripId + '/location', { lat: lat, lng: lng })
            .then(function () { msg.textContent = 'Sharing: ' + lat.toFixed(5) + ', ' + lng.toFixed(5); })
            .catch(function (e) { msg.textContent = e.message; });
        }
        function begin(tripId, timerStart) {
          stopSharing().then(function () { sharing = { tripId: tripId, stop: timerStart(tripId) }; });
        }
        U.button('Simulate the trip (no GPS needed)', form, function () {
          var trip = trips.filter(function (t) { return t.id === select.value; })[0];
          U.api('GET', '/routes/' + trip.routeId + '/path').then(function (path) {
            // Straight lines are filled in so the bus moves smoothly
            var points = [];
            path.points.forEach(function (p, i) {
              var next = path.points[i + 1];
              if (!next) return points.push(p);
              var steps = path.road ? 1 : 12;
              for (var s = 0; s < steps; s++) points.push([p[0] + (next[0] - p[0]) * s / steps, p[1] + (next[1] - p[1]) * s / steps]);
            });
            var jump = Math.max(1, Math.floor(points.length / 40));
            begin(trip.id, function (id) {
              var i = 0;
              var tick = function () {
                var p = points[Math.min(i, points.length - 1)];
                send(id, p[0], p[1]);
                i += jump;
              };
              tick();
              var timer = setInterval(tick, 3000);
              return function () { clearInterval(timer); };
            });
          }).catch(function (e) { msg.textContent = e.message; });
        });
        U.button('Use this device’s location', form, function () {
          if (!navigator.geolocation) { msg.textContent = 'Location is not available.'; return; }
          begin(select.value, function (id) {
            var watch = navigator.geolocation.watchPosition(
              function (p) { send(id, p.coords.latitude, p.coords.longitude); },
              function () { msg.textContent = 'Location is not available here. Use the simulation.'; },
              { enableHighAccuracy: true });
            return function () { navigator.geolocation.clearWatch(watch); };
          });
        });
        U.button('Stop sharing', form, function () {
          stopSharing().then(function () { msg.textContent = 'Sharing stopped.'; }).catch(function (e) { msg.textContent = e.message; });
        });
      });
    },

    'Report Delay': function (root, msg) {
      return duty().then(function (trips) {
        var box = U.card(root, 'Report a delay');
        if (!trips.length) return U.el('p', 'You have no upcoming trip.', box);
        var form = U.el('form', undefined, box, 'dash__form');
        var select = tripPicker(form, trips, 'Trip');
        var minutes = U.el('input', undefined, U.el('label', 'Delay in minutes', form), 'form-input');
        minutes.type = 'number';
        minutes.min = 1;
        minutes.required = true;
        var reason = U.el('input', undefined, U.el('label', 'Reason', form), 'form-input');
        U.el('button', 'Send alert', form, 'btn btn--primary');
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          U.api('POST', '/trips/' + select.value + '/delay', { minutes: minutes.value, reason: reason.value })
            .then(function (r) { msg.textContent = r.message; form.reset(); })
            .catch(function (err) { msg.textContent = err.message; });
        });
      });
    },

    Boarding: function (root, msg) {
      return duty().then(function (trips) {
        var box = U.card(root, 'Boarding');
        if (!trips.length) return U.el('p', 'You have no upcoming trip.', box);
        var form = U.el('form', undefined, box, 'dash__form');
        var select = tripPicker(form, trips, 'Trip');
        var code = U.el('input', undefined, U.el('label', 'Card number or University ID', form), 'form-input');
        code.required = true;
        U.el('button', 'Board rider', form, 'btn btn--primary');
        var list = U.el('div', undefined, box);
        function riders() {
          return U.api('GET', '/trips/' + select.value + '/manifest').then(function (json) {
            list.textContent = '';
            U.table(list, ['Seat', 'ID', 'Name', 'Boarded'], json.items, function (r, tr) {
              [r.seat, r.studentId, r.name, r.boardedAt ? new Date(r.boardedAt).toLocaleTimeString() : 'Not yet']
                .forEach(function (c) { U.el('td', String(c), tr); });
            });
          });
        }
        select.addEventListener('change', function () { riders().catch(function (e) { msg.textContent = e.message; }); });
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          U.api('POST', '/trips/' + select.value + '/board', { code: code.value })
            .then(function (r) { msg.textContent = r.message; code.value = ''; return riders(); })
            .catch(function (err) { msg.textContent = err.message; });
        });
        return riders();
      });
    }
  };

  document.addEventListener('uniride:view', function (e) {
    if (stopMap) { stopMap(); stopMap = null; }
    var draw = render[e.detail];
    if (!draw || !views[e.detail]) return;
    var root = views[e.detail];
    root.textContent = '';
    var msg = message(root);
    Promise.resolve(draw(root, msg)).catch(function (err) { msg.textContent = err.message; });
  });
})();
