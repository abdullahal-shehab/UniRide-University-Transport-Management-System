/* Helpers shared by the dashboard screens */
window.UniRide = (function () {
  'use strict';

  var HOST = 'http://localhost:3001';
  var API = HOST + '/api/v1';

  function token() {
    try { return sessionStorage.getItem('uniride_token') || localStorage.getItem('uniride_token'); } catch (e) { return null; }
  }
  function request(method, path, body) {
    return fetch(API + path, {
      method: method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
      body: body ? JSON.stringify(body) : undefined
    }).then(function (res) {
      if (res.status === 401) window.location.replace('../login.html');
      return res;
    });
  }
  function api(method, path, body) {
    return request(method, path, body).then(function (res) {
      return res.json().then(function (json) {
        if (!res.ok) throw new Error(json.message);
        return json;
      });
    });
  }
  function download(path, name) {
    return request('GET', path).then(function (res) {
      if (!res.ok) return res.json().then(function (json) { throw new Error(json.message); });
      return res.blob().then(function (blob) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
      });
    });
  }

  // textContent keeps user-entered text from being run as HTML
  function el(tag, text, parent, className) {
    var node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    if (parent) parent.appendChild(node);
    return node;
  }
  function button(text, parent, click) {
    var b = el('button', text, parent, 'btn btn--outline');
    b.type = 'button';
    b.addEventListener('click', click);
    return b;
  }
  function card(parent, title) {
    var section = el('section', undefined, parent, 'dash__card dash__card--wide');
    if (title) el('h2', title, section);
    return section;
  }
  function table(parent, heads, rows, fill) {
    var t = el('table', undefined, parent, 'dash__table');
    var head = el('tr', undefined, t);
    heads.forEach(function (h) { el('th', h, head); });
    rows.forEach(function (row) { fill(row, el('tr', undefined, t)); });
    if (!rows.length) el('td', 'Nothing here yet.', el('tr', undefined, t));
    return t;
  }

  var loaded = {};
  function load(src, css) {
    if (css && !loaded[css]) {
      var link = el('link', undefined, document.head);
      link.rel = 'stylesheet';
      link.href = HOST + css;
      loaded[css] = true;
    }
    if (!loaded[src]) {
      loaded[src] = new Promise(function (resolve, reject) {
        var s = el('script', undefined, document.head);
        s.onload = resolve;
        s.onerror = function () { delete loaded[src]; reject(new Error('Could not load the library.')); };
        s.src = HOST + src;
      });
    }
    return loaded[src];
  }

  /* Live map. Returns a function that stops the refresh. */
  function liveMap(parent) {
    var box = card(parent, 'Live buses');
    var note = el('p', 'Loading map…', box);
    var holder = el('div', undefined, box, 'map');
    var list = el('div', undefined, box);
    var timer = null;
    var stopped = false;
    load('/vendor/leaflet/leaflet.js', '/vendor/leaflet/leaflet.css').then(function () {
      if (stopped) return;
      var L = window.L;
      var map = L.map(holder).setView([23.78, 90.4], 12);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap contributors' }).addTo(map);
      var buses = L.layerGroup().addTo(map);
      var fitted = false;
      function refresh() {
        api('GET', '/tracking').then(function (json) {
          if (stopped) return;
          buses.clearLayers();
          note.textContent = json.items.length ? 'Updated ' + new Date().toLocaleTimeString() : 'No bus is sharing its position right now.';
          list.textContent = '';
          json.items.forEach(function (b) {
            var text = b.bus + ' on ' + b.route + ': about ' + b.etaMinutes + ' min to ' + b.to + (b.delayMinutes ? ' (delayed ' + b.delayMinutes + ' min)' : '');
            el('p', text, list);
            L.circleMarker([b.lat, b.lng], { radius: 9, color: '#0066d6', fillOpacity: 0.9 }).bindTooltip(el('span', text)).addTo(buses);
            if (!fitted) { map.setView([b.lat, b.lng], 14); fitted = true; }
          });
        }).catch(function (e) { note.textContent = e.message; });
      }
      refresh();
      timer = setInterval(refresh, 5000);
    }).catch(function (e) { note.textContent = e.message; });
    return function () { stopped = true; clearInterval(timer); };
  }

  return { api: api, download: download, el: el, button: button, card: card, table: table, load: load, liveMap: liveMap };
})();
