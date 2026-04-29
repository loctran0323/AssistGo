// ── Auth Guard ──────────────────────────────────────
const authToken = localStorage.getItem('cp_token');
if (!authToken) window.location.href = '/login';

const state = { user: null, trackedRideId: null };
let trackMap = null;
let trackEtaTimer = null;
let trackDriverMoveTimer = null;
let trackRenderSeq = 0;
const TEST_ACCOUNT_EMAILS = new Set(['testuser@example.com']);
let testSpeedMultiplier = 50;

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
      ...(options.headers || {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function getUser() {
  return state.user;
}

function saveUser(u) {
  state.user = u;
  api('/api/users/me', { method: 'PUT', body: JSON.stringify(u) }).catch(() => {});
}
const GEOAPIFY_API_KEY = 'ad176b2a853e430281be9594ccf74efe';

function isTestingAccount() {
  const email = (state.user?.email || '').toLowerCase();
  return TEST_ACCOUNT_EMAILS.has(email);
}

function ridePickupDateTime(ride) {
  const datePart = ride?.date ? new Date(ride.date).toISOString().split('T')[0] : '';
  const timePart = ride?.time || '00:00';
  if (!datePart) return null;
  return new Date(`${datePart}T${timePart}:00`);
}

function shouldStartDriverLookup(ride) {
  const pickupAt = ridePickupDateTime(ride);
  if (!pickupAt) return false;
  const dispatchWindowStart = new Date(pickupAt.getTime() - (15 * 60 * 1000));
  return new Date() >= dispatchWindowStart;
}

// ── View Router ─────────────────────────────────────
const views   = document.querySelectorAll('.view');
const navItems = document.querySelectorAll('.nav-item[data-view]');
const topbarTitles = { overview:'Overview', rides:'My Rides', book:'Book a Ride', track:'Track Ride', places:'Saved Places', notifications:'Notifications', billing:'Billing & Payments', profile:'Profile & Settings' };

function resetBookView() {
  const form = document.getElementById('dash-book-form');
  const success = document.getElementById('book-success');
  if (!form || !success) return;
  form.style.display = '';
  success.style.display = 'none';
}

function openTrackRide(rideId) {
  state.trackedRideId = rideId || null;
  showView('track');
}

function populateTrackRideSelect() {
  const select = document.getElementById('track-ride-select');
  if (!select) return;
  const u = getUser();
  const upcomingRides = (u?.rides || [])
    .filter((r) => r.status === 'upcoming')
    .sort((a, b) => new Date(a.date) - new Date(b.date));

  if (!upcomingRides.length) {
    select.innerHTML = '<option value="">No booked rides</option>';
    select.disabled = true;
    return;
  }

  select.disabled = false;
  select.innerHTML = upcomingRides.map((ride) => {
    const date = new Date(ride.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const destination = (ride.to || 'Destination').split(',')[0];
    return `<option value="${ride.id}">${date} ${formatTime(ride.time)} - ${destination}</option>`;
  }).join('');

  const hasTracked = upcomingRides.some((r) => r.id === state.trackedRideId);
  if (!hasTracked) state.trackedRideId = upcomingRides[0].id;
  select.value = state.trackedRideId;
}

function showView(name) {
  views.forEach(v => v.classList.remove('active'));
  navItems.forEach(n => n.classList.remove('active'));
  const view = document.getElementById('view-' + name);
  if (view) view.classList.add('active');
  const nav = document.querySelector(`.nav-item[data-view="${name}"]`);
  if (nav) nav.classList.add('active');
  document.getElementById('topbar-title').textContent = topbarTitles[name] || '';
  // close sidebar on mobile
  document.getElementById('sidebar').classList.remove('open');
  if (name === 'book') {
    resetBookView();
  }
  if (name === 'track') {
    initTrack();
  }
}

// Wire all nav items and any data-view buttons
document.addEventListener('click', (e) => {
  const trigger = e.target.closest('[data-view]');
  if (trigger) { e.preventDefault(); showView(trigger.dataset.view); }
});

// Mobile sidebar toggle
document.getElementById('menu-toggle').addEventListener('click', () => document.getElementById('sidebar').classList.toggle('open'));
document.getElementById('sidebar-close').addEventListener('click', () => document.getElementById('sidebar').classList.remove('open'));

// Logout
document.getElementById('logout-btn').addEventListener('click', () => {
  api('/api/auth/logout', { method: 'POST' }).catch(() => {}).finally(() => {
    localStorage.removeItem('cp_token');
    window.location.href = '/login';
  });
});

// ── Populate User Info ──────────────────────────────
function initUserInfo() {
  const u = getUser();
  const initials = (u.firstName[0] + u.lastName[0]).toUpperCase();
  document.getElementById('sidebar-avatar').textContent = initials;
  document.getElementById('topbar-avatar').textContent  = initials;
  document.getElementById('sidebar-name').textContent   = u.firstName + ' ' + u.lastName;
  document.getElementById('sidebar-role').textContent   = u.role === 'caregiver' ? 'Caregiver / Family' : 'Rider';
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  document.getElementById('welcome-msg').textContent = greet + ', ' + u.firstName + '!';
}

// ── Overview Stats ──────────────────────────────────
function initOverview() {
  const u = getUser();
  const rides = u.rides || [];
  const upcoming  = rides.filter(r => r.status === 'upcoming');
  const completed = rides.filter(r => r.status === 'completed');

  document.getElementById('stat-upcoming').textContent  = upcoming.length;
  document.getElementById('stat-completed').textContent = completed.length;
  document.getElementById('upcoming-badge').textContent = upcoming.length;

  const rated = completed.filter(r => r.rating);
  const avg   = rated.length ? (rated.reduce((s,r) => s + r.driverRating, 0) / rated.length).toFixed(1) : '—';
  document.getElementById('stat-rating').textContent = avg;

  const spent = rides.filter(r => r.status !== 'cancelled').reduce((s,r) => s + (r.price||0), 0);
  document.getElementById('stat-spent').textContent = '$' + spent.toFixed(2);

  // Next ride card
  const next = upcoming.sort((a,b) => new Date(a.date) - new Date(b.date))[0];
  const nrc  = document.getElementById('next-ride-content');
  if (next) {
    const d = new Date(next.date);
    nrc.innerHTML = `
      <div class="next-ride-detail">
        <div class="next-ride-route">
          <div class="route-row"><div class="route-dot route-dot--from"></div><span>${next.from}</span></div>
          <div class="route-line" style="margin-left:4.5px"></div>
          <div class="route-row"><div class="route-dot route-dot--to"></div><span>${next.to}</span></div>
        </div>
        <div class="next-ride-meta">
          <span class="meta-pill">📅 ${d.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})}</span>
          <span class="meta-pill">🕐 ${formatTime(next.time)}</span>
          ${next.wheelchair ? '<span class="meta-pill">♿ WAV</span>' : ''}
          ${next.driver ? `<span class="meta-pill">🧑 ${next.driver}</span>` : (shouldStartDriverLookup(next) ? '<span class="meta-pill">🔍 Finding driver…</span>' : '<span class="meta-pill">⏰ Scheduled for later</span>')}
        </div>
        ${next.driver ? `<div class="driver-info-inline"><div class="driver-mini-avatar">${next.driver[0]}</div><span>${next.driver}</span><small>⭐ ${next.driverRating} · ${next.vehicle}</small></div>` : (shouldStartDriverLookup(next) ? '' : '<div class="driver-info-inline"><span>Driver matching starts ~15 min before pickup.</span></div>')}
        <div style="display:flex;gap:8px;margin-top:4px;">
          <button class="ride-btn ride-btn--primary" onclick="openTrackRide('${next.id}')">Track Driver</button>
          <button class="ride-btn ride-btn--red" onclick="cancelRide('${next.id}')">Cancel</button>
        </div>
      </div>`;
  } else {
    nrc.innerHTML = `<p style="color:var(--gray-600);margin-bottom:16px;">No upcoming rides. Schedule one now!</p><button class="btn btn-primary" style="font-size:.875rem;" data-view="book">Book a Ride</button>`;
  }

  // Activity list
  const recent = [...rides].sort((a,b) => new Date(b.date)-new Date(a.date)).slice(0, 4);
  const al = document.getElementById('activity-list');
  al.innerHTML = recent.map(r => {
    const colors = { upcoming:'#eff6ff', completed:'#f0fdf4', cancelled:'#fef2f2' };
    const icons  = { upcoming:'🕐', completed:'✅', cancelled:'❌' };
    const d = new Date(r.date);
    return `<div class="activity-item">
      <div class="activity-icon" style="background:${colors[r.status]}">${icons[r.status]}</div>
      <div>
        <div class="activity-text">${r.to.split(',')[0]}</div>
        <div class="activity-sub">${d.toLocaleDateString('en-US',{month:'short',day:'numeric'})} · ${r.purpose}</div>
      </div>
      <div class="activity-price ${r.status==='cancelled'?'':''}">$${r.price.toFixed(2)}</div>
    </div>`;
  }).join('');

  // Notification badges
  const unread = (u.notifications||[]).filter(n => !n.read).length;
  document.getElementById('notif-badge').textContent = unread || '';
  document.getElementById('notif-badge').style.display = unread ? '' : 'none';
  document.getElementById('topbar-notif-badge').textContent = unread || '';
  document.getElementById('topbar-notif-badge').style.display = unread ? '' : 'none';
}

// ── Rides View ──────────────────────────────────────
function initRides() {
  let activeFilter = 'all';
  let searchQuery = '';
  function renderRides() {
    const u = getUser();
    const rides = (u.rides||[])
      .filter(r => activeFilter === 'all' || r.status === activeFilter)
      .filter((r) => {
        if (!searchQuery) return true;
        const haystack = `${r.from} ${r.to} ${r.purpose} ${r.driver || ''}`.toLowerCase();
        return haystack.includes(searchQuery);
      })
      .sort((a,b) => new Date(b.date) - new Date(a.date));
    const list = document.getElementById('rides-list');
    if (!rides.length) {
      list.innerHTML = `<div style="text-align:center;padding:48px;color:var(--gray-400);">No rides found.</div>`;
      return;
    }
    list.innerHTML = rides.map(r => {
      const d = new Date(r.date);
      const tags = [r.purpose, r.wheelchair?'♿ WAV':null, r.assistance?'🤝 Assisted':null].filter(Boolean);
      const starsHtml = r.rating ? `<div class="stars">${'★'.repeat(r.rating)}${'☆'.repeat(5-r.rating)}</div>` : '';
      const driverHtml = r.driver
        ? `<div class="driver-info-inline" style="margin-top:10px;">
            <div class="driver-mini-avatar">${r.driver[0]}</div>
            <span>${r.driver}</span><small>⭐ ${r.driverRating} · ${r.vehicle}</small>
           </div>`
        : '';
      const actions = r.status === 'upcoming'
        ? `<button class="ride-btn ride-btn--primary" onclick="openTrackRide('${r.id}')">Track</button>
           <button class="ride-btn ride-btn--red" onclick="cancelRide('${r.id}');renderRides();">Cancel</button>`
        : r.status === 'completed' && !r.rating
        ? `<button class="ride-btn ride-btn--primary" onclick="openRateModal('${r.id}','${r.driver||'your driver'}')">Rate</button>
           <button class="ride-btn" onclick="bookAgain('${r.id}')">Book Again</button>`
        : r.status === 'completed'
        ? `<button class="ride-btn" onclick="bookAgain('${r.id}')">Book Again</button>`
        : starsHtml;
      return `<div class="ride-card ride-card--${r.status}">
        <div class="ride-card-date">
          <div class="ride-date-day">${d.getDate()}</div>
          <div class="ride-date-month">${d.toLocaleString('en-US',{month:'short'})}</div>
          <div class="ride-date-time">${formatTime(r.time)}</div>
        </div>
        <div class="ride-card-divider"></div>
        <div class="ride-card-info">
          <div class="ride-route">
            <div class="ride-from">📍 ${r.from}</div>
            <div class="ride-to">🏁 ${r.to}</div>
          </div>
          <div class="ride-tags">${tags.map(t=>`<span class="ride-tag">${t}</span>`).join('')}</div>
          ${driverHtml}
        </div>
        <div class="ride-card-right">
          <span class="status-badge status-${r.status}">${capitalize(r.status)}</span>
          <div class="ride-price">$${r.price.toFixed(2)}</div>
          <div class="ride-actions">${actions}</div>
        </div>
      </div>`;
    }).join('');
  }

  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      activeFilter = btn.dataset.filter;
      renderRides();
    });
  });

  const ridesSearch = document.getElementById('rides-search');
  if (ridesSearch) {
    ridesSearch.addEventListener('input', () => {
      searchQuery = ridesSearch.value.trim().toLowerCase();
      renderRides();
    });
  }

  renderRides();
  // re-render when view shown
  document.querySelector('[data-view="rides"]')?.addEventListener('click', renderRides);
}

