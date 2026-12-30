/* Driver, Conductor & Helper self-service views */
(function () {
  'use strict';
  var U = window.UniRide;
  if (!U) return;

  function renderMyRoster(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var tripsCard = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Assigned Trips', tripsCard);
    var tripsTable = U.el('table', null, tripsCard, 'dash__table');

    var rosterCard = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'My Duty Roster', rosterCard);
    var rosterTable = U.el('table', null, rosterCard, 'dash__table');

    Promise.all([U.request('GET', '/staff/my-trips'), U.request('GET', '/staff/my-roster')])
      .then(function (results) {
        var trips = results[0].items || [];
        var rosters = results[1].items || [];

        U.clear(tripsTable);
        var th = U.el('tr', null, tripsTable);
        ['Date', 'Time', 'Route', 'Bus', 'Booked', 'Boarded', 'Status', 'Actions'].forEach(function (h) { U.el('th', h, th); });
        if (!trips.length) U.el('td', 'No trips assigned yet.', U.el('tr', null, tripsTable));
        trips.forEach(function (t) {
          var tr = U.el('tr', null, tripsTable);
          [t.date, t.time, t.routeName, t.busName, t.bookedCount + '/' + t.capacity, String(t.boardedCount)].forEach(function (v) { U.el('td', v, tr); });
          var stTd = U.el('td', null, tr);
          stTd.appendChild(U.badge(t.status + (t.delayMinutes ? ' +' + t.delayMinutes + 'm' : ''), U.statusVariant(t.status)));
          var actTd = U.el('td', null, tr);
          var rowBtns = U.el('div', null, actTd, 'btn-row');
          if (t.status === 'scheduled' || t.status === 'delayed') {
            rowBtns.appendChild(U.btn('Start Trip', function () {
              U.request('POST', '/transport/trips/' + t.id + '/status', { status: 'in_progress' })
                .then(function () { U.toast('Trip started!', 'ok'); renderMyRoster(containerId); })
                .catch(function (e) { U.toast(e.message, 'danger'); });
            }, 'primary'));
          }
          if (t.status === 'in_progress' || t.status === 'delayed') {
            rowBtns.appendChild(U.btn('Complete', function () {
              U.request('POST', '/transport/trips/' + t.id + '/status', { status: 'completed' })
                .then(function () { U.toast('Trip completed.', 'ok'); renderMyRoster(containerId); })
                .catch(function (e) { U.toast(e.message, 'danger'); });
            }));
          }
        });

        U.clear(rosterTable);
        var rh = U.el('tr', null, rosterTable);
        ['Date', 'Shift', 'Hours', 'Bus', 'Route', 'Status'].forEach(function (h) { U.el('th', h, rh); });
        if (!rosters.length) U.el('td', 'No duty shifts scheduled.', U.el('tr', null, rosterTable));
        rosters.forEach(function (r) {
          var tr = U.el('tr', null, rosterTable);
          [r.date, r.shift, r.startTime + ' – ' + r.endTime, r.busName, r.routeName].forEach(function (v) { U.el('td', v, tr); });
          var stTd = U.el('td', null, tr);
          stTd.appendChild(U.badge(r.status, U.statusVariant(r.status)));
        });
      }).catch(function (err) {
        U.showError(tripsCard, err.message, function () { renderMyRoster(containerId); });
      });
  }

  function renderShareLocation(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var card = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Share Live Bus Location', card);
    U.el('p', 'Broadcast GPS coordinates from this device or run a route simulation to test live tracking and ETA updates.', card, 'muted');

    var form = U.el('form', null, card, 'dash__form dash__form--grid');
    var tripLbl = U.el('label', 'Assigned trip', form);
    var tripSel = U.el('select', null, tripLbl, 'form-input');
    var latLbl = U.el('label', 'Latitude', form);
    var latInput = U.el('input', null, latLbl, 'form-input');
    latInput.type = 'number'; latInput.step = 'any'; latInput.value = '23.8103';
    var lngLbl = U.el('label', 'Longitude', form);
    var lngInput = U.el('input', null, lngLbl, 'form-input');
    lngInput.type = 'number'; lngInput.step = 'any'; lngInput.value = '90.4125';
    var speedLbl = U.el('label', 'Speed (km/h)', form);
    var speedInput = U.el('input', null, speedLbl, 'form-input');
    speedInput.type = 'number'; speedInput.value = '28';

    var actions = U.el('div', null, card, 'btn-row');
    actions.style.marginTop = '14px';
    var statusEl = U.el('p', '', card, 'muted');
    var tripsCache = [];
    var watchId = null;

    function currentTrip() {
      return tripsCache.find(function (t) { return t.id === tripSel.value; });
    }

    actions.appendChild(U.btn('Send coordinates once', function () {
      var t = currentTrip();
      if (!t) return U.toast('No assigned trip selected.', 'warn');
      U.request('POST', '/tracking/update', {
        busId: t.busId, tripId: t.id, routeId: t.routeId,
        lat: Number(latInput.value), lng: Number(lngInput.value), speedKmh: Number(speedInput.value) || 25
      }).then(function (res) {
        statusEl.textContent = 'Sent at ' + new Date().toLocaleTimeString() + ' · Next stop: ' + (res.item.nextStop || '-');
        U.toast('Location updated.', 'ok');
      }).catch(function (e) { U.toast(e.message, 'danger'); });
    }, 'primary'));

    actions.appendChild(U.btn('Use browser GPS', function () {
      var t = currentTrip();
      if (!t) return U.toast('Select a trip first.', 'warn');
      if (!navigator.geolocation) return U.toast('Geolocation is not supported in this browser.', 'warn');
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
        statusEl.textContent = 'Stopped GPS watch.';
        return;
      }
      watchId = navigator.geolocation.watchPosition(function (pos) {
        latInput.value = pos.coords.latitude.toFixed(6);
        lngInput.value = pos.coords.longitude.toFixed(6);
        var speed = pos.coords.speed ? Math.round(pos.coords.speed * 3.6) : 25;
        speedInput.value = speed;
        U.request('POST', '/tracking/update', {
          busId: t.busId, tripId: t.id, routeId: t.routeId,
          lat: pos.coords.latitude, lng: pos.coords.longitude, speedKmh: speed
        }).then(function () {
          statusEl.textContent = 'Live GPS broadcasting · ' + new Date().toLocaleTimeString();
        }).catch(function () {});
      }, function (err) {
        U.toast('GPS error: ' + err.message, 'danger');
      }, { enableHighAccuracy: true });
    }));

    actions.appendChild(U.btn('Simulate route movement', function () {
      var t = currentTrip();
      if (!t) return U.toast('Select a trip first.', 'warn');
      U.request('GET', '/routes/' + t.routeId).then(function (res) {
        window.UniRideTracking.startSimulation(t.busId, res.item, function (loc) {
          latInput.value = loc.lat;
          lngInput.value = loc.lng;
          statusEl.textContent = 'Simulating route · Next stop: ' + (loc.nextStop || '-') + ' (' + (loc.etaMinutes || '-') + ' min)';
        });
        U.toast('Simulation started!', 'ok');
      }).catch(function (e) { U.toast(e.message, 'danger'); });
    }));

    actions.appendChild(U.btn('Stop broadcasting', function () {
      window.UniRideTracking.stopSimulation();
      if (watchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
      var t = currentTrip();
      if (!t) return;
      U.request('POST', '/tracking/stop', { busId: t.busId }).then(function () {
        statusEl.textContent = 'Tracking stopped.';
        U.toast('Tracking stopped.', 'ok');
      });
    }, 'danger'));

    U.request('GET', '/staff/my-trips').then(function (data) {
      tripsCache = data.items || [];
      U.clear(tripSel);
      if (!tripsCache.length) {
        U.el('option', 'No trips assigned', tripSel).value = '';
        return;
      }
      tripsCache.forEach(function (t) {
        U.el('option', t.date + ' ' + t.time + ' · ' + t.routeName + ' (' + t.busName + ')', tripSel).value = t.id;
      });
    });
  }

  function renderBoarding(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var card = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Passenger Boarding & Attendance', card);
    var bar = U.el('div', null, card, 'toolbar');
    var tripLbl = U.el('label', 'Select trip', bar);
    var tripSel = U.el('select', null, tripLbl, 'form-input');
    var rfidLbl = U.el('label', 'RFID Card UID check-in', bar);
    var rfidInput = U.el('input', null, rfidLbl, 'form-input');
    rfidInput.placeholder = 'e.g. CARD01';
    bar.appendChild(U.btn('Scan / Check-in', function () {
      if (!tripSel.value || !rfidInput.value.trim()) return;
      U.request('POST', '/staff/trips/' + tripSel.value + '/attendance', { cardUid: rfidInput.value.trim(), status: 'boarded' })
        .then(function () {
          rfidInput.value = '';
          U.toast('Rider checked in via RFID!', 'ok');
          loadManifest();
        }).catch(function (e) { U.toast(e.message, 'danger'); });
    }, 'primary'));

    var summaryLine = U.el('p', '', card, 'muted');
    var table = U.el('table', null, card, 'dash__table');

    function loadManifest() {
      if (!tripSel.value) return;
      U.request('GET', '/staff/trips/' + tripSel.value + '/manifest').then(function (data) {
        var s = data.summary;
        summaryLine.textContent = 'Booked: ' + s.booked + ' · Boarded: ' + s.boarded + ' · Pending: ' + s.pending + ' · Absent: ' + s.absent;
        U.clear(table);
        var h = U.el('tr', null, table);
        ['Seat', 'ID', 'Name', 'Role', 'Status', 'Check-in'].forEach(function (col) { U.el('th', col, h); });
        if (!data.passengers.length) U.el('td', 'No passengers booked for this trip.', U.el('tr', null, table));
        data.passengers.forEach(function (p) {
          var tr = U.el('tr', null, table);
          [String(p.seat), p.studentId, p.name, p.role].forEach(function (v) { U.el('td', v, tr); });
          var stTd = U.el('td', null, tr);
          stTd.appendChild(U.badge(p.boardingStatus, U.statusVariant(p.boardingStatus)));
          var actTd = U.el('td', null, tr);
          var btns = U.el('div', null, actTd, 'btn-row');
          btns.appendChild(U.btn('Boarded', function () {
            U.request('POST', '/staff/trips/' + tripSel.value + '/attendance', { userId: p.userId, status: 'boarded' })
              .then(loadManifest).catch(function (e) { U.toast(e.message, 'danger'); });
          }, 'primary'));
          btns.appendChild(U.btn('Absent', function () {
            U.request('POST', '/staff/trips/' + tripSel.value + '/attendance', { userId: p.userId, status: 'absent' })
              .then(loadManifest).catch(function (e) { U.toast(e.message, 'danger'); });
          }));
        });
      }).catch(function (e) { U.toast(e.message, 'danger'); });
    }

    tripSel.addEventListener('change', loadManifest);
    U.request('GET', '/staff/my-trips').then(function (data) {
      var trips = data.items || [];
      U.clear(tripSel);
      trips.forEach(function (t) {
        U.el('option', t.date + ' ' + t.time + ' · ' + t.routeName, tripSel).value = t.id;
      });
      if (trips.length) loadManifest();
    });
  }

  function renderReportDelay(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var card = U.el('section', null, root, 'dash__card dash__card--narrow');
    U.el('h2', 'Report Bus Delay', card);
    U.el('p', 'Notify subscribed students and booked riders immediately.', card, 'muted');
    var form = U.el('form', null, card, 'dash__form');

    var tripLbl = U.el('label', 'Trip', form);
    var tripSel = U.el('select', null, tripLbl, 'form-input');
    var minsLbl = U.el('label', 'Delay (minutes)', form);
    var minsInput = U.el('input', null, minsLbl, 'form-input');
    minsInput.type = 'number'; minsInput.min = '1'; minsInput.max = '360'; minsInput.value = '15';
    var reasonLbl = U.el('label', 'Reason', form);
    var reasonInput = U.el('textarea', null, reasonLbl, 'form-input');
    reasonInput.rows = 3; reasonInput.placeholder = 'e.g. Heavy traffic near Mohakhali';
    var submit = U.el('button', 'Report delay & notify riders', form, 'btn btn--primary');
    submit.type = 'submit';

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!tripSel.value) return U.toast('Select a trip first.', 'warn');
      U.request('POST', '/transport/trips/' + tripSel.value + '/status', {
        status: 'delayed',
        delayMinutes: Number(minsInput.value) || 15,
        delayReason: reasonInput.value.trim(),
        notify: true
      }).then(function () {
        reasonInput.value = '';
        U.toast('Delay reported and riders notified!', 'ok');
      }).catch(function (err) {
        U.toast(err.message, 'danger', function () { submit.click(); });
      });
    });

    U.request('GET', '/staff/my-trips').then(function (data) {
      U.clear(tripSel);
      (data.items || []).forEach(function (t) {
        U.el('option', t.date + ' ' + t.time + ' · ' + t.routeName, tripSel).value = t.id;
      });
    });
  }

  document.addEventListener('uniride:view', function (e) {
    if (e.detail === 'My Duty Roster') renderMyRoster('my-roster-root');
    if (e.detail === 'Share Location') renderShareLocation('share-location-root');
    if (e.detail === 'Boarding') renderBoarding('boarding-root');
    if (e.detail === 'Report Delay') renderReportDelay('report-delay-root');
  });
})();
