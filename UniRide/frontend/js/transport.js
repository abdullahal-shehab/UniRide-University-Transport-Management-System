/* Transport Officer & Admin rich modules:
   Overview, Routes & Stops (Leaflet), Trips & Schedules (conflict detection & reschedule),
   Drivers & Helpers, Duty Rosters, Announcements, Analytics (Chart.js), Reports (PDF/Excel) */
(function () {
  'use strict';
  var U = window.UniRide;
  if (!U) return;

  var charts = {};
  function destroyCharts() {
    Object.keys(charts).forEach(function (k) {
      if (charts[k] && typeof charts[k].destroy === 'function') charts[k].destroy();
    });
    charts = {};
  }

  function makeKpi(parent, label, value, sub, variant) {
    var card = U.el('div', null, parent, 'kpi-card' + (variant ? ' kpi-card--' + variant : ''));
    U.el('span', label, card, 'kpi-card__label');
    U.el('span', String(value), card, 'kpi-card__value');
    if (sub) U.el('span', sub, card, 'kpi-card__sub');
    return card;
  }

  function progressBar(pct) {
    var wrap = U.el('div', null, null, 'progress');
    var cls = 'progress__bar' + (pct >= 90 ? ' progress__bar--danger' : pct >= 70 ? ' progress__bar--warn' : ' progress__bar--ok');
    var inner = U.el('div', null, wrap, cls);
    inner.style.width = Math.min(Math.max(Number(pct) || 0, 0), 100) + '%';
    return wrap;
  }

  /* 1. Officer Dashboard Overview */
  function renderOfficerOverview(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);
    U.el('p', 'Loading transport overview…', root, 'muted');

    U.request('GET', '/officer/dashboard').then(function (data) {
      U.clear(root);
      var k = data.kpis;
      var kpis = U.el('div', null, root, 'kpi-grid');
      makeKpi(kpis, 'Total Buses', k.totalBuses, k.totalRoutes + ' active routes', 'primary');
      makeKpi(kpis, 'Active Trips', k.activeTrips, k.todayTrips + ' scheduled today (' + data.today + ')', 'ok');
      makeKpi(kpis, 'Avg Occupancy', k.avgOccupancyPct + '%', k.totalBookings + ' active bookings', k.avgOccupancyPct >= 85 ? 'warn' : 'primary');
      makeKpi(kpis, 'Attendance', k.attendancePct + '%', k.totalBoarded + ' riders boarded', 'ok');
      makeKpi(kpis, 'Live Tracked', k.liveTrackedBuses, 'Broadcasting GPS', 'primary');
      makeKpi(kpis, 'Delays', k.delayedTrips, k.cancelledTrips + ' cancelled', k.delayedTrips ? 'warn' : '');
      makeKpi(kpis, 'License Alerts', k.expiringLicenses, 'Expired or < 30 days', k.expiringLicenses ? 'danger' : 'ok');

      var occCard = U.el('section', null, root, 'dash__card dash__card--wide');
      U.el('h2', 'Today & Upcoming Trip Occupancy', occCard);
      var table = U.el('table', null, occCard, 'dash__table');
      var head = U.el('tr', null, table);
      ['Date', 'Time', 'Route', 'Bus', 'Driver', 'Booked', 'Boarded', 'Occupancy', 'Status'].forEach(function (h) { U.el('th', h, head); });
      if (!data.tripOccupancy.length) {
        U.el('td', 'No trips scheduled yet.', U.el('tr', null, table));
      }
      data.tripOccupancy.forEach(function (t) {
        var tr = U.el('tr', null, table);
        [t.date, t.time, t.routeName, t.busName, t.driverName, t.booked + '/' + t.capacity, String(t.boarded)].forEach(function (val) {
          U.el('td', val, tr);
        });
        var occTd = U.el('td', null, tr);
        occTd.appendChild(progressBar(t.occupancyPct));
        U.el('span', t.occupancyPct + '%', occTd, 'muted');
        var stTd = U.el('td', null, tr);
        stTd.appendChild(U.badge(t.status + (t.delayMinutes ? ' +' + t.delayMinutes + 'm' : ''), U.statusVariant(t.status)));
      });

      var split = U.el('div', null, root, 'split-grid');
      var annListCard = U.el('section', null, split, 'dash__card');
      U.el('h2', 'Recent Announcements', annListCard);
      var list = U.el('div', null, annListCard, 'notif-list');
      if (!data.announcements.length) U.el('p', 'No announcements published yet.', list, 'muted');
      data.announcements.forEach(function (a) {
        var item = U.el('div', null, list, 'notif-item');
        var b = U.el('div', null, item);
        U.el('h3', a.title, b, 'notif-item__title');
        U.el('p', a.message, b, 'notif-item__body');
        U.el('span', new Date(a.createdAt).toLocaleString(), b, 'muted');
      });

      var composeCard = U.el('section', null, split, 'dash__card');
      U.el('h2', 'Post Quick Announcement', composeCard);
      var form = U.el('form', null, composeCard, 'dash__form');
      var tLbl = U.el('label', 'Title', form);
      var tInput = U.el('input', null, tLbl, 'form-input');
      tInput.required = true; tInput.placeholder = 'e.g. Morning Shuttle Update';
      var mLbl = U.el('label', 'Message', form);
      var mInput = U.el('textarea', null, mLbl, 'form-input');
      mInput.required = true; mInput.rows = 3;
      var pub = U.el('button', 'Publish announcement', form, 'btn btn--primary');
      pub.type = 'submit';
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        U.request('POST', '/notifications/announcements', { title: tInput.value.trim(), message: mInput.value.trim() })
          .then(function () {
            U.toast('Announcement published!', 'ok');
            renderOfficerOverview(containerId);
          }).catch(function (err) { U.toast(err.message, 'danger'); });
      });
    }).catch(function (err) {
      U.showError(root, err.message, function () { renderOfficerOverview(containerId); });
    });
  }

  /* 2. Routes & Stops Management with Leaflet Map Visualization */
  function renderRoutes(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var mapCard = U.el('section', null, root, 'dash__card dash__card--wide');
    var mapBar = U.el('div', null, mapCard, 'dash__top');
    mapBar.style.marginBottom = '10px';
    U.el('h2', 'Routes & Stops Map', mapBar);
    U.el('span', 'Green: pickup · Red: drop-off · Blue: both · Click map while editing to add a stop', mapBar, 'muted');
    var mapDiv = U.el('div', null, mapCard, 'map-box');
    var map = U.initMap(mapDiv);
    var layer = map && window.L ? window.L.layerGroup().addTo(map) : null;

    var editorCard = U.el('section', null, root, 'dash__card dash__card--wide');
    var edTitle = U.el('h2', 'Add Route', editorCard);
    var form = U.el('form', null, editorCard, 'dash__form');
    var metaRow = U.el('div', null, form, 'dash__form dash__form--grid');
    var nameLbl = U.el('label', 'Route name', metaRow);
    var nameInput = U.el('input', null, nameLbl, 'form-input');
    nameInput.required = true; nameInput.placeholder = 'e.g. Uttara → Campus Express';
    var descLbl = U.el('label', 'Description', metaRow);
    var descInput = U.el('input', null, descLbl, 'form-input');
    descInput.placeholder = 'Optional route notes';
    var colorLbl = U.el('label', 'Map color', metaRow);
    var colorInput = U.el('input', null, colorLbl, 'form-input');
    colorInput.type = 'color'; colorInput.value = '#0066d6';

    U.el('label', 'Stops (name, lat, lng, type, offset min)', form);
    var stopsWrap = U.el('div', null, form);
    var editingId = null;
    var routesList = [];

    function addStopRow(stop) {
      stop = stop || { name: '', lat: 23.8103, lng: 90.4125, type: 'both', offsetMin: 0 };
      var row = U.el('div', null, stopsWrap, 'stop-row');
      var n = U.el('input', null, row, 'form-input'); n.placeholder = 'Stop name'; n.value = stop.name || '';
      var lat = U.el('input', null, row, 'form-input'); lat.type = 'number'; lat.step = 'any'; lat.placeholder = 'Lat'; lat.value = stop.lat;
      var lng = U.el('input', null, row, 'form-input'); lng.type = 'number'; lng.step = 'any'; lng.placeholder = 'Lng'; lng.value = stop.lng;
      var typ = U.el('select', null, row, 'form-input');
      [['both', 'Pickup & Drop-off'], ['pickup', 'Pickup only'], ['dropoff', 'Drop-off only']].forEach(function (o) {
        var opt = U.el('option', o[1], typ); opt.value = o[0];
        if ((stop.type || 'both') === o[0]) opt.selected = true;
      });
      var off = U.el('input', null, row, 'form-input'); off.type = 'number'; off.min = '0'; off.placeholder = 'Min'; off.value = stop.offsetMin || 0;
      row.appendChild(U.btn('×', function () { row.remove(); }, 'danger'));
    }

    function readStops() {
      var list = [];
      Array.prototype.forEach.call(stopsWrap.querySelectorAll('.stop-row'), function (row) {
        var inputs = row.querySelectorAll('input, select');
        var name = inputs[0].value.trim();
        if (!name) return;
        list.push({
          name: name,
          lat: Number(inputs[1].value),
          lng: Number(inputs[2].value),
          type: inputs[3].value,
          offsetMin: Number(inputs[4].value) || 0
        });
      });
      return list;
    }

    function resetForm() {
      editingId = null;
      edTitle.textContent = 'Add Route';
      nameInput.value = '';
      descInput.value = '';
      colorInput.value = '#0066d6';
      U.clear(stopsWrap);
      addStopRow({ name: 'Pickup Stop', lat: 23.8759, lng: 90.3795, type: 'pickup', offsetMin: 0 });
      addStopRow({ name: 'Campus Gate', lat: 23.8103, lng: 90.4125, type: 'dropoff', offsetMin: 30 });
    }

    if (map) {
      map.on('click', function (e) {
        addStopRow({
          name: 'Stop ' + (stopsWrap.children.length + 1),
          lat: Number(e.latlng.lat.toFixed(5)),
          lng: Number(e.latlng.lng.toFixed(5)),
          type: 'both',
          offsetMin: stopsWrap.children.length * 10
        });
        U.toast('Added stop pin at ' + e.latlng.lat.toFixed(4) + ', ' + e.latlng.lng.toFixed(4));
      });
    }

    var formBtns = U.el('div', null, form, 'btn-row');
    formBtns.appendChild(U.btn('+ Add stop', function () { addStopRow(); }));
    var saveBtn = U.el('button', 'Save route', formBtns, 'btn btn--primary');
    saveBtn.type = 'submit';
    formBtns.appendChild(U.btn('Reset', resetForm));

    var listCard = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'All Routes', listCard);
    var table = U.el('table', null, listCard, 'dash__table');

    function redrawMap(focusId) {
      if (!layer || !map) return;
      layer.clearLayers();
      var bounds = [];
      routesList.forEach(function (r) {
        if (focusId && r.id !== focusId) return;
        var res = U.drawRoute(map, r, layer);
        if (res && res.bounds) bounds.push(res.bounds);
      });
      if (bounds.length) {
        var b = bounds[0];
        bounds.slice(1).forEach(function (x) { b.extend(x); });
        map.fitBounds(b, { padding: [26, 26], maxZoom: 14 });
      }
    }

    function load() {
      U.request('GET', '/transport/routes').then(function (data) {
        routesList = data.items || [];
        redrawMap();
        U.clear(table);
        var head = U.el('tr', null, table);
        ['Route', 'Stops', 'Pickup / Drop-off', 'Actions'].forEach(function (h) { U.el('th', h, head); });
        if (!routesList.length) U.el('td', 'No routes yet.', U.el('tr', null, table));
        routesList.forEach(function (r) {
          var tr = U.el('tr', null, table);
          var nameTd = U.el('td', null, tr);
          var dot = U.el('span', null, nameTd, 'color-dot');
          dot.style.background = r.color || '#0066d6';
          nameTd.appendChild(document.createTextNode(r.name));
          U.el('td', (r.stops || []).map(function (s) { return s.name; }).join(' → '), tr);
          var pCount = (r.stops || []).filter(function (s) { return s.type === 'pickup' || s.type === 'both' || !s.type; }).length;
          var dCount = (r.stops || []).filter(function (s) { return s.type === 'dropoff' || s.type === 'both' || !s.type; }).length;
          U.el('td', pCount + ' pickup · ' + dCount + ' drop-off', tr);
          var actTd = U.el('td', null, tr);
          var rowBtns = U.el('div', null, actTd, 'btn-row');
          rowBtns.appendChild(U.btn('Focus map', function () { redrawMap(r.id); mapCard.scrollIntoView({ behavior: 'smooth' }); }));
          rowBtns.appendChild(U.btn('Edit', function () {
            editingId = r.id;
            edTitle.textContent = 'Edit Route: ' + r.name;
            nameInput.value = r.name;
            descInput.value = r.description || '';
            colorInput.value = r.color || '#0066d6';
            U.clear(stopsWrap);
            (r.stops || []).forEach(addStopRow);
            editorCard.scrollIntoView({ behavior: 'smooth' });
          }));
          rowBtns.appendChild(U.btn('Delete', function () {
            if (!window.confirm('Delete route ' + r.name + '?')) return;
            U.request('DELETE', '/transport/routes/' + r.id).then(function () {
              U.toast('Route deleted.', 'ok');
              load();
            }).catch(function (e) { U.toast(e.message, 'danger'); });
          }, 'danger'));
        });
      }).catch(function (err) { U.toast(err.message, 'danger'); });
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var body = {
        name: nameInput.value.trim(),
        description: descInput.value.trim(),
        color: colorInput.value,
        stops: readStops()
      };
      var path = '/transport/routes' + (editingId ? '/' + editingId : '');
      U.request(editingId ? 'PUT' : 'POST', path, body).then(function () {
        U.toast('Route saved.', 'ok');
        resetForm();
        load();
      }).catch(function (err) { U.toast(err.message, 'danger'); });
    });

    resetForm();
    load();
  }

  /* 3. Trips & Schedules with Conflict Detection & Reschedule */
  function renderTrips(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var edCard = U.el('section', null, root, 'dash__card dash__card--wide');
    var edTitle = U.el('h2', 'Create Trip', edCard);
    var form = U.el('form', null, edCard, 'dash__form dash__form--grid');
    var conflictBox = U.el('div', '', edCard);

    function field(label, type, name) {
      var l = U.el('label', label, form);
      var el = document.createElement(type === 'select' ? 'select' : 'input');
      if (type !== 'select') el.type = type;
      el.className = 'form-input';
      el.name = name;
      l.appendChild(el);
      return el;
    }

    var routeSel = field('Route', 'select', 'routeId');
    var busSel = field('Bus', 'select', 'busId');
    var driverSel = field('Driver', 'select', 'driverId');
    var helperSel = field('Conductor / Helper', 'select', 'conductorId');
    var dateIn = field('Date', 'date', 'date');
    var timeIn = field('Time', 'time', 'time');
    var durIn = field('Duration (min)', 'number', 'durationMinutes'); durIn.value = '60';
    var resIn = field('Reserved seats', 'number', 'reservedSeats'); resIn.value = '0';
    var cutIn = field('Release cutoff (min)', 'number', 'releaseCutoff'); cutIn.value = '30';
    var statusSel = field('Status', 'select', 'status');
    ['scheduled', 'in_progress', 'delayed', 'completed', 'cancelled'].forEach(function (s) { U.el('option', s, statusSel).value = s; });

    var btnRow = U.el('div', null, edCard, 'btn-row');
    btnRow.style.marginTop = '12px';
    var editingId = null;
    var checkBtn = U.btn('Check conflicts', function () { checkConflict(); });
    btnRow.appendChild(checkBtn);
    var saveBtn = U.el('button', 'Save trip', btnRow, 'btn btn--primary');
    saveBtn.type = 'button';
    btnRow.appendChild(U.btn('Reset', reset));

    var tableCard = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Trip Schedule', tableCard);
    var table = U.el('table', null, tableCard, 'dash__table');

    var lookup = { routes: {}, buses: {}, crew: {} };

    function payload() {
      return {
        routeId: routeSel.value, busId: busSel.value, driverId: driverSel.value,
        conductorId: helperSel.value, date: dateIn.value, time: timeIn.value,
        durationMinutes: Number(durIn.value) || 60, reservedSeats: Number(resIn.value) || 0,
        releaseCutoff: Number(cutIn.value) || 30, status: statusSel.value
      };
    }

    function checkConflict() {
      if (!dateIn.value || !timeIn.value) return;
      U.clear(conflictBox);
      U.request('POST', '/transport/trips/check-conflict', Object.assign({ excludeTripId: editingId }, payload()))
        .then(function (res) {
          if (res.conflict) {
            U.el('div', 'Conflict detected: ' + res.details.message, conflictBox, 'alert-banner alert-banner--danger');
          } else {
            U.el('div', 'No conflicts found — bus, driver, and helper are free.', conflictBox, 'alert-banner alert-banner--ok');
          }
        }).catch(function (err) {
          U.el('div', err.message, conflictBox, 'alert-banner alert-banner--warn');
        });
    }

    function reset() {
      editingId = null;
      edTitle.textContent = 'Create Trip';
      U.clear(conflictBox);
      dateIn.value = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      timeIn.value = '08:00';
      durIn.value = '60'; resIn.value = '0'; cutIn.value = '30'; statusSel.value = 'scheduled';
    }

    saveBtn.addEventListener('click', function () {
      var path = '/transport/trips' + (editingId ? '/' + editingId : '');
      U.request(editingId ? 'PUT' : 'POST', path, payload()).then(function () {
        U.toast('Trip saved.', 'ok');
        reset();
        load();
      }).catch(function (err) {
        U.clear(conflictBox);
        U.el('div', err.message, conflictBox, 'alert-banner alert-banner--danger');
        U.toast(err.message, 'danger');
      });
    });

    function openReschedule(t) {
      U.showModal('Reschedule Trip', function (body, close) {
        var f = U.el('form', null, body, 'dash__form');
        var dLbl = U.el('label', 'New date', f);
        var dIn = U.el('input', null, dLbl, 'form-input'); dIn.type = 'date'; dIn.value = t.date; dIn.required = true;
        var tLbl = U.el('label', 'New time', f);
        var tIn = U.el('input', null, tLbl, 'form-input'); tIn.type = 'time'; tIn.value = t.time; tIn.required = true;
        var rLbl = U.el('label', 'Reason (sent to riders)', f);
        var rIn = U.el('input', null, rLbl, 'form-input'); rIn.placeholder = 'e.g. Exam schedule adjustment';
        var sub = U.el('button', 'Reschedule & notify riders', f, 'btn btn--primary'); sub.type = 'submit';
        f.addEventListener('submit', function (e) {
          e.preventDefault();
          U.request('POST', '/transport/trips/' + t.id + '/reschedule', { date: dIn.value, time: tIn.value, reason: rIn.value.trim() })
            .then(function () { U.toast('Trip rescheduled!', 'ok'); close(); load(); })
            .catch(function (err) { U.toast(err.message, 'danger'); });
        });
      });
    }

    function openDelay(t) {
      U.showModal('Delay Trip', function (body, close) {
        var f = U.el('form', null, body, 'dash__form');
        var mLbl = U.el('label', 'Delay minutes', f);
        var mIn = U.el('input', null, mLbl, 'form-input'); mIn.type = 'number'; mIn.value = String(t.delayMinutes || 15);
        var rLbl = U.el('label', 'Reason', f);
        var rIn = U.el('input', null, rLbl, 'form-input'); rIn.value = t.delayReason || '';
        var sub = U.el('button', 'Mark delayed & notify', f, 'btn btn--primary'); sub.type = 'submit';
        f.addEventListener('submit', function (e) {
          e.preventDefault();
          U.request('POST', '/transport/trips/' + t.id + '/status', { status: 'delayed', delayMinutes: Number(mIn.value) || 15, delayReason: rIn.value.trim() })
            .then(function () { U.toast('Delay alert sent!', 'ok'); close(); load(); })
            .catch(function (err) { U.toast(err.message, 'danger'); });
        });
      });
    }

    function load() {
      Promise.all([
        U.request('GET', '/transport/routes'),
        U.request('GET', '/transport/buses'),
        U.request('GET', '/transport/crew'),
        U.request('GET', '/transport/trips')
      ]).then(function (res) {
        var routes = res[0].items || [];
        var buses = res[1].items || [];
        var crew = res[2].items || [];
        var trips = (res[3].items || []).sort(function (a, b) { return (b.date + b.time).localeCompare(a.date + a.time); });

        U.clear(routeSel); U.clear(busSel); U.clear(driverSel); U.clear(helperSel);
        lookup = { routes: {}, buses: {}, crew: {} };
        routes.forEach(function (r) { lookup.routes[r.id] = r.name; U.el('option', r.name, routeSel).value = r.id; });
        buses.forEach(function (b) { lookup.buses[b.id] = b.name; U.el('option', b.name + ' (' + b.fleet + ', ' + b.capacity + ')', busSel).value = b.id; });
        crew.forEach(function (c) {
          lookup.crew[c.id] = c.firstName + ' ' + c.lastName;
          if (c.role === 'driver') U.el('option', c.firstName + ' ' + c.lastName, driverSel).value = c.id;
          else U.el('option', c.firstName + ' ' + c.lastName + ' (' + c.role + ')', helperSel).value = c.id;
        });

        U.clear(table);
        var head = U.el('tr', null, table);
        ['Date', 'Time', 'Route', 'Bus', 'Driver', 'Helper', 'Status', 'Actions'].forEach(function (h) { U.el('th', h, head); });
        if (!trips.length) U.el('td', 'No trips scheduled yet.', U.el('tr', null, table));
        trips.forEach(function (t) {
          var tr = U.el('tr', null, table);
          U.el('td', t.date, tr);
          U.el('td', t.time + (t.rescheduledFrom ? ' *' : ''), tr);
          U.el('td', lookup.routes[t.routeId] || '-', tr);
          U.el('td', lookup.buses[t.busId] || '-', tr);
          U.el('td', lookup.crew[t.driverId] || '-', tr);
          U.el('td', lookup.crew[t.conductorId] || '-', tr);
          var stTd = U.el('td', null, tr);
          stTd.appendChild(U.badge(t.status + (t.delayMinutes ? ' +' + t.delayMinutes + 'm' : ''), U.statusVariant(t.status)));
          var actTd = U.el('td', null, tr);
          var rowBtns = U.el('div', null, actTd, 'btn-row');
          rowBtns.appendChild(U.btn('Edit', function () {
            editingId = t.id;
            edTitle.textContent = 'Edit Trip (' + t.date + ' ' + t.time + ')';
            routeSel.value = t.routeId; busSel.value = t.busId;
            driverSel.value = t.driverId; helperSel.value = t.conductorId;
            dateIn.value = t.date; timeIn.value = t.time;
            durIn.value = t.durationMinutes || 60; resIn.value = t.reservedSeats || 0;
            cutIn.value = t.releaseCutoff || 30; statusSel.value = t.status;
            edCard.scrollIntoView({ behavior: 'smooth' });
          }));
          if (t.status !== 'completed' && t.status !== 'cancelled') {
            rowBtns.appendChild(U.btn('Reschedule', function () { openReschedule(t); }));
            rowBtns.appendChild(U.btn('Delay', function () { openDelay(t); }));
          }
          rowBtns.appendChild(U.btn('Delete', function () {
            if (!window.confirm('Delete this trip?')) return;
            U.request('DELETE', '/transport/trips/' + t.id).then(function () {
              U.toast('Trip deleted.', 'ok'); load();
            }).catch(function (e) { U.toast(e.message, 'danger'); });
          }, 'danger'));
        });
      }).catch(function (err) { U.toast(err.message, 'danger'); });
    }

    reset();
    load();
  }

  /* 4. Drivers & Helpers Profiles & Licenses */
  function renderCrew(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var card = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Drivers & Helpers — Profiles & Licenses', card);
    var table = U.el('table', null, card, 'dash__table');

    Promise.all([U.request('GET', '/staff/profiles'), U.request('GET', '/transport/buses')])
      .then(function (res) {
        var staff = res[0].items || [];
        var buses = res[1].items || [];
        U.clear(table);
        var head = U.el('tr', null, table);
        ['Name', 'Role', 'License #', 'Class', 'Expiry', 'License Status', 'Availability', 'Bus', 'Upcoming Trips', 'Actions'].forEach(function (h) { U.el('th', h, head); });
        if (!staff.length) U.el('td', 'No drivers, conductors, or helpers found. Create them in Users.', U.el('tr', null, table));
        staff.forEach(function (s) {
          var tr = U.el('tr', null, table);
          U.el('td', s.firstName + ' ' + s.lastName + ' (' + s.studentId + ')', tr);
          U.el('td', s.role, tr);
          U.el('td', s.licenseNumber || '-', tr);
          U.el('td', s.licenseClass || '-', tr);
          U.el('td', s.licenseExpiry || '-', tr);
          var lTd = U.el('td', null, tr);
          lTd.appendChild(U.badge(s.licenseStatus.replace('_', ' '), U.statusVariant(s.licenseStatus)));
          var aTd = U.el('td', null, tr);
          aTd.appendChild(U.badge(s.availability.replace('_', ' '), U.statusVariant(s.availability)));
          U.el('td', s.assignedBusName || '-', tr);
          U.el('td', String(s.upcomingTrips), tr);
          var actTd = U.el('td', null, tr);
          actTd.appendChild(U.btn('Edit profile', function () {
            U.showModal('Edit Profile — ' + s.firstName + ' ' + s.lastName, function (body, close) {
              var f = U.el('form', null, body, 'dash__form dash__form--grid');
              function fIn(lbl, name, val, type) {
                var l = U.el('label', lbl, f);
                var i = U.el('input', null, l, 'form-input');
                i.type = type || 'text'; i.name = name; i.value = val || '';
                return i;
              }
              var licNo = fIn('License number', 'licenseNumber', s.licenseNumber);
              var licCls = fIn('License class', 'licenseClass', s.licenseClass);
              var licExp = fIn('License expiry', 'licenseExpiry', s.licenseExpiry, 'date');
              var expYrs = fIn('Experience (years)', 'experienceYears', s.experienceYears, 'number');
              var emerg = fIn('Emergency contact', 'emergencyContact', s.emergencyContact);
              var avLbl = U.el('label', 'Availability', f);
              var avSel = U.el('select', null, avLbl, 'form-input');
              ['available', 'on_duty', 'on_leave'].forEach(function (a) {
                var o = U.el('option', a.replace('_', ' '), avSel); o.value = a;
                if (s.availability === a) o.selected = true;
              });
              var busLbl = U.el('label', 'Assigned bus', f);
              var busSel = U.el('select', null, busLbl, 'form-input');
              U.el('option', 'None', busSel).value = '';
              buses.forEach(function (b) {
                var o = U.el('option', b.name, busSel); o.value = b.id;
                if (s.assignedBusId === b.id) o.selected = true;
              });
              var notesLbl = U.el('label', 'Notes', f); notesLbl.className = 'full-span';
              var notesIn = U.el('textarea', null, notesLbl, 'form-input'); notesIn.rows = 2; notesIn.value = s.notes || '';
              var sub = U.el('button', 'Save profile', f, 'btn btn--primary full-span'); sub.type = 'submit';
              f.addEventListener('submit', function (e) {
                e.preventDefault();
                U.request('PUT', '/staff/profiles/' + s.userId, {
                  licenseNumber: licNo.value, licenseClass: licCls.value, licenseExpiry: licExp.value,
                  experienceYears: expYrs.value, emergencyContact: emerg.value,
                  availability: avSel.value, assignedBusId: busSel.value, notes: notesIn.value
                }).then(function () {
                  U.toast('Staff profile updated.', 'ok'); close(); renderCrew(containerId);
                }).catch(function (err) { U.toast(err.message, 'danger'); });
              });
            });
          }));
        });
      }).catch(function (err) { U.toast(err.message, 'danger'); });
  }

  /* 5. Duty Rosters */
  function renderRosters(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var edCard = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Add / Edit Duty Roster', edCard);
    var form = U.el('form', null, edCard, 'dash__form dash__form--grid');
    function field(lbl, type) {
      var l = U.el('label', lbl, form);
      var i = document.createElement(type === 'select' ? 'select' : 'input');
      if (type !== 'select') i.type = type;
      i.className = 'form-input';
      l.appendChild(i);
      return i;
    }
    var staffSel = field('Staff member', 'select');
    var dateIn = field('Date', 'date'); dateIn.value = new Date().toISOString().slice(0, 10);
    var shiftSel = field('Shift', 'select');
    ['morning', 'afternoon', 'evening', 'full_day'].forEach(function (s) { U.el('option', s.replace('_', ' '), shiftSel).value = s; });
    var startIn = field('Start time', 'time'); startIn.value = '07:00';
    var endIn = field('End time', 'time'); endIn.value = '15:00';
    var busSel = field('Bus (optional)', 'select');
    var routeSel = field('Route (optional)', 'select');
    var statusSel = field('Status', 'select');
    ['scheduled', 'checked_in', 'completed', 'absent'].forEach(function (s) { U.el('option', s.replace('_', ' '), statusSel).value = s; });
    var saveBtn = U.el('button', 'Save roster', form, 'btn btn--primary'); saveBtn.type = 'submit';
    var editingId = null;

    var listCard = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Duty Rosters', listCard);
    var table = U.el('table', null, listCard, 'dash__table');

    function load() {
      Promise.all([
        U.request('GET', '/staff/profiles'),
        U.request('GET', '/transport/buses'),
        U.request('GET', '/transport/routes'),
        U.request('GET', '/staff/rosters')
      ]).then(function (res) {
        U.clear(staffSel); U.clear(busSel); U.clear(routeSel);
        (res[0].items || []).forEach(function (s) { U.el('option', s.firstName + ' ' + s.lastName + ' (' + s.role + ')', staffSel).value = s.userId; });
        U.el('option', 'None', busSel).value = '';
        (res[1].items || []).forEach(function (b) { U.el('option', b.name, busSel).value = b.id; });
        U.el('option', 'None', routeSel).value = '';
        (res[2].items || []).forEach(function (r) { U.el('option', r.name, routeSel).value = r.id; });

        var rosters = res[3].items || [];
        U.clear(table);
        var h = U.el('tr', null, table);
        ['Date', 'Shift', 'Hours', 'Staff', 'Role', 'Bus', 'Route', 'Status', 'Actions'].forEach(function (c) { U.el('th', c, h); });
        if (!rosters.length) U.el('td', 'No duty rosters created yet.', U.el('tr', null, table));
        rosters.forEach(function (r) {
          var tr = U.el('tr', null, table);
          [r.date, r.shift.replace('_', ' '), r.startTime + '-' + r.endTime, r.staffName, r.role, r.busName, r.routeName].forEach(function (v) { U.el('td', v, tr); });
          var stTd = U.el('td', null, tr); stTd.appendChild(U.badge(r.status.replace('_', ' '), U.statusVariant(r.status)));
          var aTd = U.el('td', null, tr);
          var btns = U.el('div', null, aTd, 'btn-row');
          btns.appendChild(U.btn('Edit', function () {
            editingId = r.id;
            staffSel.value = r.staffId; dateIn.value = r.date; shiftSel.value = r.shift;
            startIn.value = r.startTime; endIn.value = r.endTime;
            busSel.value = r.busId || ''; routeSel.value = r.routeId || ''; statusSel.value = r.status;
          }));
          btns.appendChild(U.btn('Delete', function () {
            U.request('DELETE', '/staff/rosters/' + r.id).then(function () {
              U.toast('Roster deleted.', 'ok'); load();
            }).catch(function (e) { U.toast(e.message, 'danger'); });
          }, 'danger'));
        });
      });
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var body = {
        staffId: staffSel.value, date: dateIn.value, shift: shiftSel.value,
        startTime: startIn.value, endTime: endIn.value,
        busId: busSel.value, routeId: routeSel.value, status: statusSel.value
      };
      var path = '/staff/rosters' + (editingId ? '/' + editingId : '');
      U.request(editingId ? 'PUT' : 'POST', path, body).then(function () {
        editingId = null;
        U.toast('Roster saved.', 'ok');
        load();
      }).catch(function (err) { U.toast(err.message, 'danger'); });
    });
    load();
  }

  /* 6. Announcements & Alerts Publisher */
  function renderAnnouncements(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var edCard = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Send Alert or Announcement', edCard);
    var form = U.el('form', null, edCard, 'dash__form dash__form--grid');
    var tLbl = U.el('label', 'Type', form);
    var typeSel = U.el('select', null, tLbl, 'form-input');
    [['announcement', 'Announcement'], ['delay', 'Bus Delay'], ['cancellation', 'Cancellation'], ['route_change', 'Route Change'], ['general', 'General Alert']].forEach(function (o) {
      U.el('option', o[1], typeSel).value = o[0];
    });
    var sLbl = U.el('label', 'Severity', form);
    var sevSel = U.el('select', null, sLbl, 'form-input');
    ['info', 'warning', 'critical'].forEach(function (s) { U.el('option', s, sevSel).value = s; });
    var rLbl = U.el('label', 'Target Route (optional)', form);
    var routeSel = U.el('select', null, rLbl, 'form-input');
    U.el('option', 'All users / campus-wide', routeSel).value = '';
    var titleLbl = U.el('label', 'Title', form); titleLbl.className = 'full-span';
    var titleIn = U.el('input', null, titleLbl, 'form-input'); titleIn.required = true;
    var msgLbl = U.el('label', 'Message', form); msgLbl.className = 'full-span';
    var msgIn = U.el('textarea', null, msgLbl, 'form-input'); msgIn.rows = 3; msgIn.required = true;
    var pushLbl = U.el('label', null, form, 'dash__check');
    var pushCb = document.createElement('input'); pushCb.type = 'checkbox'; pushCb.checked = true;
    pushLbl.appendChild(pushCb); pushLbl.appendChild(document.createTextNode('Also send push via FCM'));
    var submit = U.el('button', 'Publish alert', form, 'btn btn--primary'); submit.type = 'submit';

    var listCard = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Published Announcements', listCard);
    var list = U.el('div', null, listCard, 'notif-list');

    function load() {
      Promise.all([U.request('GET', '/routes'), U.request('GET', '/notifications/announcements')])
        .then(function (res) {
          U.clear(routeSel);
          U.el('option', 'All users / campus-wide', routeSel).value = '';
          (res[0].items || []).forEach(function (r) { U.el('option', r.name, routeSel).value = r.id; });
          U.clear(list);
          var items = res[1].items || [];
          if (!items.length) U.el('p', 'No announcements yet.', list, 'muted');
          items.forEach(function (a) {
            var item = U.el('div', null, list, 'notif-item');
            var b = U.el('div', null, item);
            var meta = U.el('div', null, b, 'notif-item__meta');
            meta.appendChild(U.badge(a.severity || 'info', U.statusVariant(a.severity || 'info')));
            if (a.routeName) meta.appendChild(U.badge(a.routeName));
            U.el('span', new Date(a.createdAt).toLocaleString(), meta);
            U.el('h3', a.title, b, 'notif-item__title');
            U.el('p', a.message, b, 'notif-item__body');
            item.appendChild(U.btn('Delete', function () {
              U.request('DELETE', '/notifications/' + a.id).then(load).catch(function (e) { U.toast(e.message, 'danger'); });
            }, 'danger'));
          });
        });
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      U.request('POST', '/notifications/send', {
        type: typeSel.value, severity: sevSel.value, routeId: routeSel.value || undefined,
        audience: routeSel.value ? 'route' : 'all',
        title: titleIn.value.trim(), message: msgIn.value.trim(), sendPush: pushCb.checked
      }).then(function () {
        titleIn.value = ''; msgIn.value = '';
        U.toast('Alert published!', 'ok');
        load();
      }).catch(function (err) { U.toast(err.message, 'danger'); });
    });

    load();
  }

  /* 7. Transport Analytics with Chart.js */
  function renderAnalytics(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    destroyCharts();
    U.clear(root);

    var filterCard = U.el('section', null, root, 'dash__card dash__card--wide');
    var bar = U.el('div', null, filterCard, 'toolbar');
    var fromLbl = U.el('label', 'From', bar);
    var fromIn = U.el('input', null, fromLbl, 'form-input'); fromIn.type = 'date';
    var toLbl = U.el('label', 'To', bar);
    var toIn = U.el('input', null, toLbl, 'form-input'); toIn.type = 'date';
    var routeLbl = U.el('label', 'Route', bar);
    var routeSel = U.el('select', null, routeLbl, 'form-input');
    U.el('option', 'All routes', routeSel).value = '';
    bar.appendChild(U.btn('Apply filters', load, 'primary'));

    var kpiWrap = U.el('div', null, root, 'kpi-grid');
    var chartGrid = U.el('div', null, root, 'chart-grid');

    function chartCard(title, id) {
      var c = U.el('section', null, chartGrid, 'dash__card');
      U.el('h2', title, c);
      var box = U.el('div', null, c, 'chart-box');
      var canvas = document.createElement('canvas');
      canvas.id = id;
      box.appendChild(canvas);
      return canvas;
    }

    var cDemand = chartCard('Route Demand (Bookings & Subscribers)', 'ch-demand');
    var cOcc = chartCard('Occupancy % by Route', 'ch-occ');
    var cTrend = chartCard('Utilization Trend Over Time', 'ch-trend');
    var cPeak = chartCard('Peak Departure Hours', 'ch-peak');
    var cFleet = chartCard('Fleet Breakdown', 'ch-fleet');

    var busCard = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Bus Utilization', busCard);
    var busTable = U.el('table', null, busCard, 'dash__table');

    function load() {
      var qs = [];
      if (fromIn.value) qs.push('from=' + encodeURIComponent(fromIn.value));
      if (toIn.value) qs.push('to=' + encodeURIComponent(toIn.value));
      if (routeSel.value) qs.push('routeId=' + encodeURIComponent(routeSel.value));
      var query = qs.length ? '?' + qs.join('&') : '';

      U.request('GET', '/analytics/overview' + query).then(function (data) {
        if (routeSel.options.length === 1) {
          (data.routes || []).forEach(function (r) { U.el('option', r.name, routeSel).value = r.id; });
        }
        U.clear(kpiWrap);
        var s = data.summary;
        makeKpi(kpiWrap, 'Total Trips', s.totalTrips, s.cancelledTrips + ' cancelled', 'primary');
        makeKpi(kpiWrap, 'Active Bookings', s.totalBookings, s.cancelledBookings + ' cancelled', 'ok');
        makeKpi(kpiWrap, 'Avg Occupancy', s.avgOccupancyPct + '%', 'Across scheduled capacity', 'primary');
        makeKpi(kpiWrap, 'Delayed Trips', s.delayedTrips, 'Recorded delays', s.delayedTrips ? 'warn' : 'ok');
        makeKpi(kpiWrap, 'Route Subscribers', s.totalSubscribers, 'Alert subscribers', 'primary');

        destroyCharts();
        if (window.Chart) {
          charts.demand = new window.Chart(cDemand, {
            type: 'bar',
            data: {
              labels: data.routeDemand.map(function (r) { return r.routeName; }),
              datasets: [
                { label: 'Bookings', data: data.routeDemand.map(function (r) { return r.booked; }), backgroundColor: '#0066d6' },
                { label: 'Subscribers', data: data.routeDemand.map(function (r) { return r.subscribers; }), backgroundColor: '#34c759' }
              ]
            },
            options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true } } }
          });

          charts.occ = new window.Chart(cOcc, {
            type: 'bar',
            data: {
              labels: data.routeDemand.map(function (r) { return r.routeName; }),
              datasets: [{
                label: 'Occupancy %',
                data: data.routeDemand.map(function (r) { return r.occupancyPct; }),
                backgroundColor: data.routeDemand.map(function (r) { return r.color || '#5856d6'; })
              }]
            },
            options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true, max: 100 } } }
          });

          charts.trend = new window.Chart(cTrend, {
            type: 'line',
            data: {
              labels: data.utilizationTrend.map(function (d) { return d.date; }),
              datasets: [
                { label: 'Bookings', data: data.utilizationTrend.map(function (d) { return d.booked; }), borderColor: '#0066d6', backgroundColor: 'rgba(0,102,214,.12)', fill: true, tension: 0.3 },
                { label: 'Occupancy %', data: data.utilizationTrend.map(function (d) { return d.occupancyPct; }), borderColor: '#ff9500', tension: 0.3 }
              ]
            },
            options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true } } }
          });

          charts.peak = new window.Chart(cPeak, {
            type: 'bar',
            data: {
              labels: data.peakHours.map(function (p) { return p.hour; }),
              datasets: [{ label: 'Bookings by departure hour', data: data.peakHours.map(function (p) { return p.bookings; }), backgroundColor: '#5856d6' }]
            },
            options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true } } }
          });

          charts.fleet = new window.Chart(cFleet, {
            type: 'doughnut',
            data: {
              labels: ['Student fleet', 'Faculty fleet', 'Female-only buses'],
              datasets: [{ data: [data.fleet.student, data.fleet.faculty, data.fleet.femaleOnly], backgroundColor: ['#0066d6', '#34c759', '#af52de'] }]
            },
            options: { responsive: true, maintainAspectRatio: false }
          });
        } else {
          U.el('p', 'Chart.js failed to load (offline). Showing tabular data below.', busCard, 'alert-banner alert-banner--warn');
        }

        U.clear(busTable);
        var h = U.el('tr', null, busTable);
        ['Bus', 'Fleet', 'Trips', 'Bookings', 'Capacity', 'Utilization'].forEach(function (c) { U.el('th', c, h); });
        data.busUtilization.forEach(function (b) {
          var tr = U.el('tr', null, busTable);
          [b.busName, b.fleet, String(b.trips), String(b.booked), String(b.capacity)].forEach(function (v) { U.el('td', v, tr); });
          var uTd = U.el('td', null, tr);
          uTd.appendChild(progressBar(b.utilizationPct));
          U.el('span', b.utilizationPct + '%', uTd, 'muted');
        });
      }).catch(function (err) { U.toast(err.message, 'danger'); });
    }
    load();
  }

  /* 8. Reports & Export (PDF and Excel .xlsx) */
  function renderReports(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var card = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Reports & Export (PDF & Excel)', card);
    var bar = U.el('div', null, card, 'toolbar');

    var typeLbl = U.el('label', 'Report type', bar);
    var typeSel = U.el('select', null, typeLbl, 'form-input');
    [
      ['ridership', 'Ridership'],
      ['rosters', 'Duty Rosters'],
      ['bookings', 'Bookings'],
      ['delays', 'Delays & Cancellations'],
      ['fleet_summary', 'Fleet Summary']
    ].forEach(function (o) { U.el('option', o[1], typeSel).value = o[0]; });

    var fromLbl = U.el('label', 'From', bar);
    var fromIn = U.el('input', null, fromLbl, 'form-input'); fromIn.type = 'date';
    var toLbl = U.el('label', 'To', bar);
    var toIn = U.el('input', null, toLbl, 'form-input'); toIn.type = 'date';
    var routeLbl = U.el('label', 'Route', bar);
    var routeSel = U.el('select', null, routeLbl, 'form-input');
    U.el('option', 'All routes', routeSel).value = '';

    function qs(extra) {
      var p = ['type=' + encodeURIComponent(typeSel.value)];
      if (fromIn.value) p.push('from=' + encodeURIComponent(fromIn.value));
      if (toIn.value) p.push('to=' + encodeURIComponent(toIn.value));
      if (routeSel.value) p.push('routeId=' + encodeURIComponent(routeSel.value));
      if (extra) p.push(extra);
      return '?' + p.join('&');
    }

    bar.appendChild(U.btn('Preview', preview));
    bar.appendChild(U.btn('Export PDF', function () {
      U.download('/reports/export' + qs('format=pdf'), 'uniride-' + typeSel.value + '.pdf')
        .then(function (n) { U.toast('Downloaded ' + n, 'ok'); })
        .catch(function (e) { U.toast(e.message, 'danger'); });
    }, 'primary'));
    bar.appendChild(U.btn('Export Excel (.xlsx)', function () {
      U.download('/reports/export' + qs('format=xlsx'), 'uniride-' + typeSel.value + '.xlsx')
        .then(function (n) { U.toast('Downloaded ' + n, 'ok'); })
        .catch(function (e) { U.toast(e.message, 'danger'); });
    }, 'primary'));

    var previewCard = U.el('section', null, root, 'dash__card dash__card--wide');
    var pTitle = U.el('h2', 'Preview', previewCard);
    var pSum = U.el('p', '', previewCard, 'muted');
    var table = U.el('table', null, previewCard, 'dash__table');

    function preview() {
      U.request('GET', '/reports/preview' + qs()).then(function (data) {
        pTitle.textContent = data.title;
        pSum.textContent = Object.entries(data.summary || {}).map(function (e) { return e[0] + ': ' + e[1]; }).join(' · ');
        U.clear(table);
        var h = U.el('tr', null, table);
        data.columns.forEach(function (c) { U.el('th', c.label, h); });
        if (!data.rows.length) U.el('td', 'No records match these filters.', U.el('tr', null, table));
        data.rows.forEach(function (r) {
          var tr = U.el('tr', null, table);
          data.columns.forEach(function (c) { U.el('td', String(r[c.key] ?? '-'), tr); });
        });
      }).catch(function (e) { U.toast(e.message, 'danger'); });
    }

    U.request('GET', '/routes').then(function (d) {
      (d.items || []).forEach(function (r) { U.el('option', r.name, routeSel).value = r.id; });
    }).then(preview);
  }

  window.UniRideTransport = {
    renderOfficerOverview: renderOfficerOverview,
    renderRoutes: renderRoutes,
    renderTrips: renderTrips,
    renderCrew: renderCrew,
    renderRosters: renderRosters,
    renderAnnouncements: renderAnnouncements,
    renderAnalytics: renderAnalytics,
    renderReports: renderReports
  };

  document.addEventListener('uniride:ready', function (e) {
    var u = e.detail;
    if (u && (u.role === 'transport_officer' || u.role === 'admin') && document.getElementById('officer-overview-root')) {
      renderOfficerOverview('officer-overview-root');
    }
  });

  document.addEventListener('uniride:view', function (e) {
    if (e.detail === 'Overview' && document.getElementById('officer-overview-root')) {
      var u = window.UniRideUser;
      if (u && (u.role === 'transport_officer' || u.role === 'admin')) renderOfficerOverview('officer-overview-root');
    }
    if (e.detail === 'Routes & Stops') renderRoutes('routes-root');
    if (e.detail === 'Trips & Schedules') renderTrips('trips-root');
    if (e.detail === 'Drivers & Helpers') renderCrew('crew-root');
    if (e.detail === 'Duty Rosters') renderRosters('rosters-root');
    if (e.detail === 'Announcements') renderAnnouncements('announcements-root');
    if (e.detail === 'Analytics') renderAnalytics('analytics-root');
    if (e.detail === 'Reports') renderReports('reports-root');
  });
})();