// ── Book a Ride ─────────────────────────────────────
function initBook() {
  const u = getUser();
  const dateIn = document.getElementById('book-date');
  const timeIn = document.getElementById('book-time');
  const whenSelect = document.getElementById('book-when');
  const fromInput = document.getElementById('book-from');
  const toInput = document.getElementById('book-to');
  const fromSuggestions = document.getElementById('from-suggestions');
  const toSuggestions = document.getElementById('to-suggestions');
  const priceDistance = document.getElementById('price-distance');
  const priceEstimateEl = document.getElementById('price-estimate');
  const priceValEl = document.getElementById('price-val');
  const geoState = { fromCoords: null, toCoords: null };
  dateIn.min = new Date().toISOString().split('T')[0];
  dateIn.value = new Date().toISOString().split('T')[0];

  function setPickupFieldsFromOption() {
    const now = new Date();
    let target = now;
    if (whenSelect.value === 'in5') {
      target = new Date(now.getTime() + 5 * 60 * 1000);
    }

    if (whenSelect.value === 'schedule') {
      dateIn.disabled = false;
      timeIn.disabled = false;
      return;
    }

    dateIn.disabled = true;
    timeIn.disabled = true;
    dateIn.value = target.toISOString().split('T')[0];
    timeIn.value = `${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`;
  }

  whenSelect.addEventListener('change', () => {
    setPickupFieldsFromOption();
    calcPrice();
  });
  setPickupFieldsFromOption();

  function debounce(fn, delay = 300) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }

  async function geoapifyFetch(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Geoapify request failed');
    return res.json();
  }

  async function geocodeSearch(text, biasCoords = null) {
    if (!text) return null;
    const bias = biasCoords ? `&bias=proximity:${biasCoords.lon},${biasCoords.lat}` : '';
    const url = `https://api.geoapify.com/v1/geocode/search?text=${encodeURIComponent(text)}&limit=1&filter=countrycode:us${bias}&apiKey=${GEOAPIFY_API_KEY}`;
    const data = await geoapifyFetch(url);
    const f = data?.features?.[0];
    return f ? { lat: f.properties.lat, lon: f.properties.lon, formatted: f.properties.formatted } : null;
  }

  async function reverseGeocode(lat, lon) {
    const url = `https://api.geoapify.com/v1/geocode/reverse?lat=${lat}&lon=${lon}&apiKey=${GEOAPIFY_API_KEY}`;
    const data = await geoapifyFetch(url);
    const f = data?.features?.[0];
    return f ? { lat: f.properties.lat, lon: f.properties.lon, formatted: f.properties.formatted } : null;
  }

  async function autocomplete(text, biasCoords = null) {
    if (!text || text.length < 3) return [];
    const bias = biasCoords ? `&bias=proximity:${biasCoords.lon},${biasCoords.lat}` : '';
    const url = `https://api.geoapify.com/v1/geocode/autocomplete?text=${encodeURIComponent(text)}&limit=5&filter=countrycode:us${bias}&apiKey=${GEOAPIFY_API_KEY}`;
    const data = await geoapifyFetch(url);
    return (data?.features || []).map((f) => ({
      formatted: f.properties.formatted,
      lat: f.properties.lat,
      lon: f.properties.lon,
    }));
  }

  async function routeDistanceMiles(fromCoords, toCoords) {
    const waypoints = `${fromCoords.lon},${fromCoords.lat}|${toCoords.lon},${toCoords.lat}`;
    const geoapifyUrl = `https://api.geoapify.com/v1/routing?waypoints=${encodeURIComponent(waypoints)}&mode=drive&apiKey=${GEOAPIFY_API_KEY}`;
    const geoapifyData = await geoapifyFetch(geoapifyUrl).catch(() => null);
    const geoapifyMeters = geoapifyData?.features?.[0]?.properties?.distance;
    if (geoapifyMeters) return geoapifyMeters * 0.000621371;

    // Fallback to OSRM road distance when Geoapify routing is unavailable.
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${fromCoords.lon},${fromCoords.lat};${toCoords.lon},${toCoords.lat}?overview=false`;
    const osrmData = await fetch(osrmUrl).then((r) => r.json()).catch(() => null);
    const osrmMeters = osrmData?.routes?.[0]?.distance;
    if (!osrmMeters) return null;
    return osrmMeters * 0.000621371;
  }

  function renderSuggestions(listEl, items, onPick) {
    if (!items.length) {
      listEl.style.display = 'none';
      listEl.innerHTML = '';
      return;
    }
    listEl.innerHTML = items.map((item, idx) => `<button type="button" class="address-suggestion" data-idx="${idx}">${item.formatted}</button>`).join('');
    listEl.style.display = 'block';
    listEl.querySelectorAll('.address-suggestion').forEach((btn) => {
      btn.addEventListener('click', () => {
        onPick(items[parseInt(btn.dataset.idx, 10)]);
        listEl.style.display = 'none';
      });
    });
  }

  function hideSuggestions() {
    fromSuggestions.style.display = 'none';
    toSuggestions.style.display = 'none';
  }

  // Pre-fill accessibility from profile
  document.getElementById('book-wheelchair').checked = u.wheelchair || false;
  document.getElementById('book-walker').checked     = u.walker     || false;
  document.getElementById('book-assist').checked     = u.driverAssist||false;
  document.getElementById('book-oxygen').checked     = u.oxygen     || false;

  // Saved places mini
  const mini = document.getElementById('saved-places-mini');
  mini.innerHTML = (u.savedPlaces||[]).map(p => `
    <div class="saved-place-mini" onclick="selectDropoffAddress('${(p.address || '').replace(/'/g, "\\'")}')">
      <span class="saved-place-mini-icon">${p.icon}</span>
      <div><div class="saved-place-mini-name">${p.name}</div><div class="saved-place-mini-addr">${p.address||'No address set'}</div></div>
    </div>`).join('');

  // Use home button
  document.getElementById('use-home-btn').addEventListener('click', () => {
    const home = (u.savedPlaces||[]).find(p=>p.name==='Home');
    if (home?.address) {
      fromInput.value = home.address;
      geocodeSearch(home.address).then((result) => {
        if (result) {
          geoState.fromCoords = { lat: result.lat, lon: result.lon };
          calcPrice();
        }
      }).catch(() => {});
    }
  });

  document.getElementById('use-current-btn').addEventListener('click', () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(async (position) => {
      try {
        const { latitude, longitude } = position.coords;
        const location = await reverseGeocode(latitude, longitude);
        if (!location) return;
        fromInput.value = location.formatted;
        geoState.fromCoords = { lat: location.lat, lon: location.lon };
        calcPrice();
      } catch (_) {}
    }, () => {}, { enableHighAccuracy: true, timeout: 9000 });
  });

  // Return trip toggle
  document.getElementById('book-return').addEventListener('change', function() {
    document.getElementById('return-time-group').style.display = this.value === 'yes' ? '' : 'none';
  });

  // Price estimate on address input
  async function calcPrice() {
    const from = fromInput.value.trim();
    const to = toInput.value.trim();
    const isReturnTrip = document.getElementById('book-return').value === 'yes';
    if (!from || !to) {
      priceEstimateEl.style.display = 'none';
      return;
    }

    if (!geoState.fromCoords) {
      const geocoded = await geocodeSearch(from, geoState.toCoords).catch(() => null);
      if (geocoded) geoState.fromCoords = { lat: geocoded.lat, lon: geocoded.lon };
    }
    if (!geoState.toCoords) {
      const geocoded = await geocodeSearch(to, geoState.fromCoords).catch(() => null);
      if (geocoded) geoState.toCoords = { lat: geocoded.lat, lon: geocoded.lon };
    }
    function haversineMiles(a, b) {
      const toRad = (deg) => (deg * Math.PI) / 180;
      const R = 3958.8;
      const dLat = toRad(b.lat - a.lat);
      const dLon = toRad(b.lon - a.lon);
      const lat1 = toRad(a.lat);
      const lat2 = toRad(b.lat);
      const h = Math.sin(dLat / 2) ** 2
        + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
      return 2 * R * Math.asin(Math.sqrt(h));
    }

    let miles = null;
    if (geoState.fromCoords && geoState.toCoords) {
      miles = await routeDistanceMiles(geoState.fromCoords, geoState.toCoords).catch(() => null);
    }

    // Fallback 1: straight-line miles from geocoded coordinates.
    if ((!miles || !Number.isFinite(miles) || miles <= 0) && geoState.fromCoords && geoState.toCoords) {
      miles = haversineMiles(geoState.fromCoords, geoState.toCoords);
      priceDistance.textContent = `Distance: ${miles.toFixed(1)} mi (est.)`;
    } else if (miles && Number.isFinite(miles) && miles > 0) {
      priceDistance.textContent = `Distance: ${miles.toFixed(1)} mi`;
    } else {
      // Fallback 2: rough miles if both routing and geocoding fail.
      const rough = Math.max(3, Math.min(18, Math.floor((from.length + to.length) / 7)));
      miles = rough;
      priceDistance.textContent = `Distance: ${rough.toFixed(1)} mi (est.)`;
    }

    const tripMultiplier = isReturnTrip ? 2 : 1;
    const baseFare = 4.5 * tripMultiplier;
    const perMile = 2.25;
    const wheelchairFee = document.getElementById('book-wheelchair').checked ? 3.5 : 0;
    const assistFee = document.getElementById('book-assist').checked ? 2 : 0;
    const walkerFee = document.getElementById('book-walker').checked ? 1.25 : 0;
    const oxygenFee = document.getElementById('book-oxygen').checked ? 1.5 : 0;
    const total = baseFare + (miles * perMile * tripMultiplier) + wheelchairFee + assistFee + walkerFee + oxygenFee;

    priceValEl.textContent = '$' + total.toFixed(2);
    priceEstimateEl.style.display = '';
  }

  const debouncedFromLookup = debounce(async () => {
    geoState.fromCoords = null;
    const list = await autocomplete(fromInput.value.trim(), geoState.toCoords).catch(() => []);
    renderSuggestions(fromSuggestions, list, (selected) => {
      fromInput.value = selected.formatted;
      geoState.fromCoords = { lat: selected.lat, lon: selected.lon };
      calcPrice();
    });
    calcPrice();
  }, 260);

  const debouncedToLookup = debounce(async () => {
    geoState.toCoords = null;
    const list = await autocomplete(toInput.value.trim(), geoState.fromCoords).catch(() => []);
    renderSuggestions(toSuggestions, list, (selected) => {
      toInput.value = selected.formatted;
      geoState.toCoords = { lat: selected.lat, lon: selected.lon };
      calcPrice();
    });
    calcPrice();
  }, 260);

  fromInput.addEventListener('input', debouncedFromLookup);
  toInput.addEventListener('input', debouncedToLookup);

  window.selectDropoffAddress = (address) => {
    toInput.value = address;
    geoState.toCoords = null;
    calcPrice();
  };

  ['book-wheelchair', 'book-walker', 'book-assist', 'book-oxygen'].forEach((id) => {
    document.getElementById(id).addEventListener('change', calcPrice);
  });
  document.getElementById('book-return').addEventListener('change', calcPrice);

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.address-input-wrap')) hideSuggestions();
  });

  document.getElementById('dash-book-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const u2 = getUser();
    const fromCoords = geoState.fromCoords ? { ...geoState.fromCoords } : null;
    const toCoords = geoState.toCoords ? { ...geoState.toCoords } : null;
    const newRide = {
      id: 'R' + Date.now(),
      status: 'upcoming',
      from: document.getElementById('book-from').value,
      to:   document.getElementById('book-to').value,
      date: document.getElementById('book-date').value + 'T00:00:00',
      time: document.getElementById('book-time').value,
      driver: null, vehicle: null,
      wheelchair: document.getElementById('book-wheelchair').checked,
      assistance: document.getElementById('book-assist').checked,
      oxygen: document.getElementById('book-oxygen').checked,
      price: parseFloat(document.getElementById('price-val')?.textContent?.replace('$','')) || 14.50,
      purpose: document.getElementById('book-purpose').value,
      pickupOption: whenSelect.value,
      fromCoords,
      toCoords,
    };
    u2.rides = u2.rides || [];
    u2.rides.push(newRide);
    // notification
    u2.notifications = u2.notifications || [];
    u2.notifications.unshift({ id: Date.now(), type: 'booked', text: `Ride to ${newRide.to.split(',')[0]} booked for ${formatTime(newRide.time)}. We'll assign a driver shortly.`, time: 'Just now', read: false });
    saveUser(u2);
    document.getElementById('dash-book-form').style.display = 'none';
    document.getElementById('book-success').style.display = '';
    initOverview();
    initRides();
    initTrack();
    initBilling();
  });
}

