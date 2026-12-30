/* Seat booking screens for students and faculty */
(function () {
  'use strict';

  var API = (window.UniRide && window.UniRide.API) || 'http://localhost:3001/api/v1';
  var $ = function (id) { return document.getElementById(id); };

  function token() {
    try { return sessionStorage.getItem('uniride_token') || localStorage.getItem('uniride_token'); } catch (e) { return null; }
  }
  function api(method, path, body) {
    return fetch(API + path, {
      method: method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
      body: body ? JSON.stringify(body) : undefined
    }).then(function (res) {
      if (res.status === 401) window.location.replace('../login.html');
      return res.json().then(function (json) {
        if (!res.ok) throw new Error(json.message);
        return json;
      });
    });
  }
  // textContent keeps names from being run as HTML
  function el(tag, text, parent) {
    var node = document.createElement(tag);
    node.textContent = text;
    parent.appendChild(node);
    return node;
  }
  function button(text, parent, click) {
    var b = el('button', text, parent);
    b.type = 'button';
    b.className = 'btn btn--outline';
    b.addEventListener('click', click);
    return b;
  }
  function table(id, heads, rows, fill) {
    var t = $(id);
    t.textContent = '';
    var head = el('tr', '', t);
    heads.forEach(function (h) { el('th', h, head); });
    rows.forEach(function (row) { fill(row, el('tr', '', t)); });
    if (!rows.length) el('td', 'Nothing here yet.', el('tr', '', t));
  }

  function loadTrips() {
    return api('GET', '/trips').then(function (json) {
      table('trip-table', ['Date', 'Time', 'Route', 'Bus', 'Free seats', 'Status', ''], json.items, function (trip, tr) {
        var stLabel = trip.status === 'delayed' ? 'delayed (+' + (trip.delayMinutes || 0) + 'm)' : (trip.status || 'scheduled');
        [trip.date, trip.time, trip.route, trip.bus, String(trip.free), stLabel].forEach(function (value) { el('td', value, tr); });
        button(trip.mySeat ? 'Your seat: ' + trip.mySeat : 'Choose seat', el('td', '', tr), function () {
          $('book-msg').textContent = '';
          loadSeats(trip.id).catch(function (e) { $('book-msg').textContent = e.message; });
        });
      });
    });
  }

  function loadSeats(tripId) {
    return api('GET', '/trips/' + encodeURIComponent(tripId) + '/seats').then(function (json) {
      var trip = json.trip;
      var hasSeat = json.seats.some(function (s) { return s.state === 'mine'; });
      $('seat-panel').hidden = false;
      $('seat-title').textContent = trip.route + ', ' + trip.date + ' at ' + trip.time;
      $('seat-info').textContent = trip.bus + ' · Stops: ' + trip.stops.join(' → ');
      var grid = $('seat-grid');
      grid.textContent = '';
      json.seats.forEach(function (s) {
        var b = el('button', String(s.seat), grid);
        b.type = 'button';
        b.dataset.state = s.state;
        b.disabled = s.state !== 'free' || hasSeat;
        b.setAttribute('aria-label', 'Seat ' + s.seat + ', ' + s.state);
        b.addEventListener('click', function () { book(tripId, s.seat); });
      });
      $('seat-panel').scrollIntoView({ block: 'nearest' });
    });
  }

  function book(tripId, seat) {
    if (!window.confirm('Book seat ' + seat + '?')) return;
    var message = 'Seat ' + seat + ' booked.';
    api('POST', '/trips/' + encodeURIComponent(tripId) + '/bookings', { seat: seat })
      .catch(function (e) { message = e.message; })
      .then(function () { return Promise.all([loadTrips(), loadSeats(tripId)]); })
      .then(function () { $('book-msg').textContent = message; })
      .catch(function (e) { $('book-msg').textContent = e.message; });
  }

  function loadMine() {
    return api('GET', '/bookings').then(function (json) {
      table('mine-table', ['Date', 'Time', 'Route', 'Bus', 'Seat', 'Status', ''], json.items, function (row, tr) {
        [row.date, row.time, row.route, row.bus, String(row.seat), row.state].forEach(function (value) { el('td', value, tr); });
        var cell = el('td', '', tr);
        if (row.state !== 'booked') return;
        button('Cancel', cell, function () {
          if (!window.confirm('Cancel this booking?')) return;
          api('POST', '/bookings/' + encodeURIComponent(row.id) + '/cancel')
            .then(function (res) { return loadMine().then(function () { $('mine-msg').textContent = res.message; }); })
            .catch(function (e) { $('mine-msg').textContent = e.message; });
        });
      });
    });
  }

  document.addEventListener('uniride:view', function (e) {
    var load = { 'Book a Seat': [loadTrips, 'book-msg'], 'My Bookings': [loadMine, 'mine-msg'] }[e.detail];
    if (!load) return;
    $('seat-panel').hidden = true;
    $(load[1]).textContent = '';
    var retryLoad = function () {
      $(load[1]).textContent = '';
      load[0]().catch(function (err) {
        if (window.UniRide && window.UniRide.showError) {
          window.UniRide.showError($(load[1]), err.message, retryLoad);
        } else {
          $(load[1]).textContent = err.message;
        }
      });
    };
    retryLoad();
  });
})();
