/* In-app Notifications, FCM token registration & Route Subscriptions */
(function () {
  'use strict';
  var U = window.UniRide;
  if (!U) return;

  function updateSidebarBadge(count) {
    var btns = document.querySelectorAll('#dash-menu button, #admin-menu button');
    btns.forEach(function (b) {
      if (b.textContent.indexOf('Notifications') !== 0) return;
      var existing = b.querySelector('.nav-badge');
      if (existing) existing.remove();
      if (count > 0) {
        var span = document.createElement('span');
        span.className = 'nav-badge';
        span.textContent = String(count);
        b.appendChild(span);
      }
    });
  }

  function refreshUnreadBadge() {
    if (!U.token()) return;
    U.request('GET', '/notifications').then(function (data) {
      updateSidebarBadge(data.unreadCount || 0);
    }).catch(function () {});
  }

  function renderNotifications(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var topCard = U.el('section', null, root, 'dash__card dash__card--wide');
    var bar = U.el('div', null, topCard, 'dash__top');
    bar.style.marginBottom = '8px';
    var titleEl = U.el('h2', 'Alerts & Notifications', bar);
    var actions = U.el('div', null, bar, 'btn-row');
    actions.appendChild(U.btn('Mark all read', function () {
      U.request('POST', '/notifications/read-all').then(function () {
        U.toast('All notifications marked as read.', 'ok');
        renderNotifications(containerId);
      }).catch(function (e) { U.toast(e.message, 'danger'); });
    }));
    actions.appendChild(U.btn('Refresh', function () { renderNotifications(containerId); }));

    var list = U.el('div', null, topCard, 'notif-list');

    // FCM token registration card
    var fcmCard = U.el('section', null, root, 'dash__card dash__card--narrow');
    U.el('h2', 'Push Notifications (FCM)', fcmCard);
    U.el('p', 'Register a Firebase Cloud Messaging device token to receive delay, cancellation, and route-change alerts on your device.', fcmCard, 'muted');
    var fcmForm = U.el('form', null, fcmCard, 'dash__form');
    var lbl = U.el('label', 'Device FCM Token', fcmForm);
    var tokInput = U.el('input', null, lbl, 'form-input');
    tokInput.placeholder = 'Paste FCM device token';
    tokInput.required = true;
    var saveBtn = U.el('button', 'Register device token', fcmForm, 'btn btn--primary');
    saveBtn.type = 'submit';
    fcmForm.addEventListener('submit', function (e) {
      e.preventDefault();
      U.request('POST', '/notifications/fcm-token', { token: tokInput.value.trim(), platform: 'web' })
        .then(function () {
          tokInput.value = '';
          U.toast('Device token registered for FCM push alerts.', 'ok');
        }).catch(function (err) { U.toast(err.message, 'danger'); });
    });

    U.request('GET', '/notifications').then(function (data) {
      var items = data.items || [];
      titleEl.textContent = 'Alerts & Notifications (' + (data.unreadCount || 0) + ' unread)';
      updateSidebarBadge(data.unreadCount || 0);
      U.clear(list);
      if (!items.length) {
        U.el('p', 'No alerts yet. Subscribe to routes to receive delay and route-change alerts.', list, 'muted');
        return;
      }
      items.forEach(function (n) {
        var cls = 'notif-item' +
          (!n.read ? ' notif-item--unread' : '') +
          (n.severity === 'warning' ? ' notif-item--warning' : n.severity === 'critical' ? ' notif-item--critical' : '');
        var card = U.el('div', null, list, cls);
        var body = U.el('div', null, card);
        var meta = U.el('div', null, body, 'notif-item__meta');
        meta.appendChild(U.badge(String(n.type || 'general').replace('_', ' '), U.statusVariant(n.type)));
        if (n.routeName) meta.appendChild(U.badge(n.routeName));
        if (n.fcm && n.fcm.status === 'sent') meta.appendChild(U.badge('FCM sent', 'ok'));
        U.el('span', new Date(n.createdAt).toLocaleString(), meta);
        U.el('h3', n.title, body, 'notif-item__title');
        U.el('p', n.message, body, 'notif-item__body');

        if (!n.read) {
          card.appendChild(U.btn('Mark read', function () {
            U.request('POST', '/notifications/' + encodeURIComponent(n.id) + '/read')
              .then(function () { renderNotifications(containerId); })
              .catch(function (e) { U.toast(e.message, 'danger'); });
          }));
        }
      });
    }).catch(function (err) {
      U.showError(list, err.message, function () { renderNotifications(containerId); });
    });
  }

  function renderSubscriptions(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    U.clear(root);

    var card = U.el('section', null, root, 'dash__card dash__card--wide');
    U.el('h2', 'Route Subscriptions', card);
    U.el('p', 'Save your preferred routes to receive instant delay, cancellation, and route-change alerts.', card, 'muted');
    var grid = U.el('div', null, card, 'sub-grid');

    Promise.all([U.request('GET', '/routes'), U.request('GET', '/subscriptions')])
      .then(function (results) {
        var routes = results[0].items || [];
        var subs = results[1].items || [];
        var subMap = {};
        subs.forEach(function (s) { subMap[s.routeId] = s; });

        U.clear(grid);
        if (!routes.length) {
          U.el('p', 'No routes are available yet.', grid, 'muted');
          return;
        }

        routes.forEach(function (r) {
          var sub = subMap[r.id];
          var box = U.el('div', null, grid, 'sub-card');
          var head = U.el('div', null, box, 'sub-card__head');
          var nameWrap = U.el('strong', null, head);
          var dot = U.el('span', null, nameWrap, 'color-dot');
          dot.style.background = r.color || '#0066d6';
          nameWrap.appendChild(document.createTextNode(r.name));
          head.appendChild(U.badge(sub ? 'Subscribed' : 'Not subscribed', sub ? 'ok' : ''));

          var stopNames = (r.stops || []).map(function (s) { return s.name; }).join(' → ');
          U.el('p', stopNames || 'No stops listed', box, 'muted');

          var stopLabel = U.el('label', 'Preferred stop', box);
          stopLabel.style.fontSize = '.82rem';
          var stopSel = U.el('select', null, stopLabel, 'form-input');
          U.el('option', 'Any stop', stopSel).value = '';
          (r.stops || []).forEach(function (s) {
            var opt = U.el('option', s.name, stopSel);
            opt.value = s.name;
            if (sub && sub.preferredStop === s.name) opt.selected = true;
          });

          var toggles = U.el('div', null, box, 'btn-row');
          function makeCheck(label, checked) {
            var l = U.el('label', null, toggles, 'dash__check');
            l.style.fontSize = '.82rem';
            var cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = checked;
            l.appendChild(cb);
            l.appendChild(document.createTextNode(label));
            return cb;
          }
          var cbDelay = makeCheck('Delays', sub ? sub.notifyDelay !== false : true);
          var cbCancel = makeCheck('Cancellations', sub ? sub.notifyCancel !== false : true);
          var cbChange = makeCheck('Route changes', sub ? sub.notifyRouteChange !== false : true);

          var btns = U.el('div', null, box, 'btn-row');
          btns.appendChild(U.btn(sub ? 'Update preferences' : 'Subscribe', function () {
            U.request('POST', '/subscriptions', {
              routeId: r.id,
              preferredStop: stopSel.value,
              notifyDelay: cbDelay.checked,
              notifyCancel: cbCancel.checked,
              notifyRouteChange: cbChange.checked
            }).then(function () {
              U.toast('Subscription saved for ' + r.name + '.', 'ok');
              renderSubscriptions(containerId);
            }).catch(function (e) { U.toast(e.message, 'danger'); });
          }, 'primary'));

          if (sub) {
            btns.appendChild(U.btn('Unsubscribe', function () {
              U.request('DELETE', '/subscriptions/' + encodeURIComponent(r.id))
                .then(function () {
                  U.toast('Unsubscribed from ' + r.name + '.', 'ok');
                  renderSubscriptions(containerId);
                }).catch(function (e) { U.toast(e.message, 'danger'); });
            }, 'danger'));
          }
        });
      }).catch(function (err) {
        U.showError(grid, err.message, function () { renderSubscriptions(containerId); });
      });
  }

  window.UniRideNotifications = {
    renderNotifications: renderNotifications,
    renderSubscriptions: renderSubscriptions,
    refreshUnreadBadge: refreshUnreadBadge
  };

  document.addEventListener('uniride:view', function (e) {
    if (e.detail === 'Notifications') renderNotifications('notifications-root');
    if (e.detail === 'Route Subscriptions') renderSubscriptions('subscriptions-root');
  });

  setTimeout(refreshUnreadBadge, 600);
})();
