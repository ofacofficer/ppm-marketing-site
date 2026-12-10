/* NJ landlord compliance tracker: /compliance-tracker/ and /compliance-tracker/manage/.
 *
 * Every rule lives in the OS (supabase/functions/_shared/njLandlordCompliance.ts); this file only
 * draws what /api/landlord-tracker/ returns. Nothing here decides a deadline.
 *
 *   ?preview=<key>   the preview key: opens the tracker for this browser tab while the OS switch
 *                    (landlord_tracker_mode) is in test. Kept in sessionStorage, removed from the URL.
 *   manage/#t=<token>[&unsubscribe=1][&upgraded=1]
 *                    the emailed link. The token rides in the fragment (never sent to a server log),
 *                    is kept in sessionStorage for this tab, and leaves the address bar at once.
 */
(function () {
  'use strict';
  var API = '/api/landlord-tracker/';
  var PREVIEW_KEY = 'ppm_tracker_preview';
  var TOKEN_KEY = 'ppm_tracker_token';
  var $ = function (id) { return document.getElementById(id); };
  var store = {
    get: function (k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  // ── preview key and token ──────────────────────────────────────────────────────────────────
  var qs = new URLSearchParams(location.search);
  if (/^[A-Za-z0-9]{32,128}$/.test(qs.get('preview') || '')) {
    store.set(PREVIEW_KEY, qs.get('preview'));
    qs.delete('preview');
    history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : '') + location.hash);
  }
  var preview = store.get(PREVIEW_KEY);
  var hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  var flags = { unsubscribe: hash.get('unsubscribe') === '1', upgraded: hash.get('upgraded') === '1' };
  if (/^[0-9a-f]{64}$/.test(hash.get('t') || '')) {
    store.set(TOKEN_KEY, hash.get('t'));
    history.replaceState(null, '', location.pathname + location.search);
  }
  var token = store.get(TOKEN_KEY);

  function call(payload) {
    if (preview && !payload.token) payload.preview = preview;
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'unavailable' }; }); })
      .catch(function () { return { ok: false, error: 'unavailable' }; });
  }

  var ERRORS = {
    invalid_address: 'Please enter the property address.',
    invalid_unit_count: 'Units must be a whole number from 1 to 500.',
    invalid_year_built: 'Please check the year built.',
    too_many_units: 'The tracker takes up to 60 units per property.',
    invalid_email: 'Please check your email address.',
    rate_limited: 'Too many requests from here just now. Please try again in an hour.',
    plan_limit: 'Your plan is full. Upgrade, or remove a property first.',
    closed: 'The tracker isn’t open right now.',
    not_found: 'That link has expired. Ask for a new one on the tracker page.',
  };
  var errorText = function (code) { return ERRORS[code] || 'Something went wrong on our side. Please try again in a minute.'; };

  // ── the property form (both pages) ─────────────────────────────────────────────────────────
  var UNIT_FIELDS = [
    ['next_move_in', 'Next tenant moves in', 'Leave blank if no turnover is planned.'],
    ['lease_end', 'Current lease ends', ''],
    ['lead_cert_date', 'Lead-safe certificate dated', 'Only for buildings from before 1978.'],
    ['deposit_received_on', 'Security deposit received', ''],
  ];
  var unitSeq = 0;
  function addUnit(u) {
    var list = $('ct-unit-list');
    if (!list || list.children.length >= 60) return;
    var n = ++unitSeq;
    var div = document.createElement('div');
    div.className = 'ct-unit';
    var html = '<div class="ct-unit-head"><label class="ct-sr" for="ct-u' + n + '-label">Unit name</label>' +
      '<input id="ct-u' + n + '-label" data-f="label" type="text" maxlength="40" value="' + esc((u && u.label) || ('Unit ' + (list.children.length + 1))) + '">' +
      '<button type="button" class="ct-link" data-remove>Remove</button></div><div class="ct-grid">';
    UNIT_FIELDS.forEach(function (f) {
      html += '<div class="ct-field"><label for="ct-u' + n + '-' + f[0] + '">' + f[1] + '</label>' +
        '<input id="ct-u' + n + '-' + f[0] + '" data-f="' + f[0] + '" type="date" value="' + esc((u && u[f[0]]) || '') + '">' +
        (f[2] ? '<span class="ct-help">' + f[2] + '</span>' : '') + '</div>';
    });
    div.innerHTML = html + '</div>';
    div.querySelector('[data-remove]').addEventListener('click', function () { div.remove(); });
    list.appendChild(div);
  }
  function readForm() {
    var f = $('ct-form');
    var units = [];
    Array.prototype.forEach.call(document.querySelectorAll('#ct-unit-list .ct-unit'), function (d) {
      var u = {};
      Array.prototype.forEach.call(d.querySelectorAll('[data-f]'), function (i) { if (i.value) u[i.getAttribute('data-f')] = i.value; });
      units.push(u);
    });
    return {
      address: f.address.value, municipality: f.municipality.value, unit_count: Number(f.unit_count.value),
      year_built: f.year_built.value ? Number(f.year_built.value) : null, owner_occupied: f.owner_occupied.checked,
      lead_exemption: f.lead_exemption.value, registration_filed_on: f.registration_filed_on.value || null,
      registration_changed_on: f.registration_changed_on.value || null, municipal_renewal_on: f.municipal_renewal_on.value || null,
      units: units,
    };
  }
  function fillForm(p) {
    var f = $('ct-form');
    f.reset();
    $('ct-unit-list').innerHTML = '';
    if (!p) { addUnit(); return; }
    f.address.value = p.address || ''; f.municipality.value = p.municipality || ''; f.unit_count.value = p.unit_count || 1;
    f.year_built.value = p.year_built || ''; f.owner_occupied.checked = !!p.owner_occupied; f.lead_exemption.value = p.lead_exemption || 'none';
    f.registration_filed_on.value = p.registration_filed_on || ''; f.registration_changed_on.value = p.registration_changed_on || '';
    f.municipal_renewal_on.value = p.municipal_renewal_on || '';
    (p.units && p.units.length ? p.units : [{}]).forEach(addUnit);
  }
  function formError(code) {
    var e = $('ct-form-error');
    if (!e) return;
    e.hidden = !code;
    e.textContent = code ? errorText(code) : '';
  }

  // ── drawing a schedule ─────────────────────────────────────────────────────────────────────
  var GROUPS = [
    ['overdue', 'Overdue'], ['due_soon', 'Due in the next 30 days'], ['upcoming', 'Coming up'],
    ['no_date', 'Before the next tenant'], ['needs_info', 'Needs information'], ['done', 'Done'], ['not_required', 'Not required for this property'],
  ];
  var CATS = { lead: 'Lead-safe', registration: 'Registration', smoke: 'Smoke/CO', notices: 'Tenant notices' };
  function fmt(d) {
    if (!d) return '';
    var p = d.split('-');
    return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  }
  function scheduleHtml(items, opts) {
    var count = {};
    items.forEach(function (i) { count[i.status] = (count[i.status] || 0) + 1; });
    var html = '<ul class="ct-summary">' +
      ['overdue', 'due_soon', 'upcoming'].filter(function (s) { return count[s]; }).map(function (s) {
        return '<li>' + count[s] + ' ' + { overdue: 'overdue', due_soon: 'due within 30 days', upcoming: 'coming up' }[s] + '</li>';
      }).join('') + '</ul>';
    GROUPS.forEach(function (g) {
      var list = items.filter(function (i) { return i.status === g[0]; });
      if (!list.length) return;
      html += '<div class="ct-group"><h3>' + g[1] + '</h3><ul class="ct-items">';
      list.forEach(function (i) {
        var when = i.due ? (i.status === 'overdue' ? 'Was due ' : 'Due ') + fmt(i.due) : '';
        html += '<li class="ct-item s-' + i.status + '"><div class="ct-item-top"><p class="ct-item-title">' + esc(i.title) +
          (i.unit ? ' <span class="ct-opt">(' + esc(i.unit) + ')</span>' : '') + '</p>' +
          (when ? '<span class="ct-when">' + when + '</span>' : '') + '</div>' +
          '<p class="ct-item-detail">' + esc(i.detail) + '</p><p class="ct-item-meta"><span>' + esc(CATS[i.category] || '') + '</span>' +
          '<a href="' + esc(i.source_url) + '" target="_blank" rel="noopener">Source: ' + esc(i.source_label) + '</a>' +
          (opts && opts.propertyId && i.due && i.status !== 'not_required' && i.status !== 'needs_info'
            ? '<label class="ct-done"><input type="checkbox" data-done="' + esc(i.key) + '" data-prop="' + esc(opts.propertyId) + '"' + (i.status === 'done' ? ' checked' : '') + '> Done</label>'
            : '') + '</p></li>';
      });
      html += '</ul></div>';
    });
    return html;
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════
  // The public page
  // ═════════════════════════════════════════════════════════════════════════════════════════
  function publicPage() {
    var lastProperty = null;
    call({ action: 'config' }).then(function (cfg) {
      if (!cfg.ok || cfg.mode === 'off') { $('ct-closed').hidden = false; return; }
      $('ct-form').hidden = false;
      fillForm(null);
      var plan = 'Free for one property.';
      if (cfg.pro_properties) plan += ' Pro covers up to ' + cfg.pro_properties + ' properties' + (cfg.pro_price_text ? ' for ' + cfg.pro_price_text : '') + '.';
      $('ct-plan').textContent = plan;
    });
    $('ct-add-unit').addEventListener('click', function () { addUnit(); });
    $('ct-form').addEventListener('submit', function (e) {
      e.preventDefault();
      formError(null);
      var p = readForm();
      $('ct-submit').disabled = true;
      call({ action: 'preview', property: p, website: $('ct-website').value }).then(function (res) {
        $('ct-submit').disabled = false;
        if (!res.ok) { formError(res.error); return; }
        lastProperty = p;
        var r = $('ct-results');
        r.innerHTML = '<div class="ct-card"><div class="ct-property-head"><h2>' + esc(p.address) + '</h2></div>' + scheduleHtml(res.items) + '</div>';
        r.hidden = false;
        $('ct-signup').hidden = false;
        r.focus();
        r.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    $('ct-signup-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var msg = $('ct-signup-msg');
      call({ action: 'start', email: $('ct-email').value, first_name: $('ct-first').value, property: lastProperty, website: $('ct-website').value })
        .then(function (res) {
          msg.hidden = false;
          msg.textContent = res.ok
            ? 'Check your email: we sent a link to confirm and open your tracker. Reminders start once you’ve confirmed.'
            : errorText(res.error);
        });
    });
    $('ct-link-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var msg = $('ct-link-msg');
      call({ action: 'link', email: $('ct-link-email').value }).then(function (res) {
        msg.hidden = false;
        msg.textContent = res.ok ? 'If that address has a tracker, a fresh link is on its way.' : errorText(res.error);
      });
    });
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════
  // The manage page
  // ═════════════════════════════════════════════════════════════════════════════════════════
  function managePage() {
    var state = null;
    var editing = null;
    var notice = function (text) { var n = $('ct-notice'); n.hidden = !text; n.textContent = text || ''; };
    if (!token) { $('ct-who').textContent = ''; $('ct-missing').hidden = false; return; }

    function render(s) {
      state = s;
      var a = s.account;
      $('ct-who').textContent = 'Tracking for ' + a.email + (a.test ? ' (test)' : '');
      $('ct-account').hidden = false;
      $('ct-plan-name').textContent = (a.plan === 'pro' ? 'Pro' : 'Free') + ' · up to ' + a.property_limit + ' propert' + (a.property_limit === 1 ? 'y' : 'ies');
      $('ct-reminders').checked = !!a.reminders_on;
      $('ct-reminders-text').textContent = a.reminders_on ? 'On' : 'Off';
      var up = $('ct-upgrade');
      up.hidden = a.plan === 'pro';
      up.textContent = a.pro_interest ? 'You’re on the Pro waitlist' : 'Upgrade to Pro' + (a.pro_price_text ? ' (' + a.pro_price_text + ')' : '');
      up.disabled = !!a.pro_interest;
      $('ct-billing').hidden = !a.has_billing;
      $('ct-account-help').textContent = a.confirmed ? '' : 'Confirming…';
      var props = $('ct-properties');
      props.innerHTML = s.properties.map(function (p) {
        return '<div class="ct-card ct-property"><div class="ct-property-head"><h2>' + esc(p.address) + '</h2>' +
          '<span><button type="button" class="ct-link" data-edit="' + esc(p.id) + '">Edit</button> · ' +
          '<button type="button" class="ct-link" data-delete="' + esc(p.id) + '">Remove</button></span></div>' +
          scheduleHtml(p.items, { propertyId: p.id }) + '</div>';
      }).join('');
      if (!s.properties.length) props.innerHTML = '<div class="ct-card"><p>No properties yet. Add one to see its deadlines.</p></div>';
      $('ct-add-property').hidden = s.properties.length >= a.property_limit;
    }
    function act(payload, after) {
      payload.token = token;
      return call(payload).then(function (res) {
        if (res.ok && res.state) render(res.state);
        else if (!res.ok && (res.error === 'not_found' || res.error === 'closed')) { $('ct-account').hidden = true; $('ct-properties').innerHTML = ''; $('ct-missing').hidden = false; }
        if (after) after(res);
        return res;
      });
    }

    act({ action: 'open' }).then(function (res) {
      if (!res.ok) { if (res.error !== 'not_found') notice(errorText(res.error)); return; }
      if (flags.unsubscribe) act({ action: 'reminders', on: false }, function () { notice('Reminder emails are off. Turn them back on here any time.'); });
      else if (flags.upgraded) notice('Thanks for upgrading. Your plan updates within a minute; refresh if it still says Free.');
      else if (!res.state.properties.length) { editing = null; $('ct-editor').hidden = false; fillForm(null); }
    });

    $('ct-reminders').addEventListener('change', function (e) { act({ action: 'reminders', on: e.target.checked }); });
    $('ct-upgrade').addEventListener('click', function () {
      act({ action: 'upgrade' }, function (res) {
        if (res.ok && res.checkout_url) location.href = res.checkout_url;
        else if (res.ok && res.interest) { notice('Pro isn’t open yet. You’re on the list, and we’ll email you when it is.'); act({ action: 'open' }); }
        else notice(errorText(res.error));
      });
    });
    $('ct-billing').addEventListener('click', function () {
      act({ action: 'billing_portal' }, function (res) { if (res.ok && res.portal_url) location.href = res.portal_url; else notice(errorText(res.error)); });
    });
    $('ct-add-property').addEventListener('click', function () {
      editing = null; $('ct-editor-title').textContent = 'Add a property'; fillForm(null); $('ct-editor').hidden = false; $('ct-address').focus();
    });
    $('ct-cancel').addEventListener('click', function () { $('ct-editor').hidden = true; formError(null); });
    $('ct-add-unit').addEventListener('click', function () { addUnit(); });
    $('ct-properties').addEventListener('click', function (e) {
      var t = e.target;
      if (t.getAttribute('data-edit')) {
        editing = t.getAttribute('data-edit');
        var p = state.properties.filter(function (x) { return x.id === editing; })[0];
        $('ct-editor-title').textContent = 'Edit ' + (p ? p.address : 'property');
        fillForm(p); $('ct-editor').hidden = false; $('ct-address').focus();
      } else if (t.getAttribute('data-delete')) {
        if (window.confirm('Remove this property and its reminders?')) act({ action: 'property_delete', property_id: t.getAttribute('data-delete') });
      }
    });
    $('ct-properties').addEventListener('change', function (e) {
      var t = e.target;
      if (t.getAttribute('data-done')) act({ action: 'item_done', property_id: t.getAttribute('data-prop'), item_key: t.getAttribute('data-done'), done: t.checked });
    });
    $('ct-form').addEventListener('submit', function (e) {
      e.preventDefault();
      formError(null);
      $('ct-submit').disabled = true;
      var payload = { action: 'property_save', property: readForm() };
      if (editing) payload.property_id = editing;
      act(payload, function (res) {
        $('ct-submit').disabled = false;
        if (!res.ok) { formError(res.error); return; }
        $('ct-editor').hidden = true;
      });
    });
  }

  if ($('ct-account')) managePage();
  else if ($('ct-form')) publicPage();
})();