// ── Track View ──────────────────────────────────────
function initTrack() {
  const renderSeq = ++trackRenderSeq;
  populateTrackRideSelect();
  const trackStatusBadge = document.getElementById('track-status-badge');
  const trackEta = document.getElementById('track-eta');
  const trackDriverInfo = document.getElementById('track-driver-info');
  const trackSteps = document.querySelector('.track-steps');
  const mapNote = document.getElementById('map-live-note');
  const speedControlWrap = document.getElementById('test-speed-control');

  if (trackEtaTimer) {
    clearInterval(trackEtaTimer);
    trackEtaTimer = null;
  }
  if (trackDriverMoveTimer) {
    clearInterval(trackDriverMoveTimer);
    trackDriverMoveTimer = null;
  }

  const userData = getUser();
  const upcomingRides = (userData?.rides || [])
    .filter((r) => r.status === 'upcoming')
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  let nextRide = state.trackedRideId
    ? upcomingRides.find((r) => r.id === state.trackedRideId)
    : null;
  if (!nextRide) {
    nextRide = upcomingRides[0] || null;
    state.trackedRideId = nextRide?.id || null;
  }
  const testMode = isTestingAccount();
  if (speedControlWrap) speedControlWrap.style.display = testMode ? 'flex' : 'none';
  const dispatchReady = nextRide ? (testMode ? true : shouldStartDriverLookup(nextRide)) : false;

  function setTrackProgress(stage) {
    const steps = trackSteps ? Array.from(trackSteps.querySelectorAll('.track-step')) : [];
    if (steps.length < 5) return;
    steps.forEach((step) => step.classList.remove('done', 'active'));
    // 0: Ride Confirmed, 1: Driver Assigned, 2: Driver En Route, 3: Picked Up, 4: Arrived
    if (stage === 'toPickup') {
      steps[0].classList.add('done');
      steps[1].classList.add('done');
      steps[2].classList.add('active');
    } else if (stage === 'toDestination') {
      steps[0].classList.add('done');
      steps[1].classList.add('done');
      steps[2].classList.add('done');
      steps[3].classList.add('active');
    } else if (stage === 'arrived') {
      steps[0].classList.add('done');
      steps[1].classList.add('done');
      steps[2].classList.add('done');
      steps[3].classList.add('done');
      steps[4].classList.add('active');
    }
  }

  if (!window.L) {
    mapNote.textContent = 'Unable to load map library.';
    return;
  }

  if (!trackMap) {
    trackMap = L.map('track-live-map');
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(trackMap);
  }

  trackMap.eachLayer((layer) => {
    if (layer instanceof L.Marker || layer instanceof L.Polyline || layer instanceof L.CircleMarker) {
      trackMap.removeLayer(layer);
    }
  });

  async function geocodeDestination(address) {
    if (!address) return null;
    const url = `https://api.geoapify.com/v1/geocode/search?text=${encodeURIComponent(address)}&limit=1&apiKey=${GEOAPIFY_API_KEY}`;
    const response = await fetch(url);
    const data = await response.json();
    const feature = data?.features?.[0];
    if (!feature) return null;
    return [feature.properties.lat, feature.properties.lon];
  }

  async function fetchRoadRoute(fromLatLng, toLatLng) {
    const waypoints = `${fromLatLng[1]},${fromLatLng[0]}|${toLatLng[1]},${toLatLng[0]}`;
    const url = `https://api.geoapify.com/v1/routing?waypoints=${encodeURIComponent(waypoints)}&mode=drive&apiKey=${GEOAPIFY_API_KEY}`;
    const geoapifyData = await fetch(url).then((r) => r.json()).catch(() => null);
    const geoapifyCoords = geoapifyData?.features?.[0]?.geometry?.coordinates;
    if (Array.isArray(geoapifyCoords) && geoapifyCoords.length > 2) {
      return geoapifyCoords.map(([lon, lat]) => [lat, lon]);
    }

    // Fallback to OSRM geometry to preserve realistic road-following route.
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${fromLatLng[1]},${fromLatLng[0]};${toLatLng[1]},${toLatLng[0]}?overview=full&geometries=geojson`;
    const osrmData = await fetch(osrmUrl).then((r) => r.json()).catch(() => null);
    const osrmCoords = osrmData?.routes?.[0]?.geometry?.coordinates;
    if (Array.isArray(osrmCoords) && osrmCoords.length > 2) {
      return osrmCoords.map(([lon, lat]) => [lat, lon]);
    }
    return null;
  }

  function drawLiveMap(pickupLatLng, destinationLatLng, routePath = null) {
    const pickupMarker = L.marker(pickupLatLng).addTo(trackMap).bindPopup('Pickup location');
    const bounds = [pickupLatLng];

    if (destinationLatLng) {
      L.marker(destinationLatLng).addTo(trackMap).bindPopup('Drop-off location');
      const polylinePath = routePath && routePath.length > 1 ? routePath : [pickupLatLng, destinationLatLng];
      L.polyline(polylinePath, { color: '#2563eb', weight: 4, opacity: 0.8 }).addTo(trackMap);
      bounds.push(destinationLatLng);
      mapNote.textContent = 'Map showing your booked trip route.';
    } else {
      mapNote.textContent = 'Map showing your pickup location.';
    }

    trackMap.fitBounds(bounds, { padding: [35, 35], maxZoom: 13 });
    pickupMarker.openPopup();
    setTimeout(() => trackMap.invalidateSize(), 150);
  }

  function haversineMiles(pointA, pointB) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 3958.8;
    const dLat = toRad(pointB[0] - pointA[0]);
    const dLon = toRad(pointB[1] - pointA[1]);
    const lat1 = toRad(pointA[0]);
    const lat2 = toRad(pointB[0]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function driverSeedFromRideId(rideId = '') {
    let hash = 0;
    for (let i = 0; i < rideId.length; i += 1) {
      hash = ((hash << 5) - hash) + rideId.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash);
  }

  function makeDriverStartPoint(pickupLatLng, rideId = '') {
    const seed = driverSeedFromRideId(rideId);
    const angle = (seed % 360) * (Math.PI / 180);
    const radiusMiles = 1.2 + ((seed % 7) * 0.35); // 1.2 - 3.3 miles away
    const dLat = (radiusMiles / 69) * Math.cos(angle);
    const dLon = (radiusMiles / (69 * Math.cos(pickupLatLng[0] * Math.PI / 180))) * Math.sin(angle);
    return [pickupLatLng[0] + dLat, pickupLatLng[1] + dLon];
  }

  function addDriverCarAnimation(rideId, pickupLatLng, destinationLatLng, routePath = null) {
    const carIcon = L.divIcon({
      className: 'driver-car-icon',
      html: '<div style="font-size:20px;">🚗</div>',
      iconSize: [20, 20],
      iconAnchor: [10, 10],
    });

    const stableDriverStart = makeDriverStartPoint(pickupLatLng, rideId);
    const drawAndAnimate = (driverPath) => {
      if (renderSeq !== trackRenderSeq) return;
      const initialDriverLatLng = driverPath?.[0] || stableDriverStart;
      const driverMarker = L.marker(initialDriverLatLng, { icon: carIcon }).addTo(trackMap).bindPopup('Driver en route');
      let driverPos = [...initialDriverLatLng];
      let pathIdx = 0;
      const speedFactor = testMode ? Math.max(10, Math.min(100, testSpeedMultiplier)) : 1;
      const stepRatio = testMode ? Math.min(0.75, 0.08 + (speedFactor / 200)) : 0.12;
      const tickMs = testMode ? Math.max(120, Math.floor(2200 / (speedFactor / 10))) : 2200;

      if (driverPath && driverPath.length > 1) {
        L.polyline(driverPath, { color: '#16a34a', weight: 3, opacity: 0.7, dashArray: '6,6' }).addTo(trackMap);
      }

      let phase = 'toPickup';
      let completionSaved = false;
      let toDestinationPath = Array.isArray(routePath) && routePath.length > 2 ? routePath.slice() : null;
      let destinationIdx = 0;

      function stepTowardPickup() {
        if (renderSeq !== trackRenderSeq) {
          clearInterval(trackDriverMoveTimer);
          trackDriverMoveTimer = null;
          return;
        }
        const mph = testMode ? (25 * speedFactor) : 25;

        if (phase === 'toPickup') {
          if (driverPath && pathIdx < driverPath.length - 1) {
            pathIdx += testMode ? 2 : 1;
            if (pathIdx >= driverPath.length) pathIdx = driverPath.length - 1;
            driverPos = [...driverPath[pathIdx]];
          } else {
            const dLat = pickupLatLng[0] - driverPos[0];
            const dLon = pickupLatLng[1] - driverPos[1];
            driverPos[0] += dLat * stepRatio;
            driverPos[1] += dLon * stepRatio;
          }
          driverMarker.setLatLng(driverPos);

          const remainingMiles = haversineMiles(driverPos, pickupLatLng);
          const etaMin = Math.max(1, Math.ceil((remainingMiles / mph) * 60));
          trackEta.textContent = remainingMiles < 0.05 ? 'Arriving now!' : `ETA ${etaMin} min`;
          const distEl = document.getElementById('track-driver-distance');
          if (distEl) distEl.textContent = `${remainingMiles.toFixed(1)} mi away`;
          setTrackProgress('toPickup');

          if (remainingMiles < 0.05) {
            phase = 'toDestination';
            trackStatusBadge.className = 'status-badge status-active';
            trackStatusBadge.textContent = 'Picked Up';
            trackDriverInfo.innerHTML = '<div style="font-size:.9rem;color:var(--gray-600);">Passenger picked up. Heading to destination.</div>';
            driverPos = [...pickupLatLng];
            destinationIdx = 0;
          }
          return;
        }

        // Phase: heading to destination after pickup
        const target = destinationLatLng || pickupLatLng;
        if (toDestinationPath && destinationIdx < toDestinationPath.length - 1) {
          destinationIdx += testMode ? 2 : 1;
          if (destinationIdx >= toDestinationPath.length) destinationIdx = toDestinationPath.length - 1;
          driverPos = [...toDestinationPath[destinationIdx]];
        } else {
          const dLat = target[0] - driverPos[0];
          const dLon = target[1] - driverPos[1];
          driverPos[0] += dLat * stepRatio;
          driverPos[1] += dLon * stepRatio;
        }
        driverMarker.setLatLng(driverPos);

        const remainingToDestination = haversineMiles(driverPos, target);
        const etaMinToDestination = Math.max(1, Math.ceil((remainingToDestination / mph) * 60));
        trackEta.textContent = remainingToDestination < 0.05 ? 'Arriving now!' : `ETA ${etaMinToDestination} min`;
        setTrackProgress('toDestination');

        if (remainingToDestination < 0.05) {
          trackStatusBadge.className = 'status-badge status-completed';
          trackStatusBadge.textContent = 'Arrived';
          trackEta.textContent = 'Trip complete';
          setTrackProgress('arrived');
          if (!completionSaved) {
            completionSaved = true;
            const u = getUser();
            const completedRide = (u.rides || []).find((r) => r.id === rideId);
            if (completedRide) {
              completedRide.status = 'completed';
              if (!completedRide.completedAt) completedRide.completedAt = new Date().toISOString();
              if (!completedRide.driver) completedRide.driver = 'AssistGo Driver';
              if (!completedRide.driverRating) completedRide.driverRating = 4.8;
            }
            u.notifications = u.notifications || [];
            u.notifications.unshift({
              id: Date.now(),
              type: 'completed',
              text: `Ride to ${(completedRide?.to || 'destination').split(',')[0]} completed successfully.`,
              time: 'Just now',
              read: false
            });
            saveUser(u);
            state.trackedRideId = null;
            initOverview();
            initRides();
            initBilling();
            initNotifications();
            populateTrackRideSelect();
          }
          clearInterval(trackDriverMoveTimer);
          trackDriverMoveTimer = null;
        }
      }

      stepTowardPickup();
      trackDriverMoveTimer = setInterval(stepTowardPickup, tickMs);
    };

    fetchRoadRoute(stableDriverStart, pickupLatLng)
      .then((approachPath) => {
        if (renderSeq !== trackRenderSeq) return;
        const validPath = Array.isArray(approachPath) && approachPath.length > 1 ? approachPath : null;
        drawAndAnimate(validPath);
      })
      .catch(() => drawAndAnimate(null));
  }

  async function showRideRouteOnMap() {
    if (renderSeq !== trackRenderSeq) return;
    if (!nextRide) return;
    const pickupLatLng = nextRide.fromCoords
      ? [nextRide.fromCoords.lat, nextRide.fromCoords.lon]
      : await geocodeDestination(nextRide.from).catch(() => null);
    const destinationLatLng = nextRide.toCoords
      ? [nextRide.toCoords.lat, nextRide.toCoords.lon]
      : await geocodeDestination(nextRide.to).catch(() => null);

    if (renderSeq !== trackRenderSeq) return;
    if (!pickupLatLng) {
      mapNote.textContent = 'Unable to resolve pickup address for this ride.';
      trackMap.setView([40.3573, -74.6672], 10);
      return;
    }

    const routePath = destinationLatLng ? await fetchRoadRoute(pickupLatLng, destinationLatLng).catch(() => null) : null;
    if (renderSeq !== trackRenderSeq) return;
    drawLiveMap(pickupLatLng, destinationLatLng, routePath);
    if (dispatchReady) addDriverCarAnimation(nextRide.id, pickupLatLng, destinationLatLng, routePath);
  }

  if (!nextRide) {
    trackStatusBadge.className = 'status-badge status-cancelled';
    trackStatusBadge.textContent = 'No Active Ride';
    trackEta.textContent = 'Book a ride to start tracking';
    trackDriverInfo.innerHTML = '<div style="font-size:.9rem;color:var(--gray-600);">No upcoming ride yet. Once you book, live tracking appears here.</div>';
    trackSteps.innerHTML = `
      <div class="track-step active">
        <div class="track-step-dot"></div>
        <div>
          <div style="font-weight:600;font-size:.9rem;">Book a Ride</div>
          <div style="font-size:.8rem;color:var(--gray-600);">Create your trip from the Book a Ride tab</div>
        </div>
      </div>
      <div class="track-step">
        <div class="track-step-dot"></div>
        <div>
          <div style="font-weight:600;font-size:.9rem;">Driver Assigned</div>
          <div style="font-size:.8rem;color:var(--gray-600);">We'll show driver and ETA here</div>
        </div>
      </div>
      <div class="track-step">
        <div class="track-step-dot"></div>
        <div>
          <div style="font-weight:600;font-size:.9rem;">Live Tracking</div>
          <div style="font-size:.8rem;color:var(--gray-600);">Map updates in real time during your trip</div>
        </div>
      </div>`;
    showRideRouteOnMap();
    return;
  }

  if (!dispatchReady) {
    const pickupAt = ridePickupDateTime(nextRide);
    trackStatusBadge.className = 'status-badge status-upcoming';
    trackStatusBadge.textContent = 'Scheduled';
    trackEta.textContent = pickupAt ? `Pickup at ${formatTime(nextRide.time)}` : 'Scheduled for later';
    trackDriverInfo.innerHTML = '<div style="font-size:.9rem;color:var(--gray-600);">Driver matching will begin about 15 minutes before your pickup time.</div>';
  } else if (nextRide.driver) {
    trackStatusBadge.className = 'status-badge status-upcoming';
    trackStatusBadge.textContent = 'Driver Assigned';
    trackEta.textContent = 'ETA 12 min';
    trackDriverInfo.innerHTML = `
      <div class="driver-avatar">${nextRide.driver[0] || 'D'}</div>
      <div>
        <div style="font-weight:700;font-size:1rem;">${nextRide.driver}</div>
        <div style="font-size:.85rem;color:var(--gray-600);">⭐ ${nextRide.driverRating || '4.8'} · ${nextRide.vehicle || 'AssistGo Vehicle'}</div>
        <div style="font-size:.85rem;color:var(--gray-600);">Plate: ${nextRide.plate || 'Assigned soon'}</div>
        <div style="font-size:.82rem;color:var(--blue);font-weight:600;" id="track-driver-distance">Calculating distance...</div>
        ${testMode ? '<div style="font-size:.78rem;color:#16a34a;font-weight:700;">Test mode: accelerated tracking enabled</div>' : ''}
      </div>
      <a href="tel:6095550000" class="call-driver-btn">📞 Call</a>`;
  } else {
    trackStatusBadge.className = 'status-badge status-active';
    trackStatusBadge.textContent = 'Looking for Driver';
    trackEta.textContent = 'Assigning now';
    trackDriverInfo.innerHTML = `
      <div class="driver-avatar">🚗</div>
      <div>
        <div style="font-weight:700;font-size:1rem;">Nearest Driver</div>
        <div style="font-size:.85rem;color:var(--gray-600);">Matching the best available driver for your trip.</div>
        <div style="font-size:.82rem;color:var(--blue);font-weight:600;" id="track-driver-distance">Calculating distance...</div>
        ${testMode ? '<div style="font-size:.78rem;color:#16a34a;font-weight:700;">Test mode: accelerated matching enabled</div>' : ''}
      </div>`;
  }

  showRideRouteOnMap();

  // Countdown ETA when a driver is not yet assigned.
  if (dispatchReady && !nextRide.driver) {
    let eta = 12;
    const etaEl = document.getElementById('track-eta');
    trackEtaTimer = setInterval(() => {
      if (eta > 1) { eta--; etaEl.textContent = `ETA ${eta} min`; }
      else { etaEl.textContent = 'Arriving now!'; }
    }, 8000);
  }
}

const trackRideSelectEl = document.getElementById('track-ride-select');
if (trackRideSelectEl) {
  trackRideSelectEl.addEventListener('change', (e) => {
    state.trackedRideId = e.target.value || null;
    initTrack();
  });
}

const testSpeedSelect = document.getElementById('test-speed-multiplier');
if (testSpeedSelect) {
  testSpeedSelect.value = String(testSpeedMultiplier);
  testSpeedSelect.addEventListener('change', (e) => {
    testSpeedMultiplier = parseInt(e.target.value, 10) || 50;
    if (isTestingAccount()) initTrack();
  });
}

// ── Saved Places ────────────────────────────────────
function initPlaces() {
  function renderPlaces() {
    const u = getUser();
    const grid = document.getElementById('places-grid');
    grid.innerHTML = (u.savedPlaces||[]).map((p, i) => `
      <div class="place-card">
        <div class="place-card-icon">${p.icon}</div>
        <div class="place-card-name">${p.name}</div>
        <div class="place-card-addr">${p.address || 'No address set'}</div>
        <div class="place-card-actions">
          <button class="place-action-btn" onclick="setBookTo('${p.address}')">Book Here</button>
          <button class="place-action-btn" style="color:#dc2626;" onclick="deletePlace(${i})">Remove</button>
        </div>
      </div>`).join('') +
      `<div class="place-card place-add-card" id="add-place-trigger">
        <div class="place-add-icon">＋</div>Add a Place
      </div>`;
    document.getElementById('add-place-trigger')?.addEventListener('click', openPlaceModal);
  }
  renderPlaces();
  window._renderPlaces = renderPlaces;

  document.getElementById('add-place-btn').addEventListener('click', openPlaceModal);
}

function setBookTo(address) {
  document.getElementById('book-to').value = address;
  showView('book');
}

function deletePlace(idx) {
  const u = getUser();
  u.savedPlaces.splice(idx, 1);
  saveUser(u);
  window._renderPlaces?.();
}

// ── Notifications ───────────────────────────────────
function initNotifications() {
  function renderNotifs() {
    const u = getUser();
    const nl = document.getElementById('notif-list');
    const notifs = u.notifications || [];
    if (!notifs.length) { nl.innerHTML = `<div style="text-align:center;padding:48px;color:var(--gray-400);">No notifications yet.</div>`; return; }
    const iconMap = { reminder:'🔔', promo:'🎁', completed:'✅', booked:'🚗', welcome:'👋' };
    const bgMap   = { reminder:'#fefce8', promo:'#fdf4ff', completed:'#f0fdf4', booked:'#eff6ff', welcome:'#f0fdf4' };
    nl.innerHTML = notifs.map((n,i) => `
      <div class="notif-item ${n.read?'':'unread'}" onclick="markRead(${i})">
        <div class="notif-icon" style="background:${bgMap[n.type]||'#f1f5f9'}">${iconMap[n.type]||'📢'}</div>
        <div class="notif-content">
          <div class="notif-text">${n.text}</div>
          <div class="notif-time">${n.time}</div>
        </div>
        ${!n.read ? '<div class="notif-unread-dot"></div>' : ''}
      </div>`).join('');
    const unread = notifs.filter(n=>!n.read).length;
    document.getElementById('notif-badge').textContent = unread || '';
    document.getElementById('notif-badge').style.display = unread ? '' : 'none';
    document.getElementById('topbar-notif-badge').textContent = unread || '';
    document.getElementById('topbar-notif-badge').style.display = unread ? '' : 'none';
  }
  renderNotifs();
  window._renderNotifs = renderNotifs;

  document.getElementById('mark-all-read').addEventListener('click', () => {
    const u = getUser();
    (u.notifications||[]).forEach(n => n.read = true);
    saveUser(u);
    renderNotifs();
  });
}

function markRead(idx) {
  const u = getUser();
  if (u.notifications[idx]) u.notifications[idx].read = true;
  saveUser(u);
  window._renderNotifs?.();
}

// ── Billing ─────────────────────────────────────────
function initBilling() {
  const u = getUser();
  document.getElementById('billing-insurance-name').textContent = u.insurance || 'No insurance on file';
  document.getElementById('billing-member-id').textContent = u.memberId ? 'Member ID: ' + u.memberId : 'Add member ID in profile';

  const completed = (u.rides||[]).filter(r=>r.status==='completed');
  const thisMonth = completed.filter(r => { const d=new Date(r.date); const n=new Date(); return d.getMonth()===n.getMonth()&&d.getFullYear()===n.getFullYear(); });
  const total = thisMonth.reduce((s,r)=>s+r.price,0);
  const covered = Math.min(total, 30);
  document.getElementById('bill-rides').textContent = thisMonth.length;
  document.getElementById('bill-total').textContent = '$'+total.toFixed(2);
  document.getElementById('bill-covered').textContent = '$'+covered.toFixed(2);
  document.getElementById('bill-cost').textContent = '$'+(total-covered).toFixed(2);

  // Receipts
  const rl = document.getElementById('receipts-list');
  const icons = { 'Medical Appointment':'🏥','Physical Therapy':'🏃','Pharmacy':'💊','Grocery Shopping':'🛒','Social Activity':'👥','Shopping':'🛍️','Other':'🚗' };
  rl.innerHTML = completed.slice(0,5).map(r => {
    const d = new Date(r.date);
    return `<div class="receipt-row">
      <div class="receipt-icon" style="background:var(--gray-100)">${icons[r.purpose]||'🚗'}</div>
      <div class="receipt-info">
        <div class="receipt-title">${r.to.split(',')[0]}</div>
        <div class="receipt-sub">${d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})} · ${r.purpose}</div>
      </div>
      <div>
        <div class="receipt-amount">$${r.price.toFixed(2)}</div>
        <div class="receipt-dl">Download</div>
      </div>
    </div>`;
  }).join('') || '<p style="color:var(--gray-400);font-size:.875rem;padding:16px 0;">No receipts yet.</p>';
}

// ── Profile ─────────────────────────────────────────
function initProfile() {
  const u = getUser();
  document.getElementById('p-first').value     = u.firstName  || '';
  document.getElementById('p-last').value      = u.lastName   || '';
  document.getElementById('p-email').value     = u.email      || '';
  document.getElementById('p-phone').value     = u.phone      || '';
  document.getElementById('p-dob').value       = u.dob        || '';
  document.getElementById('p-wheelchair').checked = u.wheelchair  || false;
  document.getElementById('p-walker').checked     = u.walker      || false;
  document.getElementById('p-assist').checked     = u.driverAssist|| false;
  document.getElementById('p-oxygen').checked     = u.oxygen      || false;
  document.getElementById('p-insurance').value = u.insurance  || '';
  document.getElementById('p-member-id').value = u.memberId   || '';
  document.getElementById('p-emg-name').value  = u.emergencyName  || '';
  document.getElementById('p-emg-phone').value = u.emergencyPhone || '';
  document.getElementById('p-emg-rel').value   = u.emergencyRel   || '';

  function updateEmgPreview() {
    const name = document.getElementById('p-emg-name').value;
    const phone= document.getElementById('p-emg-phone').value;
    const rel  = document.getElementById('p-emg-rel').value;
    const el   = document.getElementById('emg-preview');
    if (name) el.innerHTML = `🚨 <strong>${name}</strong> (${rel}) · ${phone}`;
    else el.innerHTML = '';
  }
  ['p-emg-name','p-emg-phone','p-emg-rel'].forEach(id => document.getElementById(id).addEventListener('input', updateEmgPreview));
  updateEmgPreview();

  document.getElementById('save-profile-btn').addEventListener('click', () => {
    const u2 = getUser();
    u2.firstName    = document.getElementById('p-first').value;
    u2.lastName     = document.getElementById('p-last').value;
    u2.phone        = document.getElementById('p-phone').value;
    u2.dob          = document.getElementById('p-dob').value;
    u2.wheelchair   = document.getElementById('p-wheelchair').checked;
    u2.walker       = document.getElementById('p-walker').checked;
    u2.driverAssist = document.getElementById('p-assist').checked;
    u2.oxygen       = document.getElementById('p-oxygen').checked;
    u2.insurance    = document.getElementById('p-insurance').value;
    u2.memberId     = document.getElementById('p-member-id').value;
    u2.emergencyName  = document.getElementById('p-emg-name').value;
    u2.emergencyPhone = document.getElementById('p-emg-phone').value;
    u2.emergencyRel   = document.getElementById('p-emg-rel').value;
    saveUser(u2);
    initUserInfo();
    initBilling();
    showSaveToast();
  });
}

// ── Rate Ride Modal ─────────────────────────────────
let rateRideId = null;
let rateVal    = 0;

function openRateModal(rideId, driverName) {
  rateRideId = rideId; rateVal = 0;
  document.getElementById('rate-driver-name').textContent = `How was your ride with ${driverName}?`;
  document.querySelectorAll('.star-rating span').forEach(s => s.classList.remove('active'));
  document.getElementById('rate-modal').style.display = 'flex';
}

document.querySelectorAll('.star-rating span').forEach(star => {
  star.addEventListener('click', () => {
    rateVal = parseInt(star.dataset.val);
    document.querySelectorAll('.star-rating span').forEach(s => s.classList.toggle('active', parseInt(s.dataset.val) <= rateVal));
  });
});

document.getElementById('rate-submit').addEventListener('click', () => {
  if (!rateRideId) return;
  const u = getUser();
  const ride = u.rides.find(r => r.id === rateRideId);
  if (ride) ride.rating = rateVal || 5;
  saveUser(u);
  document.getElementById('rate-modal').style.display = 'none';
  initOverview();
  initRides();
});
document.getElementById('rate-cancel').addEventListener('click', () => document.getElementById('rate-modal').style.display = 'none');
document.getElementById('rate-modal').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.style.display = 'none'; });

// ── Place Modal ─────────────────────────────────────
let selectedIcon = '🏠';

function openPlaceModal() {
  document.getElementById('place-label').value = '';
  document.getElementById('place-address').value = '';
  selectedIcon = '🏠';
  document.querySelectorAll('.icon-pick').forEach(i => i.classList.toggle('selected', i.dataset.icon === '🏠'));
  document.getElementById('place-modal').style.display = 'flex';
}

document.querySelectorAll('.icon-pick').forEach(ic => {
  ic.addEventListener('click', () => {
    selectedIcon = ic.dataset.icon;
    document.querySelectorAll('.icon-pick').forEach(i => i.classList.remove('selected'));
    ic.classList.add('selected');
  });
});

document.getElementById('place-save').addEventListener('click', () => {
  const label = document.getElementById('place-label').value.trim();
  const addr  = document.getElementById('place-address').value.trim();
  if (!label) return;
  const u = getUser();
  u.savedPlaces = u.savedPlaces || [];
  u.savedPlaces.push({ name: label, address: addr, icon: selectedIcon });
  saveUser(u);
  document.getElementById('place-modal').style.display = 'none';
  window._renderPlaces?.();
  initBook();
});
document.getElementById('place-cancel').addEventListener('click', () => document.getElementById('place-modal').style.display = 'none');
document.getElementById('place-modal').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.style.display = 'none'; });

// ── Cancel Ride ─────────────────────────────────────
function cancelRide(rideId) {
  if (!confirm('Cancel this ride?')) return;
  const u = getUser();
  const ride = u.rides.find(r => r.id === rideId);
  if (ride) ride.status = 'cancelled';
  if (state.trackedRideId === rideId) state.trackedRideId = null;
  saveUser(u);
  initOverview();
  initRides();
  initTrack();
}

function bookAgain(rideId) {
  const u = getUser();
  const ride = (u.rides || []).find((r) => r.id === rideId);
  if (!ride) return;
  showView('book');
  document.getElementById('book-from').value = ride.from || '';
  document.getElementById('book-to').value = ride.to || '';
  document.getElementById('book-purpose').value = ride.purpose || 'Other';
  document.getElementById('book-wheelchair').checked = Boolean(ride.wheelchair);
  document.getElementById('book-assist').checked = Boolean(ride.assistance);
  document.getElementById('book-oxygen').checked = Boolean(ride.oxygen);
  document.getElementById('book-walker').checked = Boolean(ride.walker);
  document.getElementById('book-date').focus();
}

// ── Toast ────────────────────────────────────────────
function showSaveToast() {
  let toast = document.getElementById('save-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'save-toast';
    toast.style.cssText = 'position:fixed;bottom:28px;right:28px;background:#1e293b;color:#fff;padding:12px 22px;border-radius:10px;font-size:.875rem;font-weight:600;z-index:999;box-shadow:0 8px 24px rgba(0,0,0,.2);transition:opacity .3s;';
    document.body.appendChild(toast);
  }
  toast.textContent = '✓ Changes saved';
  toast.style.opacity = '1';
  setTimeout(() => toast.style.opacity = '0', 2500);
}

// ── Helpers ──────────────────────────────────────────
function formatTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2,'0')} ${h < 12 ? 'AM' : 'PM'}`;
}
function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

// ── Boot ─────────────────────────────────────────────
async function boot() {
  try {
    state.user = await api('/api/users/me');
  } catch (_) {
    localStorage.removeItem('cp_token');
    window.location.href = '/login';
    return;
  }

  initUserInfo();
  initOverview();
  initRides();
  initBook();
  initTrack();
  initPlaces();
  initNotifications();
  initBilling();
  initProfile();
  showView('overview');
}

boot();
