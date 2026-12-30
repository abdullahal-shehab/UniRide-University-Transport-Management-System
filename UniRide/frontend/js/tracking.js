/* Live Bus Tracking module (Leaflet + API polling / Firebase RTDB ready + ETA) */
(function () {
  'use strict';
  var U = window.UniRide;
  if (!U) return;

  var map = null;
  var routeLayer = null;
  var busMarkers = {};
  var pollTimer = null;
  var selectedBusId = null;
  var routesCache = [];
  var simTimer = null;

  function renderInto(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var headerCard = U.el('section', null, root, 'dash__card dash__card--wide');
    var bar = U.el('div', null, headerCard, 'toolbar');

    var routeLabel = U.el('label', 'Filter by route', bar);
    var routeSelect = U.el('select', null, routeLabel, 'form-input');
    U.el('option', 'All routes', routeSelect).value = '';

    var statusPill = U.el('span', 'Connecting…', bar, 'badge');
    var refreshBtn = U.btn('Refresh now', function () { refresh(); });
    bar.appendChild(refreshBtn);

    var mapDiv = U.el('div', null, headerCard, 'map-box map-box--tall');
    mapDiv.id = containerId + '-map';

    var listCard = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Active buses & ETA', listCard);
    var busGrid = U.el('div', null, listCard, 'live-bus-grid');

    var etaCard = U.el('section', null, root, 'dash__card dash__card--wide');
    etaCard.hidden = true;
    var etaTitle = U.el('h2', 'Stop-by-stop ETA', etaCard);
    var etaTable = U.el('table', null, etaCard, 'dash__table');

    map = U.initMap(mapDiv);
    routeLayer = map && window.L ? window.L.layerGroup().addTo(map) : null;
    busMarkers = {};

    function drawRoutes(filterId) {
      if (!routeLayer || !map) return;
      routeLayer.clearLayers();
      var allBounds = [];
      routesCache
        .filter(function (r) { return !filterId || r.id === filterId; })
        .forEach(function (r) {
          var res = U.drawRoute(map, r, routeLayer);
          if (res && res.bounds) allBounds.push(res.bounds);
        });
      if (allBounds.length && !selectedBusId) {
        var combined = allBounds[0];
        allBounds.slice(1).forEach(function (b) { combined.extend(b); });
        map.fitBounds(combined, { padding: [28, 28], maxZoom: 14 });
      }
    }

    function showEtaPanel(bus) {
      if (!bus || !bus.stopEtas || !bus.stopEtas.length) {
        etaCard.hidden = true;
        return;
      }
      etaCard.hidden = false;
      etaTitle.textContent = bus.busName + (bus.routeName ? ' — ' + bus.routeName : '') + ' · ETA per stop';
      U.clear(etaTable);
      var head = U.el('tr', null, etaTable);
      ['Stop', 'Type', 'Distance', 'ETA', 'Est. Arrival'].forEach(function (h) { U.el('th', h, head); });
      bus.stopEtas.forEach(function (s) {
        var tr = U.el('tr', null, etaTable);
        U.el('td', s.name, tr);
        var typeTd = U.el('td', null, tr);
        typeTd.appendChild(U.badge(s.type || 'both', s.type === 'pickup' ? 'ok' : s.type === 'dropoff' ? 'danger' : 'primary'));
        U.el('td', s.distanceKm + ' km', tr);
        U.el('td', s.etaMinutes + ' min', tr);
        U.el('td', new Date(s.estimatedArrival).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), tr);
      });
    }

    function refresh() {
      var filterId = routeSelect.value;
      return U.request('GET', '/tracking/live').then(function (data) {
        var items = (data.items || []).filter(function (b) { return !filterId || b.routeId === filterId; });
        statusPill.textContent = items.length + ' active bus' + (items.length === 1 ? '' : 'es');
        statusPill.className = 'badge ' + (items.length ? 'badge--ok' : '');

        U.clear(busGrid);
        if (!items.length) {
          U.el('p', 'No buses are currently broadcasting GPS location. Drivers or officers can share location or start a route simulation.', busGrid, 'muted');
          etaCard.hidden = true;
        }

        var seen = {};
        items.forEach(function (b) {
          seen[b.busId] = true;
          if (map && window.L) {
            var pos = [Number(b.lat), Number(b.lng)];
            var icon = window.L.divIcon({
              className: 'uniride-bus-pin',
              html: '<div style="background:' + (b.routeColor || '#0066d6') + ';color:#fff;border:2px solid #fff;border-radius:999px;padding:3px 8px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.25);">🚌 ' + b.busName.replace(/</g, '&lt;') + '</div>',
              iconSize: [70, 26],
              iconAnchor: [35, 13]
            });
            var popupText = b.busName + (b.routeName ? ' (' + b.routeName + ')' : '') +
              '\nSpeed: ' + b.speedKmh + ' km/h' +
              (b.nextStop ? '\nNext: ' + b.nextStop + ' (' + b.etaMinutes + ' min)' : '') +
              (b.delayMinutes ? '\nDelayed: +' + b.delayMinutes + ' min' : '');
            if (busMarkers[b.busId]) {
              busMarkers[b.busId].setLatLng(pos).setIcon(icon).setPopupContent(popupText);
            } else {
              busMarkers[b.busId] = window.L.marker(pos, { icon: icon }).addTo(map).bindPopup(popupText);
            }
          }

          var card = U.el('div', null, busGrid, 'live-bus-card' + (selectedBusId === b.busId ? ' is-selected' : ''));
          var head = U.el('div', null, card, 'sub-card__head');
          U.el('strong', b.busName, head);
          head.appendChild(U.badge(b.simulated ? 'Simulated' : 'Live GPS', b.simulated ? 'purple' : 'ok'));
          U.el('div', b.routeName || 'Unassigned route', card, 'muted');
          U.el('div', 'Speed: ' + b.speedKmh + ' km/h · Updated ' + new Date(b.updatedAt).toLocaleTimeString(), card, 'muted');
          if (b.nextStop) {
            U.el('div', 'Next stop: ' + b.nextStop + ' — ' + b.etaMinutes + ' min (' + b.distanceKm + ' km)', card);
          }
          if (b.delayMinutes) {
            card.appendChild(U.badge('Delayed +' + b.delayMinutes + 'm', 'warn'));
          }
          card.addEventListener('click', function () {
            selectedBusId = b.busId;
            if (map) map.setView([Number(b.lat), Number(b.lng)], 14);
            if (busMarkers[b.busId]) busMarkers[b.busId].openPopup();
            showEtaPanel(b);
            Array.prototype.forEach.call(busGrid.children, function (c) { c.classList.remove('is-selected'); });
            card.classList.add('is-selected');
          });
          if (selectedBusId === b.busId) showEtaPanel(b);
        });

        // Remove stale markers
        Object.keys(busMarkers).forEach(function (id) {
          if (!seen[id] && map) {
            map.removeLayer(busMarkers[id]);
            delete busMarkers[id];
          }
        });
      }).catch(function (err) {
        statusPill.textContent = 'Connection error';
        statusPill.className = 'badge badge--danger';
        U.showError(busGrid, err.message, refresh);
      });
    }

    routeSelect.addEventListener('change', function () {
      selectedBusId = null;
      drawRoutes(routeSelect.value);
      refresh();
    });

    U.request('GET', '/routes').then(function (data) {
      routesCache = data.items || [];
      routesCache.forEach(function (r) {
        U.el('option', r.name, routeSelect).value = r.id;
      });
      drawRoutes('');
    }).then(function () { return refresh(); });

    U.request('GET', '/tracking/config').then(function (cfg) {
      var sourceBadge = U.el('span', cfg.source === 'firebase-rtdb' ? 'Firebase RTDB' : 'Real-time API', bar, 'badge badge--primary');
      void sourceBadge;
      clearInterval(pollTimer);
      pollTimer = setInterval(function () {
        if (!document.getElementById(containerId + '-map')) {
          clearInterval(pollTimer);
          return;
        }
        refresh();
      }, cfg.pollIntervalMs || 4000);
    }).catch(function () {});
  }

  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  function startSimulation(busId, route, onTick, onDone) {
    stopSimulation();
    if (!route || !route.stops || route.stops.length < 2) {
      U.toast('Select a route with at least 2 stops to simulate.', 'warn');
      return;
    }
    var stops = route.stops;
    var seg = 0;
    var step = 0;
    var stepsPerSeg = 6;

    function pushPoint() {
      var a = stops[seg];
      var b = stops[seg + 1];
      var t = step / stepsPerSeg;
      var lat = Number(a.lat) + (Number(b.lat) - Number(a.lat)) * t;
      var lng = Number(a.lng) + (Number(b.lng) - Number(a.lng)) * t;
      U.request('POST', '/tracking/update', {
        busId: busId,
        routeId: route.id,
        lat: lat,
        lng: lng,
        speedKmh: 30,
        simulated: true,
        active: true
      }).then(function (res) {
        if (onTick) onTick(res.item);
      }).catch(function (err) {
        U.toast(err.message, 'danger');
        stopSimulation();
      });

      step += 1;
      if (step > stepsPerSeg) {
        step = 0;
        seg += 1;
        if (seg >= stops.length - 1) seg = 0;
      }
    }
    pushPoint();
    simTimer = setInterval(pushPoint, 2500);
    if (onDone) onDone(simTimer);
  }

  function stopSimulation() {
    if (simTimer) {
      clearInterval(simTimer);
      simTimer = null;
    }
  }

  window.UniRideTracking = {
    renderInto: renderInto,
    stopPolling: stopPolling,
    startSimulation: startSimulation,
    stopSimulation: stopSimulation
  };

  document.addEventListener('uniride:view', function (e) {
    if (e.detail === 'Live Tracking') {
      renderInto('live-tracking-root');
    } else {
      stopPolling();
    }
  });
})();
