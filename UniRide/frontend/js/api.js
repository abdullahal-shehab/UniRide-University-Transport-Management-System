/* Shared UniRide API, DOM, Toast, Retry, and Map helpers.
   Zero admin keys in the frontend; all OSRM routing calls go through the cached backend API. */
(function () {
  'use strict';

  function resolveApiBase() {
    if (window.UNIRIDE_API_BASE_URL) return String(window.UNIRIDE_API_BASE_URL).replace(/\/$/, '');
    var meta = document.querySelector('meta[name="uniride-api-base"]');
    if (meta && meta.content) return meta.content.replace(/\/$/, '');
    // When served from the hosted backend/Electron origin (not the port-3000 static dev server), use same origin
    if (window.location && /^https?:/.test(window.location.protocol) && window.location.port !== '3000') {
      return window.location.origin + '/api/v1';
    }
    return 'http://localhost:3001/api/v1';
  }

  var API = resolveApiBase();

  function read(key) {
    try { return sessionStorage.getItem(key) || localStorage.getItem(key); } catch (e) { return null; }
  }
  function token() { return read('uniride_token'); }
  function user() {
    try { return JSON.parse(read('uniride_user') || 'null'); } catch (e) { return null; }
  }
  function signOut() {
    ['uniride_token', 'uniride_user'].forEach(function (k) {
      try { sessionStorage.removeItem(k); localStorage.removeItem(k); } catch (e) { /* ignore */ }
    });
    window.location.replace('../login.html');
  }

  function friendlyError(err, status) {
    if (err && err.name === 'AbortError') return 'The request timed out. Please try again.';
    if (err && err.message === 'Failed to fetch') return 'Cannot reach the UniRide server. Check your connection and try again.';
    if (status === 429) return (err && err.message) || 'Too many requests. Please wait a moment and retry.';
    if (status >= 500) return (err && err.message) || 'Server error. Please retry in a moment.';
    return (err && err.message) || 'Something went wrong. Please try again.';
  }

  function request(method, path, body, opts) {
    opts = opts || {};
    var headers = { Authorization: 'Bearer ' + (token() || '') };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, opts.timeoutMs || 15000) : null;

    return fetch(API + path, {
      method: method,
      headers: headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      if (res.status === 401) {
        signOut();
        throw new Error('Session expired. Please sign in again.');
      }
      return res.json().catch(function () { return {}; }).then(function (json) {
        if (!res.ok) {
          var error = new Error(friendlyError({ message: json.message }, res.status));
          error.status = res.status;
          throw error;
        }
        return json;
      });
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw new Error(friendlyError(err));
    });
  }

  function download(path, fallbackName) {
    return fetch(API + path, {
      headers: { Authorization: 'Bearer ' + (token() || '') }
    }).then(function (res) {
      if (res.status === 401) { signOut(); throw new Error('Session expired.'); }
      if (!res.ok) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          throw new Error(friendlyError({ message: j.message }, res.status));
        });
      }
      var disp = res.headers.get('Content-Disposition') || '';
      var match = disp.match(/filename="([^"]+)"/);
      var name = (match && match[1]) || fallbackName || 'uniride-export';
      return res.blob().then(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        return name;
      });
    }, function (err) {
      throw new Error(friendlyError(err));
    });
  }

  function el(tag, text, parent, className) {
    var node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    if (className) node.className = className;
    if (parent) parent.appendChild(node);
    return node;
  }

  function clear(node) {
    if (node) node.textContent = '';
    return node;
  }

  function btn(label, onClick, variant) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn--sm ' + (variant ? 'btn--' + variant : 'btn--outline');
    b.textContent = label;
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  function badge(text, variant) {
    var span = document.createElement('span');
    span.className = 'badge' + (variant ? ' badge--' + variant : '');
    span.textContent = String(text);
    return span;
  }

  function statusVariant(status) {
    var map = {
      active: 'ok', valid: 'ok', completed: 'ok', boarded: 'ok', scheduled: 'primary',
      in_progress: 'primary', checked_in: 'primary', available: 'ok', on_duty: 'primary',
      delayed: 'warn', expiring_soon: 'warn', warning: 'warn', pending: 'warn', on_leave: 'warn',
      cancelled: 'danger', expired: 'danger', critical: 'danger', absent: 'danger', revoked: 'danger',
      reschedule: 'warn', delay: 'warn', cancellation: 'danger', route_change: 'purple', announcement: 'primary'
    };
    return map[String(status || '').toLowerCase()] || '';
  }

  var toastTimer;
  function toast(message, variant, onRetry) {
    var existing = document.getElementById('uniride-toast');
    if (existing) existing.remove();
    var div = el('div', null, document.body, 'toast' + (variant ? ' toast--' + variant : ''));
    div.id = 'uniride-toast';
    div.setAttribute('role', 'status');
    el('span', message, div);
    if (typeof onRetry === 'function') {
      var retryBtn = btn('Retry', function () { div.remove(); onRetry(); }, 'outline');
      retryBtn.classList.add('toast__retry');
      div.appendChild(retryBtn);
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { if (div.parentNode) div.remove(); }, onRetry ? 7000 : 3400);
  }

  function showError(container, message, onRetry) {
    if (!container) return;
    clear(container);
    var box = el('div', null, container, 'alert-banner alert-banner--danger error-retry');
    box.setAttribute('role', 'alert');
    el('span', message || 'Failed to load data.', box);
    if (typeof onRetry === 'function') {
      box.appendChild(btn('Retry', onRetry));
    }
    return box;
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    var R = 6371;
    var rad = function (d) { return (d * Math.PI) / 180; };
    var dLat = rad(lat2 - lat1);
    var dLng = rad(lng2 - lng1);
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function initMap(container, opts) {
    opts = opts || {};
    var node = typeof container === 'string' ? document.getElementById(container) : container;
    if (!node) return null;
    if (!window.L) {
      clear(node);
      el('div', 'Interactive map requires Leaflet (check your internet connection). Coordinates remain editable below.', node, 'map-fallback');
      return null;
    }
    var center = opts.center || [23.8103, 90.4125];
    var map = window.L.map(node).setView(center, opts.zoom || 12);
    window.L.tileLayer(opts.tileUrl || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      maxZoom: 19
    }).addTo(map);
    setTimeout(function () { map.invalidateSize(); }, 180);
    return map;
  }

  function stopColor(type) {
    if (type === 'pickup') return '#16a34a';
    if (type === 'dropoff') return '#dc2626';
    return '#0066d6';
  }

  // Draws route stops and fetches road-snapped polyline through the CACHED backend OSRM endpoint
  function drawRoute(map, route, layerGroup) {
    if (!map || !window.L || !route || !Array.isArray(route.stops) || !route.stops.length) return null;
    var group = layerGroup || window.L.layerGroup().addTo(map);
    var color = route.color || '#0066d6';
    var coords = route.stops.map(function (s) { return [Number(s.lat), Number(s.lng)]; });

    // Immediate straight-line fallback while backend returns cached OSRM geometry
    var poly = window.L.polyline(coords, { color: color, weight: 4, opacity: 0.8 }).addTo(group);

    if (route.id && coords.length >= 2) {
      request('GET', '/routing/route/' + encodeURIComponent(route.id))
        .then(function (data) {
          if (data && Array.isArray(data.coordinates) && data.coordinates.length >= 2) {
            poly.setLatLngs(data.coordinates);
          }
        })
        .catch(function () { /* keep straight-line fallback silently */ });
    }

    route.stops.forEach(function (s, idx) {
      var marker = window.L.circleMarker([Number(s.lat), Number(s.lng)], {
        radius: 7,
        color: '#fff',
        weight: 2,
        fillColor: stopColor(s.type),
        fillOpacity: 1
      }).addTo(group);
      var label = (idx + 1) + '. ' + s.name + ' (' + (s.type || 'both') + ')' +
        (s.offsetMin ? ' · +' + s.offsetMin + 'm' : '') +
        (s.landmark ? ' · ' + s.landmark : '');
      marker.bindPopup(label);
    });
    return { group: group, bounds: window.L.latLngBounds(coords) };
  }

  function showModal(title, renderBody) {
    var backdrop = el('div', null, document.body, 'dash-modal-backdrop');
    var modal = el('div', null, backdrop, 'dash-modal');
    var head = el('div', null, modal, 'dash__top');
    head.style.marginBottom = '12px';
    el('h2', title, head);
    var close = btn('Close', function () { backdrop.remove(); });
    head.appendChild(close);
    var body = el('div', null, modal);
    renderBody(body, function () { backdrop.remove(); });
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) backdrop.remove(); });
    return backdrop;
  }

  window.UniRide = {
    API: API,
    token: token,
    user: user,
    signOut: signOut,
    request: request,
    download: download,
    el: el,
    clear: clear,
    btn: btn,
    badge: badge,
    statusVariant: statusVariant,
    toast: toast,
    showError: showError,
    haversineKm: haversineKm,
    initMap: initMap,
    drawRoute: drawRoute,
    stopColor: stopColor,
    showModal: showModal
  };
})();
