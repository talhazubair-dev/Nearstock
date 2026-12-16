const mapWidth = 800;
const mapHeight = 460;

const colors = {
  ground: '#e9eee2', park: '#d3e5c8', field: '#dee9d5', boundary: '#cadbc2',
  building: '#d9e1d3', water: '#c9dfde', roadEdge: '#d9e1d5', road: '#fafbf5',
  dark: '#28563d', route: '#2e7d52', origin: '#355eae', out: '#a45e3d',
};

let leafletPromise = null;
let mapLibrePromise = null;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch =>
    ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[ch]);
}

function formatDistance(meters) {
  return meters < 1000 ? `${Math.round(meters)} m` : `${+(meters / 1000).toFixed(2)} km`;
}

function formatMoney(paisa) {
  return 'Rs ' + new Intl.NumberFormat('en-PK', {
    minimumFractionDigits: paisa % 100 ? 2 : 0, maximumFractionDigits: 2,
  }).format(paisa / 100);
}

function hasGeoCoordinates(data) {
  return Array.isArray(data?.nodes) && data.nodes.some(n => Number.isFinite(n.lat) && Number.isFinite(n.lng));
}

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const rad = d => d * Math.PI / 180;
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

const routeCache = new Map();
const distanceCache = new Map();

function coordKey(point) {
  return `${Number(point.lat).toFixed(5)},${Number(point.lng).toFixed(5)}`;
}

async function fetchJsonWithTimeout(url, timeoutMs = 5500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {signal: controller.signal});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function formatManeuver(step) {
  const road = (step.name || '').trim();
  const type = step.maneuver?.type || '';
  const mod = (step.maneuver?.modifier || '').replace(/_/g, ' ');
  if (type === 'depart') return road ? `Start on ${road}` : 'Start on local road';
  if (type === 'roundabout' || type === 'rotary') {
    const exit = step.maneuver?.exit ? ` (exit ${step.maneuver.exit})` : '';
    return road ? `At roundabout${exit}, take ${road}` : `Take roundabout${exit}`;
  }
  if (type === 'turn' || type === 'end of road' || type === 'fork' || type === 'merge') {
    const action = mod ? `Turn ${mod}` : 'Turn';
    return road ? `${action} onto ${road}` : action;
  }
  if (type === 'continue' || type === 'new name') {
    return road ? `Continue onto ${road}` : 'Continue straight';
  }
  return road ? `Follow ${road}` : 'Continue along road';
}

function parseOsrmSteps(leg) {
  const raw = Array.isArray(leg?.steps) ? leg.steps : [];
  const merged = [];
  for (const step of raw) {
    if (step.maneuver?.type === 'arrive') continue;
    const meters = Math.round(step.distance || 0);
    if (meters <= 0) continue;
    const road = (step.name || '').trim();
    const text = formatManeuver(step);
    const prev = merged[merged.length - 1];
    if (prev && road && prev.road === road && step.maneuver?.type !== 'roundabout') {
      prev.meters += meters;
    } else {
      merged.push({road, text, meters});
    }
  }
  return merged;
}

function lahoreTrafficFactor(now = new Date()) {
  const pktHour = (now.getUTCHours() + 5 + now.getUTCMinutes() / 60) % 24;
  if (pktHour >= 23 || pktHour < 7) return 1.18;
  if ((pktHour >= 7.5 && pktHour < 10.5) || (pktHour >= 16.5 && pktHour < 21.0)) return 1.56;
  return 1.40;
}

function estimateCityDriveSeconds(distanceMeters, osrmDurationSeconds) {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return 0;
  const factor = lahoreTrafficFactor();
  if (Number.isFinite(osrmDurationSeconds) && osrmDurationSeconds > 0) {
    return Math.max(30, Math.round(osrmDurationSeconds * factor + Math.min(25, Math.max(8, distanceMeters / 250))));
  }
  return Math.max(30, Math.round((distanceMeters / 8.5) * (factor / 1.40) + 15));
}

function fetchGoogleDistanceMatrix(origin, destinations) {
  const g = window.google;
  if (!g?.maps?.DistanceMatrixService || !destinations.length) return Promise.resolve(null);
  return new Promise(resolve => {
    const svc = new g.maps.DistanceMatrixService();
    const batch = destinations.slice(0, 25);
    svc.getDistanceMatrix({
      origins: [{lat: origin.lat, lng: origin.lng}],
      destinations: batch.map(d => ({lat: d.lat, lng: d.lng})),
      travelMode: g.maps.TravelMode.DRIVING,
      drivingOptions: {departureTime: new Date(), trafficModel: g.maps.TrafficModel?.BEST_GUESS || 'bestguess'},
    }, (response, status) => {
      if (status !== 'OK' || !response?.rows?.[0]?.elements) {
        resolve(null);
        return;
      }
      const out = [];
      response.rows[0].elements.forEach((el, idx) => {
        if (el?.status === 'OK' && Number.isFinite(el.distance?.value)) {
          const distance = Math.round(el.distance.value);
          const duration = Math.round(el.duration_in_traffic?.value || el.duration?.value || estimateCityDriveSeconds(distance, 0));
          out.push({id: batch[idx].id, distance, duration, source: 'google'});
        }
      });
      resolve(out.length ? out : null);
    });
  });
}

export async function fetchRoadRoute(origin, destination) {
  if (!origin || !destination || !Number.isFinite(origin.lat) || !Number.isFinite(destination.lat)) return null;
  const key = `${coordKey(origin)}->${coordKey(destination)}`;
  if (routeCache.has(key)) return routeCache.get(key);
  if (window.google?.maps?.DirectionsService) {
    const gRoute = await fetchGoogleDirectionsRoute(origin, destination);
    if (gRoute) {
      routeCache.set(key, gRoute);
      distanceCache.set(key, {distance: gRoute.distance, duration: gRoute.duration, source: 'google'});
      return gRoute;
    }
  }
  // Tier 1/2: Server-side routing API (Google Maps Routes API v2 live traffic when configured, else calibrated OSRM+Valhalla)
  try {
    const apiUrl = `/api/route?oLat=${encodeURIComponent(origin.lat)}&oLng=${encodeURIComponent(origin.lng)}&dLat=${encodeURIComponent(destination.lat)}&dLng=${encodeURIComponent(destination.lng)}`;
    const payload = await fetchJsonWithTimeout(apiUrl, 6500);
    if (payload && Number.isFinite(payload.distance) && Array.isArray(payload.coords)) {
      const parsed = {
        distance: Math.round(payload.distance),
        duration: Math.round(payload.duration || estimateCityDriveSeconds(payload.distance, 0)),
        coords: payload.coords,
        steps: Array.isArray(payload.steps) ? payload.steps : [],
        source: payload.source || 'calibrated-road',
      };
      routeCache.set(key, parsed);
      distanceCache.set(key, {distance: parsed.distance, duration: parsed.duration, source: parsed.source});
      return parsed;
    }
  } catch {}
  // Fallback for standalone local C++ binary without /api/route
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson&steps=true`;
    const payload = await fetchJsonWithTimeout(url, 5500);
    const route = payload?.routes?.[0];
    if (!route || !Number.isFinite(route.distance)) return null;
    const coords = (route.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng]);
    const distance = Math.round(route.distance);
    const parsed = {
      distance,
      duration: estimateCityDriveSeconds(distance, route.duration),
      coords,
      steps: parseOsrmSteps(route.legs?.[0]),
      source: 'calibrated-road',
    };
    routeCache.set(key, parsed);
    distanceCache.set(key, {distance: parsed.distance, duration: parsed.duration, source: parsed.source});
    return parsed;
  } catch {
    return null;
  }
}

export async function fetchRoadDistances(origin, destinations) {
  const output = new Map();
  if (!origin || !Number.isFinite(origin.lat) || !destinations?.length) return output;
  const missing = [];
  for (const dest of destinations) {
    if (!dest || !Number.isFinite(dest.lat)) continue;
    const key = `${coordKey(origin)}->${coordKey(dest)}`;
    if (distanceCache.has(key)) {
      output.set(dest.id, distanceCache.get(key));
    } else if (!missing.some(item => item.id === dest.id)) {
      missing.push(dest);
    }
  }
  if (!missing.length) return output;

  if (window.google?.maps?.DistanceMatrixService) {
    const gEntries = await fetchGoogleDistanceMatrix(origin, missing);
    if (gEntries?.length) {
      for (const entry of gEntries) {
        const dest = missing.find(d => d.id === entry.id);
        if (dest) {
          const val = {distance: entry.distance, duration: entry.duration, source: 'google'};
          distanceCache.set(`${coordKey(origin)}->${coordKey(dest)}`, val);
          output.set(dest.id, val);
        }
      }
      if (output.size >= missing.length) return output;
    }
  }

  // Server-side batch matrix (Google Maps Routes API v2 live traffic when configured, else calibrated server OSRM)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    try {
      const response = await fetch('/api/distance-matrix', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          origin: {lat: origin.lat, lng: origin.lng},
          destinations: missing.map(d => ({id: d.id, lat: d.lat, lng: d.lng})),
        }),
        signal: controller.signal,
      });
      if (response.ok) {
        const payload = await response.json();
        if (Array.isArray(payload?.entries) && payload.entries.length) {
          for (const item of payload.entries) {
            const dest = missing.find(d => d.id === item.id);
            if (dest && Number.isFinite(item.distance)) {
              const val = {
                distance: Math.round(item.distance),
                duration: Math.round(item.duration || estimateCityDriveSeconds(item.distance, 0)),
                source: item.source || payload.source || 'calibrated-road',
              };
              distanceCache.set(`${coordKey(origin)}->${coordKey(dest)}`, val);
              output.set(dest.id, val);
            }
          }
          if (output.size) return output;
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {}

  // Fallback for standalone local C++ binary
  try {
    const coords = [`${origin.lng},${origin.lat}`, ...missing.map(d => `${d.lng},${d.lat}`)].join(';');
    const url = `https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&annotations=distance,duration`;
    const payload = await fetchJsonWithTimeout(url, 5500);
    const distances = payload?.distances?.[0] || [];
    const durations = payload?.durations?.[0] || [];
    missing.forEach((dest, index) => {
      const dist = distances[index + 1];
      const dur = durations[index + 1];
      if (Number.isFinite(dist)) {
        const roundedDist = Math.round(dist);
        const entry = {distance: roundedDist, duration: estimateCityDriveSeconds(roundedDist, dur), source: 'calibrated-road'};
        distanceCache.set(`${coordKey(origin)}->${coordKey(dest)}`, entry);
        output.set(dest.id, entry);
      }
    });
  } catch {}
  return output;
}

export function googleMapsDirectionsUrl(origin, destination, label = '') {
  if (origin && Number.isFinite(origin.lat) && destination && Number.isFinite(destination.lat)) {
    return `https://www.google.com/maps/dir/?api=1&origin=${origin.lat},${origin.lng}&destination=${destination.lat},${destination.lng}&travelmode=driving`;
  }
  if (destination && Number.isFinite(destination.lat)) {
    const q = label ? `${label} ${destination.lat},${destination.lng}` : `${destination.lat},${destination.lng}`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
  }
  return '';
}

function resolveOrigin(overlay, nodes, defaultNodeId) {
  const custom = overlay?.customOrigin;
  if (custom && Number.isFinite(custom.lat) && Number.isFinite(custom.lng)) {
    return {
      id: null,
      lat: custom.lat,
      lng: custom.lng,
      name: custom.label || 'Your location',
      area: custom.outsideCoverage ? 'Outside Lahore coverage' : (custom.area || ''),
      isCustom: true,
      outsideCoverage: Boolean(custom.outsideCoverage),
    };
  }
  return nodes.get(overlay?.start ?? defaultNodeId) || null;
}

function shopPopupHtml(shop, node, origin, match = null) {
  const dirUrl = googleMapsDirectionsUrl(origin, node, shop.name);
  const shownDistance = match ? (match.roadDistance ?? match.distance) : 0;
  const stockLine = match
    ? `<div class="mp-meta">${match.listing.quantity > 0
        ? `<span class="mp-pill in">${match.listing.quantity} in stock</span>`
        : `<span class="mp-pill out">${match.listing.quantity === null ? 'Stock unconfirmed' : 'Out of stock'}</span>`}
       <span>${formatMoney(match.listing.price)}</span> · <span>${formatDistance(shownDistance)}</span></div>`
    : `<div class="mp-meta"><span class="mp-pill neutral">${escapeHtml(shop.category)}</span></div>`;
  return `<div class="map-popup">
    <strong class="mp-title">${escapeHtml(shop.name)}</strong>
    <p class="mp-sub">${escapeHtml(node.name)}${node.area ? `, ${escapeHtml(node.area)}` : ''}</p>
    ${stockLine}
    ${dirUrl ? `<a class="mp-link" href="${escapeHtml(dirUrl)}" target="_blank" rel="noopener noreferrer">Open in Google Maps ↗</a>` : ''}
  </div>`;
}

// ---------- Lightweight Leaflet Loader (visual map tiles only) ----------

function injectStylesheet(href) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`link[href="${href}"]`)) { resolve(); return; }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = () => resolve();
    link.onerror = () => reject(new Error('Stylesheet failed to load'));
    document.head.appendChild(link);
  });
}

function injectScript(src, timeoutMs = 6500) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      script.remove();
      reject(new Error('Script timed out'));
    }, timeoutMs);
    script.src = src;
    script.async = true;
    script.onload = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      script.remove();
      reject(new Error('Script failed to load'));
    };
    document.head.appendChild(script);
  });
}

function hasWebGLSupport() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

let rtlPluginRegistered = false;
function ensureMapLibreRtl(maplibregl) {
  if (rtlPluginRegistered || typeof maplibregl?.setRTLTextPlugin !== 'function') return;
  rtlPluginRegistered = true;
  try {
    const status = typeof maplibregl.getRTLTextPluginStatus === 'function'
      ? maplibregl.getRTLTextPluginStatus()
      : 'unavailable';
    if (status === 'unavailable') {
      maplibregl.setRTLTextPlugin(
        'https://cdn.jsdelivr.net/npm/@mapbox/mapbox-gl-rtl-text@0.2.3/mapbox-gl-rtl-text.min.js',
        true,
      );
    }
  } catch {}
}

function loadMapLibre() {
  if (window.maplibregl) {
    ensureMapLibreRtl(window.maplibregl);
    return Promise.resolve(window.maplibregl);
  }
  if (mapLibrePromise) return mapLibrePromise;
  const cdns = [
    ['https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.css', 'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.js'],
    ['https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css', 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js'],
  ];
  mapLibrePromise = (async () => {
    for (const [css, js] of cdns) {
      try {
        await injectStylesheet(css);
        await injectScript(js, 5500);
        if (window.maplibregl) {
          ensureMapLibreRtl(window.maplibregl);
          return window.maplibregl;
        }
      } catch {}
    }
    mapLibrePromise = null;
    throw new Error('MapLibre unavailable');
  })();
  return mapLibrePromise;
}

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;
  const cdns = [
    ['https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css', 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js'],
    ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css', 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js'],
    ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'],
  ];
  leafletPromise = (async () => {
    for (const [css, js] of cdns) {
      try {
        await injectStylesheet(css);
        await injectScript(js, 4000);
        if (window.L) return window.L;
      } catch {}
    }
    leafletPromise = null;
    throw new Error('Offline map fallback');
  })();
  return leafletPromise;
}

// ---------- Offline Schematic Canvas Renderer (Fallback & Gulshan Colony) ----------

function rounded(context, x, y, width, height, radius, color) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  context.fillStyle = color;
  context.fill();
}

function roadLine(context, coordinates, color, width, dash = []) {
  if (!coordinates.length) return;
  context.beginPath();
  coordinates.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
  context.strokeStyle = color;
  context.lineWidth = width;
  context.setLineDash(dash);
  context.stroke();
  context.setLineDash([]);
}

function tree(context, x, y, radius) {
  context.fillStyle = '#b8d1aa';
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = '#c7ddbc';
  context.beginPath();
  context.arc(x - 1, y - 2, radius - 2, 0, Math.PI * 2);
  context.fill();
}

function landscape(context) {
  context.fillStyle = colors.ground;
  context.fillRect(-100, -100, 1000, 660);
  rounded(context, 173, 178, 109, 97, 17, colors.park);
  rounded(context, 496, 177, 110, 98, 22, colors.park);
  rounded(context, 320, 49, 109, 77, 18, colors.field);
  rounded(context, 643, 311, 85, 115, 18, colors.field);
  rounded(context, 25, 308, 100, 113, 21, colors.park);
  context.beginPath();
  context.moveTo(667, -60);
  context.bezierCurveTo(597, 51, 727, 52, 736, 136);
  context.bezierCurveTo(740, 195, 773, 237, 867, 222);
  context.strokeStyle = '#d9e9e3';
  context.lineWidth = 76;
  context.stroke();
  context.strokeStyle = colors.water;
  context.lineWidth = 55;
  context.stroke();
  for (const [x, y, radius] of [[193,198,7],[215,204,6],[253,198,8],[512,196,6],[544,204,8],[584,197,9],
                                [75,335,8],[95,349,8],[650,337,7],[335,82,8]]) {
    tree(context, x, y, radius);
  }
}

function canvasText(context, label, x, y, size = 10) {
  context.font = '700 ' + size + 'px DM Sans, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#6c826e';
  context.fillText(label, x, y);
}

function mapLabel(context, label, x, y, color) {
  context.font = '700 13px DM Sans, sans-serif';
  const width = context.measureText(label).width + 17;
  rounded(context, x - width / 2, y, width, 24, 7, '#fcfdf8');
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = color;
  context.fillText(label, x, y + 12);
}

function canvasMarker(context, point, color, kind) {
  const {x, y} = point;
  context.save();
  context.shadowColor = '#29412b35';
  context.shadowBlur = 8;
  context.shadowOffsetY = 3;
  context.beginPath();
  context.arc(x, y, 15, 0, Math.PI * 2);
  context.fillStyle = color;
  context.fill();
  context.restore();
  context.strokeStyle = '#fcfdf9';
  context.lineWidth = 2.5;
  context.stroke();
  context.strokeStyle = '#fcfdf9';
  context.fillStyle = '#fcfdf9';
  context.lineWidth = 1.65;
  if (kind === 'store') {
    rounded(context, x - 5, y - 1, 10, 6, 1, '#fcfdf9');
    context.strokeRect(x - 5.5, y - 5, 11, 3);
    context.fillStyle = color;
    context.fillRect(x - 1, y + 2, 2, 4);
  } else if (kind === 'out') {
    roadLine(context, [[x - 4, y], [x + 4, y]], '#fcfdf9', 2);
  } else {
    context.beginPath();
    context.arc(x, y, 4, 0, Math.PI * 2);
    context.fill();
  }
}

function drawStockRoute(context, overlay, nodes, project, width, city = false) {
  const pointFor = id => project(nodes.get(id));
  if (overlay.match) {
    const route = overlay.match.path.map(id => {
      const {x, y} = pointFor(id);
      return [x, y];
    });
    roadLine(context, route, '#f8fdf2', 13);
    roadLine(context, route, colors.route, 7);
  }
  const labelOffset = !city && width < 480 ? -45 : 20;
  const origin = nodes.has(overlay.start) ? pointFor(overlay.start) : null;
  if (origin) {
    canvasMarker(context, origin, colors.origin, 'origin');
    if (overlay.hero) mapLabel(context, 'Starting point', origin.x, origin.y + labelOffset, colors.origin);
  }
  if (overlay.nearest && overlay.nearest.listing.quantity <= 0 && overlay.nearest.shop.node !== overlay.start) {
    const point = pointFor(overlay.nearest.shop.node);
    canvasMarker(context, point, colors.out, 'out');
    if (overlay.hero) {
      mapLabel(context, overlay.nearest.listing.quantity === null ? 'Unconfirmed' : 'Out of stock',
        point.x, point.y + (city ? -45 : labelOffset), colors.out);
    }
  }
  if (overlay.match) {
    const point = pointFor(overlay.match.shop.node);
    const available = overlay.match.listing.quantity > 0;
    if (overlay.match.shop.node !== overlay.start) {
      canvasMarker(context, point, available ? colors.dark : colors.out, available ? 'store' : 'out');
    }
    if (overlay.hero && available) mapLabel(context, 'In stock', point.x, point.y - 45, colors.dark);
  }
}

function canvasBounds(points) {
  return {
    left: Math.min(...points.map(p => p.x)),
    top: Math.min(...points.map(p => p.y)),
    right: Math.max(...points.map(p => p.x)),
    bottom: Math.max(...points.map(p => p.y)),
  };
}

function createCanvasEngine(container, data, nodes, shopNodes, groups, initial) {
  container.innerHTML = '';
  const canvas = document.createElement('canvas');
  canvas.className = 'fallback-canvas';
  container.appendChild(canvas);
  const context = canvas.getContext('2d');
  let overlay = initial;
  let magnification = 1;

  function paint() {
    if (!canvas.isConnected) return;
    const {width, height} = container.getBoundingClientRect();
    if (!width || !height) return;
    const density = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    context.lineJoin = 'round';
    context.lineCap = 'round';
    if (data.mapStyle === 'city') {
      context.setTransform(density, 0, 0, density, 0, 0);
      const origin = nodes.get(overlay.start ?? data.defaultNode);
      const focus = [...(groups.get(origin.area) ?? [origin])];
      for (const match of [overlay.nearest, overlay.match]) {
        if (match) focus.push(...match.path.map(id => nodes.get(id)));
      }
      const view = canvasBounds(focus);
      const scale = Math.min(width / (view.right - view.left + 32), height / (view.bottom - view.top + 30)) * magnification;
      const centerX = (view.left + view.right) / 2;
      const centerY = (view.top + view.bottom) / 2;
      const project = node => ({x: width / 2 + (node.x - centerX) * scale, y: height / 2 + (node.y - centerY) * scale});
      context.fillStyle = colors.ground;
      context.fillRect(0, 0, width, height);
      for (const locations of groups.values()) {
        const area = canvasBounds(locations.map(project));
        if (area.right < -35 || area.left > width + 35 || area.bottom < -35 || area.top > height + 35) continue;
        rounded(context, area.left - 22, area.top - 20, area.right - area.left + 44, area.bottom - area.top + 40, 14, colors.field);
      }
      for (const road of data.roads) {
        const from = project(nodes.get(road.from)), to = project(nodes.get(road.to));
        roadLine(context, [[from.x, from.y], [to.x, to.y]], colors.roadEdge, 11);
        roadLine(context, [[from.x, from.y], [to.x, to.y]], colors.road, 8);
      }
      for (const [name, locations] of groups) {
        const area = canvasBounds(locations.map(project));
        canvasText(context, name.toUpperCase(), (area.left + area.right) / 2, area.top - 24, 10);
      }
      for (const id of shopNodes) {
        const {x, y} = project(nodes.get(id));
        context.beginPath();
        context.arc(x, y, 4.5, 0, Math.PI * 2);
        context.fillStyle = '#90a78b';
        context.fill();
        context.strokeStyle = '#fbfdf7';
        context.lineWidth = 2;
        context.stroke();
      }
      drawStockRoute(context, overlay, nodes, project, width, true);
      return;
    }
    const scale = Math.max(width / mapWidth, height / mapHeight) * magnification;
    const center = magnification > 1 && overlay.match ? nodes.get(overlay.match.shop.node) : {x: 400, y: 230};
    context.setTransform(scale * density, 0, 0, scale * density,
      (width / 2 - center.x * scale) * density, (height / 2 - center.y * scale) * density);
    landscape(context);
    for (const road of data.roads) {
      const from = nodes.get(road.from), to = nodes.get(road.to);
      roadLine(context, [[from.x, from.y], [to.x, to.y]], colors.roadEdge, 15);
      roadLine(context, [[from.x, from.y], [to.x, to.y]], colors.road, 11);
    }
    canvasText(context, 'GULSHAN PARK', 227, 224);
    canvasText(context, 'SCHOOL GARDEN', 553, 232);
    canvasText(context, 'Maple Street', 383, 288);
    drawStockRoute(context, overlay, nodes, n => n, width);
  }

  const observer = new ResizeObserver(paint);
  observer.observe(container);
  document.fonts.ready.then(paint);
  paint();

  return {
    update(next) { overlay = next; magnification = 1; paint(); },
    zoom(delta) { magnification = Math.min(2, Math.max(1, magnification + delta)); paint(); },
    setSatellite() {},
    fitAllLahore() {},
    setFullscreen() {},
    disconnect() { observer.disconnect(); },
  };
}

// ---------- Interactive Map Renderer (Plots C++ Dijkstra Graph & KD-Tree Results) ----------

function makePinHtml(kind, label = '') {
  const glyph = kind === 'origin'
    ? '<span class="ns-pin-dot"></span>'
    : kind === 'store'
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5"/><path d="M3 10l2-6h14l2 6"/><path d="M4 10v11h16V10"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 12h12"/></svg>';
  const badge = label ? `<span class="ns-pin-tag ${kind}">${escapeHtml(label)}</span>` : '';
  return `<div class="ns-pin ${kind}">${glyph}${badge}</div>`;
}

function makePin(L, kind, label = '') {
  return L.divIcon({
    className: 'ns-leaflet-icon',
    html: makePinHtml(kind, label),
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -16],
  });
}

function buildCircleGeoJson(lat, lng, radiusMeters, steps = 64) {
  const coords = [];
  const dLat = (radiusMeters / 6371000) * (180 / Math.PI);
  const dLng = dLat / Math.max(0.15, Math.cos(lat * Math.PI / 180));
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    coords.push([lng + dLng * Math.cos(theta), lat + dLat * Math.sin(theta)]);
  }
  return {
    type: 'Feature',
    geometry: {type: 'Polygon', coordinates: [coords]},
    properties: {},
  };
}

const LAHORE_LANDMARKS = [
  {name: 'NASTP (NIIT Lahore)', full: 'NASTP Institute of Information Technology · NASTP Delta', area: '69 Abid Majeed Rd, Cantt, Lahore', lat: 31.5222597, lng: 74.3901973, kind: 'edu'},
  {name: 'LUMS', full: 'Lahore University of Management Sciences', area: 'Sector U, DHA Phase 3', lat: 31.470326, lng: 74.409744, kind: 'edu'},
  {name: 'FAST-NUCES Lahore', full: 'National University of Computer & Emerging Sciences', area: '852-B Milaad St, Faisal Town', lat: 31.481500, lng: 74.303000, kind: 'edu'},
  {name: 'UMT Lahore', full: 'University of Management & Technology', area: 'C-II, Johar Town', lat: 31.451445, lng: 74.294085, kind: 'edu'},
  {name: 'UCP Lahore', full: 'University of Central Punjab', area: '1 Khayaban-e-Jinnah, Johar Town', lat: 31.447295, lng: 74.268077, kind: 'edu'},
  {name: 'Punjab University', full: 'University of the Punjab (Quaid-e-Azam Campus)', area: 'Canal Bank Rd, New Campus', lat: 31.493256, lng: 74.295028, kind: 'edu'},
  {name: 'UET Lahore', full: 'University of Engineering & Technology', area: 'G.T. Road, Baghbanpura', lat: 31.579934, lng: 74.354649, kind: 'edu'},
  {name: 'COMSATS Lahore', full: 'COMSATS University Islamabad, Lahore Campus', area: '1.5 km Defence Rd, Off Raiwind Rd', lat: 31.402261, lng: 74.209416, kind: 'edu'},
  {name: 'FCCU Lahore', full: 'Forman Christian College University', area: 'Zahoor Elahi Rd, Gulberg III', lat: 31.521485, lng: 74.333890, kind: 'edu'},
  {name: 'GCU Lahore', full: 'Government College University', area: 'Katchery Rd, Lower Mall', lat: 31.573152, lng: 74.308354, kind: 'edu'},
  {name: 'Arfa Tower · ITU', full: 'Arfa Software Technology Park & ITU', area: 'Ferozepur Rd, Model Town', lat: 31.476072, lng: 74.342623, kind: 'edu'},
  {name: 'Lahore Garrison Univ.', full: 'Lahore Garrison University', area: 'Sector C, DHA Phase 6', lat: 31.463900, lng: 74.442700, kind: 'edu'},
  {name: 'Kinnaird College', full: 'Kinnaird College for Women', area: '93 Jail Rd, GOR-I', lat: 31.537767, lng: 74.340485, kind: 'edu'},
  {name: 'Shaukat Khanum Hospital', full: 'Shaukat Khanum Memorial Cancer Hospital', area: '7A Block R3, Johar Town', lat: 31.448210, lng: 74.271850, kind: 'med'},
  {name: 'Doctors Hospital', full: 'Doctors Hospital & Medical Centre', area: '152-G/1 Canal Bank, Johar Town', lat: 31.479470, lng: 74.280021, kind: 'med'},
  {name: 'CMH Lahore', full: 'Combined Military Hospital', area: 'Abdur Rehman Rd, Lahore Cantt', lat: 31.541618, lng: 74.372196, kind: 'med'},
  {name: 'Emporium Mall', full: 'Nishat Emporium Mall', area: 'Abdul Haque Rd, Johar Town', lat: 31.466828, lng: 74.265847, kind: 'mall'},
  {name: 'Packages Mall', full: 'Packages Mall Lahore', area: 'Walton Rd, Nishtar Town', lat: 31.471391, lng: 74.356638, kind: 'mall'},
  {name: 'Fortress Square Mall', full: 'Fortress Square Shopping Mall', area: 'Fortress Stadium, Lahore Cantt', lat: 31.532358, lng: 74.363127, kind: 'mall'},
  {name: 'Dolmen Mall DHA', full: 'Dolmen Mall Lahore', area: 'DHA Phase 6', lat: 31.466899, lng: 74.435840, kind: 'mall'},
  {name: 'Allama Iqbal Intl Airport', full: 'Allama Iqbal International Airport (LHE)', area: 'Airport Rd, Lahore Cantt', lat: 31.519498, lng: 74.401024, kind: 'hub'},
];

const LAHORE_LANDMARKS_FC = {
  type: 'FeatureCollection',
  features: LAHORE_LANDMARKS.map((lm, idx) => ({
    type: 'Feature',
    geometry: {type: 'Point', coordinates: [lm.lng, lm.lat]},
    properties: {
      idx,
      name: lm.name,
      full: lm.full,
      area: lm.area,
      kind: lm.kind,
      color: lm.kind === 'edu' ? '#4f46e5' : lm.kind === 'med' ? '#dc2626' : lm.kind === 'mall' ? '#9333ea' : '#0284c7',
    },
  })),
};

function createMapLibreEngine(maplibregl, container, data, nodes, shopsByNode, options, reportStatus) {
  container.innerHTML = '';
  const mapEl = document.createElement('div');
  mapEl.className = 'real-map-canvas';
  container.appendChild(mapEl);

  const startPos = resolveOrigin(options, nodes, data.defaultNode) || [...nodes.values()][0];
  let satellite = false;
  let trafficOn = false;
  let darkMode = document.documentElement.dataset.theme === 'dark';
  let dockOpen = Boolean(options.dockOpen);
  let isFullscreen = false;
  let lastOverlay = options;
  let spotlightNodeId = null;
  let styleReady = false;
  let pendingFitCamera = false;
  let exitRecenterTimer = null;
  let activeMarkers = [];
  const markersByNode = new Map();

  const styleUrlFor = () => `/api/map-style?mode=${satellite ? 'satellite' : (darkMode ? 'dark' : 'light')}&traffic=${trafficOn ? 1 : 0}&v=4`;

  const map = new maplibregl.Map({
    container: mapEl,
    style: styleUrlFor(),
    center: [startPos.lng, startPos.lat],
    zoom: 15,
    minZoom: 2,
    maxZoom: 19,
    attributionControl: false,
    dragPan: true,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    cooperativeGestures: false,
    fadeDuration: 0,
    maxTileCacheSize: 256,
    refreshExpiredTiles: false,
  });

  // Disable built-in touch rotation/pinch so our atomic 2-finger pan + pinch handler owns touch cleanly
  map.touchZoomRotate.disable();
  if (options.hero) {
    map.scrollZoom.disable();
  }
  map.scrollZoom.setWheelZoomRate(1 / 180);
  map.scrollZoom.setZoomRate(1 / 60);

  // Unified Mouse + Trackpad + Two-Finger Touch Gestures (works identically on iPhone, Android, and Windows/Mac laptops!)
  const touchHint = document.createElement('div');
  touchHint.className = 'map-touch-hint';
  touchHint.textContent = 'Use two fingers to move the map';
  touchHint.setAttribute('aria-hidden', 'true');
  container.appendChild(touchHint);

  const showTouchHint = () => touchHint.classList.add('visible');
  const hideTouchHint = () => touchHint.classList.remove('visible');

  let singleStart = null;
  let pinchState = null;

  mapEl.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') map.dragPan.enable();
    else map.dragPan.disable();
  }, {capture: true});

  const getPinchMetrics = touches => {
    const t0 = touches[0];
    const t1 = touches[1];
    return {
      midX: (t0.clientX + t1.clientX) * 0.5,
      midY: (t0.clientY + t1.clientY) * 0.5,
      dist: Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY),
    };
  };

  mapEl.addEventListener('touchstart', event => {
    map.dragPan.disable();
    if (event.touches.length === 1) {
      pinchState = null;
      singleStart = {x: event.touches[0].clientX, y: event.touches[0].clientY};
    } else if (event.touches.length >= 2) {
      event.preventDefault();
      singleStart = null;
      hideTouchHint();
      const m = getPinchMetrics(event.touches);
      pinchState = {...m, startDist: m.dist, isPinching: false};
    }
  }, {passive: false, capture: true});

  mapEl.addEventListener('touchmove', event => {
    if (event.touches.length >= 2) {
      event.preventDefault();
      event.stopPropagation();
      singleStart = null;
      hideTouchHint();
      const next = getPinchMetrics(event.touches);
      if (pinchState) {
        const dx = next.midX - pinchState.midX;
        const dy = next.midY - pinchState.midY;
        if (!pinchState.isPinching && Math.abs(next.dist - pinchState.startDist) > 18) {
          pinchState.isPinching = true;
        }
        if (pinchState.isPinching && pinchState.dist > 8) {
          const scale = next.dist / pinchState.dist;
          if (Math.abs(scale - 1) > 0.003) {
            const rect = mapEl.getBoundingClientRect();
            const around = map.unproject([next.midX - rect.left, next.midY - rect.top]);
            const nextZoom = Math.min(19, Math.max(2, map.getZoom() + Math.log2(scale)));
            map.jumpTo({zoom: nextZoom, around});
          }
        }
        if (dx !== 0 || dy !== 0) {
          map.panBy([-dx, -dy], {animate: false});
        }
        pinchState.midX = next.midX;
        pinchState.midY = next.midY;
        pinchState.dist = next.dist;
      } else {
        pinchState = {...next, startDist: next.dist, isPinching: false};
      }
    } else if (event.touches.length === 1 && singleStart) {
      const moved = Math.hypot(
        event.touches[0].clientX - singleStart.x,
        event.touches[0].clientY - singleStart.y,
      );
      if (moved > 12) showTouchHint();
    }
  }, {passive: false, capture: true});

  const endTouch = event => {
    if (event.touches.length < 2) pinchState = null;
    if (event.touches.length === 0) {
      singleStart = null;
      hideTouchHint();
    }
  };
  mapEl.addEventListener('touchend', endTouch, {passive: true, capture: true});
  mapEl.addEventListener('touchcancel', endTouch, {passive: true, capture: true});

  // Laptop trackpad 2-finger pan in ALL 4 directions (up, down, left, right) while trackpad pinch (ctrlKey) & mouse wheel zoom smoothly
  let trackpadPanUntil = 0;
  mapEl.addEventListener('wheel', event => {
    if (options.hero && !isFullscreen) return;
    if (event.ctrlKey || event.metaKey) return; // Trackpad pinch or Ctrl+scroll -> let MapLibre scrollZoom handle zoom
    const now = performance.now();
    const absY = Math.abs(event.deltaY);
    const isMouseWheelNotch =
      event.deltaMode !== 0
      || (event.deltaX === 0 && absY >= 95 && Number.isInteger(event.deltaY)
        && (absY % 100 === 0 || absY % 120 === 0) && now > trackpadPanUntil);
    if (isMouseWheelNotch) return; // Physical mouse scroll wheel -> let MapLibre scrollZoom handle zoom
    // Trackpad two-finger swipe (up, down, left, or right) -> pan smoothly instead of zooming!
    trackpadPanUntil = now + 260;
    event.preventDefault();
    event.stopPropagation();
    map.panBy([event.deltaX, event.deltaY], {animate: false});
  }, {passive: false, capture: true});

  const activePopup = new maplibregl.Popup({
    offset: 18,
    closeButton: true,
    closeOnClick: true,
    maxWidth: '280px',
  });

  function fitPadding() {
    const isDesktopDock = !options.hero && dockOpen && window.innerWidth > 860;
    return {
      top: 60,
      bottom: 76,
      left: isDesktopDock ? 448 : 48,
      right: 52,
    };
  }

  const emit = () => reportStatus({
    provider: 'tomtom',
    providerLabel: 'TomTom Orbis Vector',
    satellite,
    traffic: trafficOn,
    hasTraffic: true,
  });

  function ensureOverlayLayers() {
    const routeColor = darkMode && !satellite ? '#34d399' : '#0f6b56';
    const casingColor = darkMode && !satellite ? '#0b1210' : '#ffffff';
    const emptyFC = {type: 'FeatureCollection', features: []};

    if (!map.getSource('ns-radius')) {
      map.addSource('ns-radius', {type: 'geojson', data: emptyFC});
      map.addLayer({
        id: 'ns-radius-fill',
        type: 'fill',
        source: 'ns-radius',
        paint: {'fill-color': ['coalesce', ['get', 'color'], routeColor], 'fill-opacity': 0.06},
      });
      map.addLayer({
        id: 'ns-radius-line',
        type: 'line',
        source: 'ns-radius',
        paint: {
          'line-color': ['coalesce', ['get', 'color'], routeColor],
          'line-width': 1.75,
          'line-opacity': 0.65,
          'line-dasharray': [4, 4],
        },
      });
    }

    if (!map.getSource('ns-connectors')) {
      map.addSource('ns-connectors', {type: 'geojson', data: emptyFC});
      map.addLayer({
        id: 'ns-connectors-line',
        type: 'line',
        source: 'ns-connectors',
        paint: {
          'line-color': ['coalesce', ['get', 'color'], colors.origin],
          'line-width': 3,
          'line-opacity': 0.82,
          'line-dasharray': [2, 3],
        },
      });
    }

    if (!map.getSource('ns-route')) {
      map.addSource('ns-route', {type: 'geojson', data: emptyFC});
      map.addLayer({
        id: 'ns-route-casing',
        type: 'line',
        source: 'ns-route',
        layout: {'line-join': 'round', 'line-cap': 'round'},
        paint: {'line-color': casingColor, 'line-width': 9.5, 'line-opacity': 0.92},
      });
      map.addLayer({
        id: 'ns-route-stroke',
        type: 'line',
        source: 'ns-route',
        layout: {'line-join': 'round', 'line-cap': 'round'},
        paint: {'line-color': routeColor, 'line-width': 5.5, 'line-opacity': 0.98},
      });
    }

    if (!map.getSource('ns-landmarks')) {
      const darkLabel = darkMode || satellite;
      map.addSource('ns-landmarks', {type: 'geojson', data: LAHORE_LANDMARKS_FC});
      map.addLayer({
        id: 'ns-landmarks-dots',
        type: 'circle',
        source: 'ns-landmarks',
        minzoom: 11.5,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 11.5, 4.5, 15, 6],
          'circle-color': ['get', 'color'],
          'circle-stroke-width': 2,
          'circle-stroke-color': darkLabel ? '#0b1210' : '#ffffff',
        },
      });
      map.addLayer({
        id: 'ns-landmarks-labels',
        type: 'symbol',
        source: 'ns-landmarks',
        minzoom: 11.5,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto-Medium'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10.5, 15, 12],
          'text-offset': [0, 1.05],
          'text-anchor': 'top',
          'text-max-width': 11,
          'text-padding': 1,
          'text-optional': true,
        },
        paint: {
          'text-color': darkLabel ? '#f1f5f9' : '#1f2937',
          'text-halo-color': darkLabel ? 'rgba(9,18,15,0.92)' : 'rgba(255,255,255,0.95)',
          'text-halo-width': 1.6,
        },
      });
    }

    if (!map.getSource('ns-shops')) {
      map.addSource('ns-shops', {type: 'geojson', data: emptyFC});
      map.addLayer({
        id: 'ns-shops-dots',
        type: 'circle',
        source: 'ns-shops',
        paint: {
          'circle-radius': 5.5,
          'circle-color': darkMode ? '#34d399' : '#0f6b56',
          'circle-opacity': 0.88,
          'circle-stroke-width': 2,
          'circle-stroke-color': darkMode ? '#0b1210' : '#ffffff',
        },
      });
      map.addLayer({
        id: 'ns-shops-spotlight',
        type: 'circle',
        source: 'ns-shops',
        filter: ['==', ['get', 'nodeId'], spotlightNodeId ?? -1],
        paint: {
          'circle-radius': 9.5,
          'circle-color': darkMode ? '#34d399' : '#0f6b56',
          'circle-opacity': 1,
          'circle-stroke-width': 3,
          'circle-stroke-color': '#ffffff',
        },
      });
    }
  }

  function clearHtmlMarkers() {
    for (const m of activeMarkers) m.remove();
    activeMarkers = [];
    markersByNode.clear();
  }

  function addPinMarker(lng, lat, kind, label, popupHtml, zIndex, nodeId = null) {
    const wrap = document.createElement('div');
    wrap.className = 'ns-ml-marker';
    wrap.style.zIndex = String(zIndex);
    wrap.innerHTML = makePinHtml(kind, label);
    wrap.addEventListener('click', event => {
      event.stopPropagation();
      activePopup.setLngLat([lng, lat]).setHTML(popupHtml).addTo(map);
    });
    const marker = new maplibregl.Marker({element: wrap, anchor: 'center'})
      .setLngLat([lng, lat])
      .addTo(map);
    activeMarkers.push(marker);
    if (nodeId !== null) markersByNode.set(nodeId, wrap);
    return marker;
  }

  function paintOverlay(overlay, animateCamera = true) {
    lastOverlay = overlay;
    if (!styleReady) {
      if (animateCamera) pendingFitCamera = true;
      return;
    }
    ensureOverlayLayers();
    clearHtmlMarkers();

    const graphStart = nodes.get(overlay.start ?? data.defaultNode);
    const origin = resolveOrigin(overlay, nodes, data.defaultNode);
    const highlightNodes = new Set();
    const fitCoords = [];
    const routeColor = darkMode && !satellite ? '#34d399' : '#0f6b56';

    const radiusFeatures = [];
    let radiusGeo = null;
    if (!overlay.hero && origin && Number.isFinite(origin.lat) && Number.isFinite(overlay.radius) && overlay.radius > 0) {
      radiusGeo = buildCircleGeoJson(origin.lat, origin.lng, overlay.radius);
      radiusGeo.properties.color = origin.outsideCoverage ? '#c95434' : routeColor;
      radiusFeatures.push(radiusGeo);
    }
    map.getSource('ns-radius')?.setData({type: 'FeatureCollection', features: radiusFeatures});

    const routeFeatures = [];
    const connectorFeatures = [];

    if (overlay.match) {
      const destNode = nodes.get(overlay.match.shop.node);
      const roadCoords = overlay.roadRoute?.coords;
      if (Array.isArray(roadCoords) && roadCoords.length >= 2) {
        const line = roadCoords.map(([lat, lng]) => [lng, lat]);
        if (origin && Number.isFinite(origin.lat)) {
          const startGap = haversineMeters(origin.lat, origin.lng, roadCoords[0][0], roadCoords[0][1]);
          if (startGap <= 20) line.unshift([origin.lng, origin.lat]);
          else connectorFeatures.push({
            type: 'Feature',
            geometry: {type: 'LineString', coordinates: [[origin.lng, origin.lat], line[0]]},
            properties: {color: colors.origin},
          });
        }
        if (destNode && Number.isFinite(destNode.lat)) {
          const endPt = roadCoords[roadCoords.length - 1];
          const endGap = haversineMeters(destNode.lat, destNode.lng, endPt[0], endPt[1]);
          if (endGap <= 20) line.push([destNode.lng, destNode.lat]);
          else connectorFeatures.push({
            type: 'Feature',
            geometry: {type: 'LineString', coordinates: [line[line.length - 1], [destNode.lng, destNode.lat]]},
            properties: {color: routeColor},
          });
        }
        for (const pt of line) fitCoords.push(pt);
        routeFeatures.push({type: 'Feature', geometry: {type: 'LineString', coordinates: line}, properties: {}});
      } else {
        const pathCoords = (overlay.match.path || [])
          .map(id => nodes.get(id))
          .filter(n => n && Number.isFinite(n.lat))
          .map(n => [n.lng, n.lat]);
        if (pathCoords.length >= 2) {
          for (const pt of pathCoords) fitCoords.push(pt);
          routeFeatures.push({type: 'Feature', geometry: {type: 'LineString', coordinates: pathCoords}, properties: {}});
        } else if (origin && destNode && Number.isFinite(origin.lat) && Number.isFinite(destNode.lat)) {
          const fallback = [[origin.lng, origin.lat], [destNode.lng, destNode.lat]];
          for (const pt of fallback) fitCoords.push(pt);
          routeFeatures.push({type: 'Feature', geometry: {type: 'LineString', coordinates: fallback}, properties: {}});
        }
        if (origin?.isCustom && graphStart && Number.isFinite(graphStart.lat)) {
          connectorFeatures.push({
            type: 'Feature',
            geometry: {type: 'LineString', coordinates: [[origin.lng, origin.lat], [graphStart.lng, graphStart.lat]]},
            properties: {color: colors.origin},
          });
        }
      }
    }
    map.getSource('ns-route')?.setData({type: 'FeatureCollection', features: routeFeatures});
    map.getSource('ns-connectors')?.setData({type: 'FeatureCollection', features: connectorFeatures});

    if (origin && Number.isFinite(origin.lat)) {
      fitCoords.push([origin.lng, origin.lat]);
      const tag = overlay.hero ? 'Start' : (origin.isCustom ? 'You are here' : '');
      addPinMarker(
        origin.lng,
        origin.lat,
        'origin',
        tag,
        `<div class="map-popup"><strong class="mp-title">${escapeHtml(origin.name)}</strong><p class="mp-sub">${escapeHtml(origin.area || 'Starting point')}</p></div>`,
        500,
      );
    }

    if (overlay.nearest && overlay.nearest.listing.quantity <= 0 &&
        (origin?.isCustom || overlay.nearest.shop.node !== overlay.start)) {
      const nNode = nodes.get(overlay.nearest.shop.node);
      if (nNode && Number.isFinite(nNode.lat)) {
        highlightNodes.add(nNode.id);
        fitCoords.push([nNode.lng, nNode.lat]);
        const label = overlay.hero ? (overlay.nearest.listing.quantity === null ? 'Unconfirmed' : 'Out of stock') : '';
        addPinMarker(nNode.lng, nNode.lat, 'out', label, shopPopupHtml(overlay.nearest.shop, nNode, origin, overlay.nearest), 600, nNode.id);
      }
    }

    if (overlay.match) {
      const destNode = nodes.get(overlay.match.shop.node);
      const available = overlay.match.listing.quantity > 0;
      if (destNode && Number.isFinite(destNode.lat)) {
        highlightNodes.add(destNode.id);
        fitCoords.push([destNode.lng, destNode.lat]);
        if (origin?.isCustom || destNode.id !== overlay.start) {
          addPinMarker(
            destNode.lng,
            destNode.lat,
            available ? 'store' : 'out',
            overlay.hero && available ? 'In stock' : '',
            shopPopupHtml(overlay.match.shop, destNode, origin, overlay.match),
            700,
            destNode.id,
          );
        }
      }
    }

    const shopFeatures = [];
    for (const [nodeId, list] of shopsByNode) {
      if (highlightNodes.has(nodeId)) continue;
      const node = nodes.get(nodeId);
      if (!node || !Number.isFinite(node.lat)) continue;
      const shop = list[0];
      shopFeatures.push({
        type: 'Feature',
        geometry: {type: 'Point', coordinates: [node.lng, node.lat]},
        properties: {nodeId, shopName: shop.name},
      });
    }
    map.getSource('ns-shops')?.setData({type: 'FeatureCollection', features: shopFeatures});

    if (!animateCamera) return;
    const pad = fitPadding();
    if (fitCoords.length > 1) {
      const bounds = new maplibregl.LngLatBounds();
      for (const pt of fitCoords) bounds.extend(pt);
      map.fitBounds(bounds, {padding: pad, maxZoom: 16, duration: 520});
    } else if (radiusGeo) {
      const bounds = new maplibregl.LngLatBounds();
      for (const pt of radiusGeo.geometry.coordinates[0]) bounds.extend(pt);
      map.fitBounds(bounds, {padding: pad, maxZoom: 16, duration: 520});
    } else if (fitCoords.length === 1) {
      map.flyTo({center: fitCoords[0], zoom: 15, duration: 520});
    }
  }

  function restoreOverlaysOnStyle() {
    if (!map.isStyleLoaded()) return;
    styleReady = true;
    const shouldFit = pendingFitCamera;
    pendingFitCamera = false;
    ensureOverlayLayers();
    paintOverlay(lastOverlay, shouldFit);
  }

  map.on('style.load', () => {
    styleReady = true;
    const shouldFit = pendingFitCamera;
    pendingFitCamera = false;
    ensureOverlayLayers();
    paintOverlay(lastOverlay, shouldFit);
  });

  map.on('styledata', () => {
    if (map.isStyleLoaded() && (!styleReady || !map.getSource('ns-route') || !map.getSource('ns-radius'))) {
      restoreOverlaysOnStyle();
    }
  });

  map.on('idle', () => {
    if (map.isStyleLoaded() && (!styleReady || !map.getSource('ns-route') || !map.getSource('ns-radius'))) {
      restoreOverlaysOnStyle();
    }
  });

  map.on('load', () => {
    styleReady = true;
    ensureOverlayLayers();
    paintOverlay(lastOverlay, true);
  });

  map.on('mouseenter', 'ns-shops-dots', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'ns-shops-dots', () => { map.getCanvas().style.cursor = ''; });
  map.on('mouseenter', 'ns-landmarks-dots', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'ns-landmarks-dots', () => { map.getCanvas().style.cursor = ''; });
  map.on('mouseenter', 'ns-landmarks-labels', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'ns-landmarks-labels', () => { map.getCanvas().style.cursor = ''; });

  map.on('click', event => {
    const hit = map.getLayer('ns-shops-dots')
      ? map.queryRenderedFeatures(event.point, {layers: ['ns-shops-dots']})
      : [];
    if (hit.length) {
      const nodeId = Number(hit[0].properties?.nodeId);
      const node = nodes.get(nodeId);
      const shop = shopsByNode.get(nodeId)?.[0];
      if (node && shop) {
        const origin = resolveOrigin(lastOverlay, nodes, data.defaultNode);
        activePopup.setLngLat([node.lng, node.lat]).setHTML(shopPopupHtml(shop, node, origin)).addTo(map);
        return;
      }
    }
    const landmarkLayers = ['ns-landmarks-dots', 'ns-landmarks-labels'].filter(id => map.getLayer(id));
    const lmHit = landmarkLayers.length ? map.queryRenderedFeatures(event.point, {layers: landmarkLayers}) : [];
    if (lmHit.length) {
      const p = lmHit[0].properties;
      const lm = LAHORE_LANDMARKS[Number(p.idx)];
      if (lm) {
        const origin = resolveOrigin(lastOverlay, nodes, data.defaultNode);
        const dirUrl = googleMapsDirectionsUrl(origin, {lat: lm.lat, lng: lm.lng}, lm.full);
        const kindLabel = lm.kind === 'edu' ? 'University / Campus' : lm.kind === 'med' ? 'Hospital' : lm.kind === 'mall' ? 'Shopping Mall' : 'Major Hub';
        activePopup.setLngLat([lm.lng, lm.lat]).setHTML(`<div class="map-popup">
          <strong class="mp-title">${escapeHtml(lm.name)}</strong>
          <p class="mp-sub">${escapeHtml(lm.full)}<br>${escapeHtml(lm.area)}</p>
          <div class="mp-meta"><span class="mp-pill neutral">${kindLabel}</span></div>
          ${dirUrl ? `<a class="mp-link" href="${escapeHtml(dirUrl)}" target="_blank" rel="noopener noreferrer">Open in Google Maps ↗</a>` : ''}
        </div>`).addTo(map);
        return;
      }
    }
    if (typeof options.onMapPick === 'function') {
      options.onMapPick({lat: event.lngLat.lat, lng: event.lngLat.lng});
    }
  });

  function highlightShop(nodeId) {
    if (spotlightNodeId !== null && markersByNode.has(spotlightNodeId)) {
      markersByNode.get(spotlightNodeId).querySelector('.ns-pin')?.classList.remove('is-spotlight');
    }
    spotlightNodeId = nodeId ?? null;
    if (spotlightNodeId !== null && markersByNode.has(spotlightNodeId)) {
      markersByNode.get(spotlightNodeId).querySelector('.ns-pin')?.classList.add('is-spotlight');
    }
    if (styleReady && map.getLayer('ns-shops-spotlight')) {
      map.setFilter('ns-shops-spotlight', ['==', ['get', 'nodeId'], spotlightNodeId ?? -1]);
    }
  }

  function applyStyleChange() {
    styleReady = false;
    // diff: false guarantees MapLibre cleanly fires 'style.load' and never silently drops our route/radius/pin overlays!
    map.setStyle(styleUrlFor(), {diff: false});
    emit();
  }

  let lastW = 0, lastH = 0;
  const resizeObserver = new ResizeObserver(entries => {
    const rect = entries[0]?.contentRect;
    const w = Math.round(rect?.width || 0);
    const h = Math.round(rect?.height || 0);
    if (w && h && (w !== lastW || h !== lastH)) {
      lastW = w;
      lastH = h;
      map.resize();
    }
  });
  resizeObserver.observe(container);
  emit();

  return {
    update(next) { paintOverlay(next, true); },
    zoom(delta) {
      const target = Math.min(19, Math.max(2, map.getZoom() + (delta > 0 ? 1 : -1)));
      map.zoomTo(target, {duration: 140});
    },
    setSatellite(enabled) {
      if (satellite === Boolean(enabled)) return;
      satellite = Boolean(enabled);
      applyStyleChange();
    },
    setTraffic(enabled) {
      if (trafficOn === Boolean(enabled)) return;
      trafficOn = Boolean(enabled);
      applyStyleChange();
    },
    setTheme(isDark) {
      const next = Boolean(isDark);
      if (darkMode === next) return;
      darkMode = next;
      if (!satellite) applyStyleChange();
    },
    setDockOpen(open) {
      dockOpen = Boolean(open);
    },
    highlightShop,
    fitAllLahore() {
      const bounds = new maplibregl.LngLatBounds();
      let any = false;
      for (const node of nodes.values()) {
        if (Number.isFinite(node.lat)) {
          bounds.extend([node.lng, node.lat]);
          any = true;
        }
      }
      if (any) map.fitBounds(bounds, {padding: fitPadding(), duration: 650});
    },
    setFullscreen(enabled) {
      isFullscreen = Boolean(enabled);
      clearTimeout(exitRecenterTimer);
      if (isFullscreen) map.scrollZoom.enable();
      else if (options.hero) map.scrollZoom.disable();
      requestAnimationFrame(() => map.resize());
      setTimeout(() => map.resize(), 90);
      if (!isFullscreen && options.hero) {
        exitRecenterTimer = setTimeout(() => {
          map.resize();
          const origin = resolveOrigin(lastOverlay, nodes, data.defaultNode);
          if (origin && Number.isFinite(origin.lat)) {
            map.flyTo({center: [origin.lng, origin.lat], zoom: 15, duration: 480});
          }
        }, 120);
      }
    },
    disconnect() {
      clearTimeout(exitRecenterTimer);
      touchHint.remove();
      resizeObserver.disconnect();
      activePopup.remove();
      clearHtmlMarkers();
      map.remove();
    },
  };
}

function createLeafletEngine(L, container, data, nodes, shopsByNode, options, reportStatus) {
  container.innerHTML = '';
  const mapEl = document.createElement('div');
  mapEl.className = 'real-map-canvas';
  container.appendChild(mapEl);

  const startPos = resolveOrigin(options, nodes, data.defaultNode) || [...nodes.values()][0];
  const map = L.map(mapEl, {
    center: [startPos.lat, startPos.lng],
    zoom: 15,
    minZoom: 2,
    maxZoom: 19,
    worldCopyJump: true,
    zoomControl: false,
    scrollWheelZoom: !options.hero,
    attributionControl: false,
    dragging: true,
    touchZoom: true,
    zoomAnimation: true,
    fadeAnimation: true,
    markerZoomAnimation: true,
    tap: false,
    bounceAtZoomLimits: false,
    inertia: true,
    inertiaDeceleration: 2000,
    inertiaMaxSpeed: 2200,
    easeLinearity: 0.2,
    wheelDebounceTime: 10,
    wheelPxPerZoomLevel: 35,
    zoomSnap: 0.5,
    zoomDelta: 1,
  });

  if (typeof options.onMapPick === 'function') {
    map.on('click', event => options.onMapPick({lat: event.latlng.lat, lng: event.latlng.lng}));
  }

  // Two-finger-only touch gestures using Leaflet's native GPU TouchZoom + Dragging:
  // - 1 finger: NEVER moves the map (scrolls page smoothly + flashes brief hint).
  // - 2 fingers: simultaneous smooth GPU pinch-zoom & 2D pan with ZERO tile flashing/disappearing!
  const touchHint = document.createElement('div');
  touchHint.className = 'map-touch-hint';
  touchHint.textContent = 'Use two fingers to move the map';
  touchHint.setAttribute('aria-hidden', 'true');
  container.appendChild(touchHint);

  let hintTimer = null;
  const showTouchHint = () => {
    touchHint.classList.add('visible');
    clearTimeout(hintTimer);
  };
  const hideTouchHint = () => {
    clearTimeout(hintTimer);
    touchHint.classList.remove('visible');
  };

  let singleStart = null;

  mapEl.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse') map.dragging.enable();
    else map.dragging.disable();
  }, {capture: true});

  mapEl.addEventListener('touchstart', event => {
    if (event.touches.length === 1) {
      map.dragging.disable();
      singleStart = {x: event.touches[0].clientX, y: event.touches[0].clientY};
    } else if (event.touches.length >= 2) {
      singleStart = null;
      hideTouchHint();
      map.dragging.enable();
    }
  }, {passive: true, capture: true});

  mapEl.addEventListener('touchmove', event => {
    if (event.touches.length === 1) {
      if (singleStart) {
        const dx = Math.abs(event.touches[0].clientX - singleStart.x);
        const dy = Math.abs(event.touches[0].clientY - singleStart.y);
        if (dx > 16 || dy > 16) {
          showTouchHint();
          singleStart = null;
        }
      }
      return; // allow normal 1-finger page scroll
    }
    if (event.touches.length >= 2) {
      // Prevent browser page zoom/bounce while Leaflet's native GPU TouchZoom pans & zooms cleanly
      event.preventDefault();
    }
  }, {passive: false, capture: true});

  const onTouchRelease = event => {
    if (event.touches.length < 2) {
      map.dragging.disable();
    }
    if (event.touches.length === 0) {
      singleStart = null;
      hideTouchHint();
    }
  };
  mapEl.addEventListener('touchend', onTouchRelease, {passive: true, capture: true});
  mapEl.addEventListener('touchcancel', onTouchRelease, {passive: true, capture: true});

  // Smooth 2D trackpad panning (up/down/left/right) + snappy pinch-zoom & mouse-wheel zoom
  let isFullscreen = false;
  let lastTrackpadAt = 0;
  let pinchAccum = 0;
  let pinchResetTimer = null;
  mapEl.addEventListener('wheel', event => {
    if (options.hero && !isFullscreen) return; // allow normal page scroll over embedded Home map
    if (event.ctrlKey) {
      // Snappy trackpad pinch-to-zoom around cursor using GPU zoom animation
      event.preventDefault();
      event.stopPropagation();
      pinchAccum += -event.deltaY * 0.022;
      clearTimeout(pinchResetTimer);
      pinchResetTimer = setTimeout(() => { pinchAccum = 0; }, 180);
      if (Math.abs(pinchAccum) >= 0.45) {
        const rect = mapEl.getBoundingClientRect();
        const focal = L.point(event.clientX - rect.left, event.clientY - rect.top);
        const step = Math.max(-1.5, Math.min(1.5, pinchAccum));
        pinchAccum = 0;
        const next = Math.min(19, Math.max(2, map.getZoom() + step));
        map.setZoomAround(focal, next, {animate: true});
      }
      return;
    }
    const now = performance.now();
    const absX = Math.abs(event.deltaX);
    const absY = Math.abs(event.deltaY);
    const looksLikeMouseWheel = event.deltaMode !== 0
      || (absX === 0 && absY >= 90 && (absY % 10 === 0));
    if (!looksLikeMouseWheel) lastTrackpadAt = now;
    const isTrackpadGesture = !looksLikeMouseWheel || (now - lastTrackpadAt < 280);
    if (isTrackpadGesture && (absX > 0 || absY > 0)) {
      event.preventDefault();
      event.stopPropagation();
      map.panBy([event.deltaX, event.deltaY], {animate: false});
    }
  }, {passive: false, capture: true});

  let tileErrors = 0;
  let usingBackupTiles = false;
  const hasTomTomTiles = Boolean(data?.tomtomMaps);

  const streetLightLayer = L.tileLayer(
    hasTomTomTiles
      ? '/api/tile/street-light/{z}/{x}/{y}.png'
      : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    {
      maxZoom: 19,
      keepBuffer: 4,
      updateWhenIdle: false,
      updateWhenZooming: false,
    },
  );
  const streetDarkLayer = hasTomTomTiles
    ? L.tileLayer('/api/tile/street-dark/{z}/{x}/{y}.png', {
        maxZoom: 19,
        keepBuffer: 4,
        updateWhenIdle: false,
        updateWhenZooming: false,
      })
    : null;
  const trafficLayer = hasTomTomTiles
    ? L.tileLayer('/api/tile/traffic/{z}/{x}/{y}.png', {
        maxZoom: 19,
        opacity: 0.85,
        zIndex: 25,
        keepBuffer: 2,
      })
    : null;

  const handleTileError = () => {
    tileErrors++;
    if (tileErrors >= 6 && !usingBackupTiles) {
      usingBackupTiles = true;
      streetLightLayer.setUrl('https://tile.openstreetmap.org/{z}/{x}/{y}.png');
      if (streetDarkLayer) streetDarkLayer.setUrl('https://tile.openstreetmap.org/{z}/{x}/{y}.png');
      syncBaseLayer();
    }
  };
  streetLightLayer.on('tileerror', handleTileError);
  streetDarkLayer?.on('tileerror', handleTileError);

  const satelliteLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    keepBuffer: 4,
    updateWhenIdle: false,
    updateWhenZooming: false,
  });
  const satelliteRoadsLayer = L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    opacity: 0.85,
    zIndex: 15,
  });
  const satelliteLabelsLayer = L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    zIndex: 18,
  });

  let satellite = false;
  let trafficOn = false;
  let darkMode = document.documentElement.dataset.theme === 'dark';
  let dockOpen = Boolean(options.dockOpen);
  let lastAnimatedKey = '';
  const markersByNode = new Map();

  function syncBaseLayer() {
    if (satellite) {
      if (map.hasLayer(streetLightLayer)) map.removeLayer(streetLightLayer);
      if (streetDarkLayer && map.hasLayer(streetDarkLayer)) map.removeLayer(streetDarkLayer);
      if (!map.hasLayer(satelliteLayer)) satelliteLayer.addTo(map);
      if (!map.hasLayer(satelliteRoadsLayer)) satelliteRoadsLayer.addTo(map);
      if (!map.hasLayer(satelliteLabelsLayer)) satelliteLabelsLayer.addTo(map);
      mapEl.classList.remove('ns-dark-tiles');
    } else {
      if (map.hasLayer(satelliteLayer)) map.removeLayer(satelliteLayer);
      if (map.hasLayer(satelliteRoadsLayer)) map.removeLayer(satelliteRoadsLayer);
      if (map.hasLayer(satelliteLabelsLayer)) map.removeLayer(satelliteLabelsLayer);
      const useNativeDark = Boolean(streetDarkLayer && darkMode && !usingBackupTiles);
      if (useNativeDark) {
        if (map.hasLayer(streetLightLayer)) map.removeLayer(streetLightLayer);
        if (!map.hasLayer(streetDarkLayer)) streetDarkLayer.addTo(map);
        mapEl.classList.remove('ns-dark-tiles');
      } else {
        if (streetDarkLayer && map.hasLayer(streetDarkLayer)) map.removeLayer(streetDarkLayer);
        if (!map.hasLayer(streetLightLayer)) streetLightLayer.addTo(map);
        mapEl.classList.toggle('ns-dark-tiles', darkMode);
      }
    }
    if (trafficLayer) {
      if (trafficOn && !map.hasLayer(trafficLayer)) trafficLayer.addTo(map);
      else if (!trafficOn && map.hasLayer(trafficLayer)) map.removeLayer(trafficLayer);
    }
  }
  syncBaseLayer();

  function fitPadding() {
    const isDesktopDock = !options.hero && dockOpen && window.innerWidth > 860;
    return {
      paddingTopLeft: [isDesktopDock ? 446 : 44, 56],
      paddingBottomRight: [48, 72],
    };
  }

  function animateSvgPath(polyline) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const run = () => {
      const el = polyline.getElement?.();
      if (!el || !el.isConnected || typeof el.getTotalLength !== 'function') return;
      const len = el.getTotalLength();
      if (!len || !Number.isFinite(len) || len < 4) return;
      el.style.transition = 'none';
      el.style.strokeDasharray = `${len} ${len}`;
      el.style.strokeDashoffset = `${len}`;
      el.getBoundingClientRect();
      el.style.transition = 'stroke-dashoffset 520ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.strokeDashoffset = '0';
      setTimeout(() => {
        if (el.isConnected) {
          el.style.strokeDasharray = '';
          el.style.strokeDashoffset = '';
          el.style.transition = '';
        }
      }, 560);
    };
    requestAnimationFrame(run);
  }

  const baseShopsLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  const focusLayer = L.layerGroup().addTo(map);

  const emit = () => reportStatus({
    provider: hasTomTomTiles && !usingBackupTiles ? 'tomtom' : 'osm',
    providerLabel: hasTomTomTiles && !usingBackupTiles ? 'TomTom Orbis Maps' : 'Live Map',
    satellite,
    traffic: trafficOn,
    hasTraffic: Boolean(trafficLayer),
  });

  let lastOverlay = options;
  let exitRecenterTimer = null;

  function recenterToOrigin(animate = true) {
    const origin = resolveOrigin(lastOverlay, nodes, data.defaultNode);
    if (!origin || !Number.isFinite(origin.lat)) return;
    if (animate) {
      map.flyTo([origin.lat, origin.lng], 15, {duration: 0.5, easeLinearity: 0.25});
    } else {
      map.setView([origin.lat, origin.lng], 15, {animate: false});
    }
  }

  function paintOverlay(overlay) {
    lastOverlay = overlay;
    routeLayer.clearLayers();
    focusLayer.clearLayers();
    baseShopsLayer.clearLayers();
    markersByNode.clear();

    const graphStart = nodes.get(overlay.start ?? data.defaultNode);
    const origin = resolveOrigin(overlay, nodes, data.defaultNode);
    const highlightNodes = new Set();
    const fitPoints = [];
    const routeColor = darkMode ? '#34d399' : '#0f6b56';
    const casingColor = darkMode ? '#0b1210' : '#ffffff';

    // Plot the road-following route starting directly from the user's starting point
    if (overlay.match) {
      const destNode = nodes.get(overlay.match.shop.node);
      const roadCoords = overlay.roadRoute?.coords;
      const routeKey = `${origin ? coordKey(origin) : ''}:${destNode ? destNode.id : ''}:${roadCoords?.length || 0}`;

      if (Array.isArray(roadCoords) && roadCoords.length >= 2) {
        const line = roadCoords.slice();
        if (origin && Number.isFinite(origin.lat)) {
          const startGap = haversineMeters(origin.lat, origin.lng, line[0][0], line[0][1]);
          if (startGap <= 20) {
            line.unshift([origin.lat, origin.lng]);
          } else {
            L.polyline([[origin.lat, origin.lng], line[0]], {
              color: colors.origin,
              weight: 3,
              opacity: 0.78,
              dashArray: '4 6',
            }).addTo(routeLayer);
          }
        }
        if (destNode && Number.isFinite(destNode.lat)) {
          const endPt = line[line.length - 1];
          const endGap = haversineMeters(destNode.lat, destNode.lng, endPt[0], endPt[1]);
          if (endGap <= 20) {
            line.push([destNode.lat, destNode.lng]);
          } else {
            L.polyline([endPt, [destNode.lat, destNode.lng]], {
              color: routeColor,
              weight: 3,
              opacity: 0.78,
              dashArray: '4 6',
            }).addTo(routeLayer);
          }
        }
        for (const pt of line) fitPoints.push(pt);
        const casing = L.polyline(line, {color: casingColor, weight: 9.5, opacity: 0.9, lineJoin: 'round', lineCap: 'round'}).addTo(routeLayer);
        const stroke = L.polyline(line, {color: routeColor, weight: 5.5, opacity: 0.97, lineJoin: 'round', lineCap: 'round'}).addTo(routeLayer);
        if (routeKey !== lastAnimatedKey) {
          lastAnimatedKey = routeKey;
          requestAnimationFrame(() => {
            animateSvgPath(casing);
            animateSvgPath(stroke);
          });
        }
      } else {
        // Offline / pre-load fallback: use C++ Dijkstra path connected cleanly from origin
        const pathCoords = overlay.match.path
          .map(id => nodes.get(id))
          .filter(n => n && Number.isFinite(n.lat))
          .map(n => [n.lat, n.lng]);

        if (pathCoords.length >= 2) {
          for (const pt of pathCoords) fitPoints.push(pt);
          L.polyline(pathCoords, {color: casingColor, weight: 9, opacity: 0.85, lineJoin: 'round', lineCap: 'round'}).addTo(routeLayer);
          L.polyline(pathCoords, {color: routeColor, weight: 5, opacity: 0.9, dashArray: '8 6', lineJoin: 'round', lineCap: 'round'}).addTo(routeLayer);
        } else if (origin && destNode && Number.isFinite(origin.lat) && Number.isFinite(destNode.lat)) {
          const fallback = [[origin.lat, origin.lng], [destNode.lat, destNode.lng]];
          for (const pt of fallback) fitPoints.push(pt);
          L.polyline(fallback, {color: routeColor, weight: 4.5, opacity: 0.85, dashArray: '8 6'}).addTo(routeLayer);
        }

        if (origin?.isCustom && graphStart && Number.isFinite(graphStart.lat)) {
          L.polyline([[origin.lat, origin.lng], [graphStart.lat, graphStart.lng]], {
            color: colors.origin,
            weight: 3,
            opacity: 0.8,
            dashArray: '5 6',
          }).addTo(routeLayer);
        }
      }
    }

    let radiusCircle = null;
    if (!overlay.hero && origin && Number.isFinite(origin.lat) && Number.isFinite(overlay.radius) && overlay.radius > 0) {
      radiusCircle = L.circle([origin.lat, origin.lng], {
        radius: overlay.radius,
        color: origin.outsideCoverage ? '#c95434' : routeColor,
        weight: 1.75,
        opacity: 0.6,
        dashArray: '6 6',
        fillColor: origin.outsideCoverage ? '#c95434' : routeColor,
        fillOpacity: 0.06,
        interactive: false,
      }).addTo(routeLayer);
    }

    if (origin && Number.isFinite(origin.lat)) {
      fitPoints.push([origin.lat, origin.lng]);
      const tag = overlay.hero ? 'Start' : (origin.isCustom ? 'You are here' : '');
      const marker = L.marker([origin.lat, origin.lng], {
        icon: makePin(L, 'origin', tag),
        zIndexOffset: 500,
      });
      marker.bindPopup(`<div class="map-popup">
        <strong class="mp-title">${escapeHtml(origin.name)}</strong>
        <p class="mp-sub">${escapeHtml(origin.area || 'Starting point')}</p>
      </div>`);
      marker.addTo(focusLayer);
    }

    if (overlay.nearest && overlay.nearest.listing.quantity <= 0 &&
        (origin?.isCustom || overlay.nearest.shop.node !== overlay.start)) {
      const nNode = nodes.get(overlay.nearest.shop.node);
      if (nNode && Number.isFinite(nNode.lat)) {
        highlightNodes.add(nNode.id);
        fitPoints.push([nNode.lat, nNode.lng]);
        const label = overlay.hero ? (overlay.nearest.listing.quantity === null ? 'Unconfirmed' : 'Out of stock') : '';
        const outMarker = L.marker([nNode.lat, nNode.lng], {
          icon: makePin(L, 'out', label),
          zIndexOffset: 600,
        });
        outMarker.bindPopup(shopPopupHtml(overlay.nearest.shop, nNode, origin, overlay.nearest));
        outMarker.addTo(focusLayer);
        markersByNode.set(nNode.id, outMarker);
      }
    }

    if (overlay.match) {
      const destNode = nodes.get(overlay.match.shop.node);
      const available = overlay.match.listing.quantity > 0;
      if (destNode && Number.isFinite(destNode.lat)) {
        highlightNodes.add(destNode.id);
        fitPoints.push([destNode.lat, destNode.lng]);
        if (origin?.isCustom || destNode.id !== overlay.start) {
          const shopMarker = L.marker([destNode.lat, destNode.lng], {
            icon: makePin(L, available ? 'store' : 'out', overlay.hero && available ? 'In stock' : ''),
            zIndexOffset: 700,
          });
          shopMarker.bindPopup(shopPopupHtml(overlay.match.shop, destNode, origin, overlay.match));
          shopMarker.addTo(focusLayer);
          markersByNode.set(destNode.id, shopMarker);
        }
      }
    }

    // Plot all other NearStock dataset shops across Lahore
    for (const [nodeId, list] of shopsByNode) {
      if (highlightNodes.has(nodeId)) continue;
      const node = nodes.get(nodeId);
      if (!node || !Number.isFinite(node.lat)) continue;
      const shop = list[0];
      const dot = L.circleMarker([node.lat, node.lng], {
        radius: 5.5,
        color: darkMode ? '#0b1210' : '#ffffff',
        weight: 2,
        fillColor: darkMode ? '#34d399' : '#0f6b56',
        fillOpacity: 0.85,
      });
      dot.bindTooltip(shop.name, {direction: 'top', offset: [0, -5]});
      dot.bindPopup(shopPopupHtml(shop, node, origin));
      dot.addTo(baseShopsLayer);
      markersByNode.set(nodeId, dot);
    }

    const pad = fitPadding();
    if (fitPoints.length > 1) {
      map.flyToBounds(fitPoints, {...pad, maxZoom: 16, duration: 0.65, easeLinearity: 0.25});
    } else if (radiusCircle) {
      map.flyToBounds(radiusCircle.getBounds(), {...pad, maxZoom: 16, duration: 0.65, easeLinearity: 0.25});
    } else if (fitPoints.length === 1) {
      map.flyTo(fitPoints[0], 15, {duration: 0.65, easeLinearity: 0.25});
    }
  }

  let spotlightNodeId = null;
  function highlightShop(nodeId) {
    if (spotlightNodeId !== null && markersByNode.has(spotlightNodeId)) {
      const prev = markersByNode.get(spotlightNodeId);
      if (typeof prev.setStyle === 'function') prev.setStyle({radius: 5.5, weight: 2});
      else prev.getElement?.()?.querySelector('.ns-pin')?.classList.remove('is-spotlight');
    }
    spotlightNodeId = nodeId ?? null;
    if (spotlightNodeId !== null && markersByNode.has(spotlightNodeId)) {
      const next = markersByNode.get(spotlightNodeId);
      if (typeof next.setStyle === 'function') {
        next.setStyle({radius: 9, weight: 3});
        next.bringToFront?.();
      } else {
        next.getElement?.()?.querySelector('.ns-pin')?.classList.add('is-spotlight');
      }
    }
  }

  let lastW = 0, lastH = 0;
  const resizeObserver = new ResizeObserver(entries => {
    const rect = entries[0]?.contentRect;
    const w = Math.round(rect?.width || 0);
    const h = Math.round(rect?.height || 0);
    if (w && h && (w !== lastW || h !== lastH)) {
      lastW = w;
      lastH = h;
      map.invalidateSize({animate: false, pan: false});
    }
  });
  resizeObserver.observe(container);
  emit();
  paintOverlay(options);

  return {
    update(next) { paintOverlay(next); },
    zoom(delta) {
      const target = Math.min(19, Math.max(2, Math.round(map.getZoom()) + (delta > 0 ? 1 : -1)));
      map.setZoom(target, {animate: true});
    },
    setSatellite(enabled) {
      satellite = enabled;
      syncBaseLayer();
      emit();
    },
    setTraffic(enabled) {
      trafficOn = Boolean(enabled);
      syncBaseLayer();
      emit();
    },
    setTheme(isDark) {
      darkMode = Boolean(isDark);
      syncBaseLayer();
    },
    setDockOpen(open) {
      dockOpen = Boolean(open);
    },
    highlightShop,
    fitAllLahore() {
      const pts = [...nodes.values()].filter(n => Number.isFinite(n.lat)).map(n => [n.lat, n.lng]);
      if (pts.length) map.flyToBounds(pts, {...fitPadding(), duration: 0.75});
    },
    setFullscreen(enabled) {
      isFullscreen = Boolean(enabled);
      clearTimeout(exitRecenterTimer);
      if (enabled) map.scrollWheelZoom.enable();
      else if (options.hero) map.scrollWheelZoom.disable();
      const refresh = () => map.invalidateSize({animate: false, pan: false});
      requestAnimationFrame(refresh);
      setTimeout(refresh, 80);
      if (!enabled && options.hero) {
        exitRecenterTimer = setTimeout(() => {
          refresh();
          recenterToOrigin(true);
        }, 120);
      } else {
        setTimeout(refresh, 260);
      }
    },
    disconnect() {
      clearTimeout(hintTimer);
      clearTimeout(exitRecenterTimer);
      touchHint.remove();
      resizeObserver.disconnect();
      map.remove();
    },
  };
}

const GMAPS_KEY_STORAGE = 'nearstock-gmaps-key';
let googleMapsPromise = null;
let googleMapsLoadedKey = '';

export function getGoogleMapsKey() {
  try {
    const saved = localStorage.getItem(GMAPS_KEY_STORAGE);
    if (saved && saved.trim()) return saved.trim();
  } catch {}
  return typeof window !== 'undefined' && typeof window.NEARSTOCK_GOOGLE_MAPS_KEY === 'string'
    ? window.NEARSTOCK_GOOGLE_MAPS_KEY.trim()
    : '';
}

export function setGoogleMapsKey(key) {
  const clean = String(key ?? '').trim();
  try {
    if (clean) localStorage.setItem(GMAPS_KEY_STORAGE, clean);
    else localStorage.removeItem(GMAPS_KEY_STORAGE);
  } catch {}
  routeCache.clear();
  distanceCache.clear();
  return clean;
}

const GOOGLE_DARK_STYLES = [
  {elementType: 'geometry', stylers: [{color: '#121b18'}]},
  {elementType: 'labels.text.stroke', stylers: [{color: '#121b18'}]},
  {elementType: 'labels.text.fill', stylers: [{color: '#8aa396'}]},
  {featureType: 'road', elementType: 'geometry', stylers: [{color: '#1f2e28'}]},
  {featureType: 'road', elementType: 'geometry.stroke', stylers: [{color: '#14201c'}]},
  {featureType: 'road.highway', elementType: 'geometry', stylers: [{color: '#284037'}]},
  {featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{color: '#1a2d26'}]},
  {featureType: 'poi.park', elementType: 'geometry', stylers: [{color: '#162922'}]},
  {featureType: 'water', elementType: 'geometry', stylers: [{color: '#0d222b'}]},
  {featureType: 'transit', elementType: 'geometry', stylers: [{color: '#1b2b25'}]},
];

function loadGoogleMaps(apiKey) {
  if (!apiKey) return Promise.reject(new Error('No Google Maps API key'));
  if (window.google?.maps && googleMapsLoadedKey === apiKey) {
    return Promise.resolve(window.google);
  }
  if (googleMapsPromise && googleMapsLoadedKey === apiKey) return googleMapsPromise;
  googleMapsLoadedKey = apiKey;
  googleMapsPromise = new Promise((resolve, reject) => {
    const prevAuthFailure = window.gm_authFailure;
    let settled = false;
    window.gm_authFailure = () => {
      if (typeof prevAuthFailure === 'function') prevAuthFailure();
      if (!settled) {
        settled = true;
        googleMapsPromise = null;
        reject(new Error('Google Maps API key authentication failed.'));
      }
    };
    const cbName = '__nsGmapsReady_' + Date.now();
    window[cbName] = () => {
      delete window[cbName];
      if (!settled && window.google?.maps) {
        settled = true;
        resolve(window.google);
      }
    };
    const src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&v=weekly&callback=${cbName}`;
    injectScript(src, 9000).catch(err => {
      delete window[cbName];
      if (!settled) {
        settled = true;
        googleMapsPromise = null;
        reject(err);
      }
    });
  });
  return googleMapsPromise;
}

function stripHtmlTags(html) {
  return String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function fetchGoogleDirectionsRoute(origin, destination) {
  const g = window.google;
  if (!g?.maps?.DirectionsService) return Promise.resolve(null);
  return new Promise(resolve => {
    const svc = new g.maps.DirectionsService();
    svc.route({
      origin: {lat: origin.lat, lng: origin.lng},
      destination: {lat: destination.lat, lng: destination.lng},
      travelMode: g.maps.TravelMode.DRIVING,
      drivingOptions: {departureTime: new Date(), trafficModel: g.maps.TrafficModel?.BEST_GUESS || 'bestguess'},
    }, (response, status) => {
      if (status !== 'OK' || !response?.routes?.[0]?.legs?.[0]) {
        resolve(null);
        return;
      }
      const route = response.routes[0];
      const leg = route.legs[0];
      const distance = Math.round(leg.distance?.value || 0);
      const duration = Math.round(leg.duration_in_traffic?.value || leg.duration?.value || estimateCityDriveSeconds(distance, 0));
      const coords = (route.overview_path || []).map(pt => [pt.lat(), pt.lng()]);
      const steps = (leg.steps || []).map(step => ({
        road: '',
        text: stripHtmlTags(step.instructions || 'Continue along road'),
        meters: Math.round(step.distance?.value || 0),
      })).filter(s => s.meters > 0);
      resolve({distance, duration, coords, steps, provider: 'google', source: 'google'});
    });
  });
}

function googleMarkerIcon(google, kind, spotlight = false) {
  const fill = kind === 'origin' ? '#2563eb' : kind === 'out' ? '#c95434' : '#0f6b56';
  const scale = kind === 'dot' ? (spotlight ? 8.5 : 5.5) : (spotlight ? 12.5 : 10);
  return {
    path: google.maps.SymbolPath.CIRCLE,
    scale,
    fillColor: fill,
    fillOpacity: kind === 'dot' ? 0.85 : 1,
    strokeColor: '#ffffff',
    strokeWeight: kind === 'dot' ? 2 : 2.5,
  };
}

function createGoogleMapsEngine(google, container, data, nodes, shopsByNode, options, reportStatus) {
  container.innerHTML = '';
  const mapEl = document.createElement('div');
  mapEl.className = 'real-map-canvas';
  container.appendChild(mapEl);

  let satellite = false;
  let darkMode = document.documentElement.dataset.theme === 'dark';
  let dockOpen = Boolean(options.dockOpen);
  const startPos = resolveOrigin(options, nodes, data.defaultNode) || [...nodes.values()][0];

  const map = new google.maps.Map(mapEl, {
    center: {lat: startPos.lat, lng: startPos.lng},
    zoom: 15,
    mapTypeId: google.maps.MapTypeId.ROADMAP,
    disableDefaultUI: true,
    clickableIcons: true,
    gestureHandling: options.hero ? 'cooperative' : 'greedy',
    styles: darkMode ? GOOGLE_DARK_STYLES : [],
  });

  if (typeof options.onMapPick === 'function') {
    map.addListener('click', event => {
      if (event.latLng) options.onMapPick({lat: event.latLng.lat(), lng: event.latLng.lng()});
    });
  }

  const infoWindow = new google.maps.InfoWindow();
  let activeShapes = [];
  let activeMarkers = [];
  const markersByNode = new Map();

  function clearLayers() {
    activeShapes.forEach(shape => shape.setMap(null));
    activeMarkers.forEach(marker => marker.setMap(null));
    activeShapes = [];
    activeMarkers = [];
    markersByNode.clear();
  }

  function fitPadding() {
    const isDesktopDock = !options.hero && dockOpen && window.innerWidth > 860;
    return {top: 56, right: 52, bottom: 74, left: isDesktopDock ? 446 : 44};
  }

  const emit = () => reportStatus({
    provider: 'google',
    providerLabel: 'Google Maps',
    satellite,
  });

  let lastOverlay = options;
  function paintOverlay(overlay) {
    lastOverlay = overlay;
    clearLayers();
    const origin = resolveOrigin(overlay, nodes, data.defaultNode);
    const highlightNodes = new Set();
    const bounds = new google.maps.LatLngBounds();
    let pointCount = 0;
    const addBound = (lat, lng) => { bounds.extend({lat, lng}); ++pointCount; };

    const routeColor = darkMode ? '#34d399' : '#0f6b56';
    const casingColor = darkMode ? '#0b1210' : '#ffffff';

    if (overlay.match) {
      const destNode = nodes.get(overlay.match.shop.node);
      const roadCoords = overlay.roadRoute?.coords;
      let path = [];
      if (Array.isArray(roadCoords) && roadCoords.length >= 2) {
        path = roadCoords.map(([lat, lng]) => ({lat, lng}));
        if (origin && Number.isFinite(origin.lat) && haversineMeters(origin.lat, origin.lng, path[0].lat, path[0].lng) <= 25) {
          path.unshift({lat: origin.lat, lng: origin.lng});
        }
        if (destNode && Number.isFinite(destNode.lat)) {
          const end = path[path.length - 1];
          if (haversineMeters(destNode.lat, destNode.lng, end.lat, end.lng) <= 25) {
            path.push({lat: destNode.lat, lng: destNode.lng});
          }
        }
      } else {
        path = overlay.match.path
          .map(id => nodes.get(id))
          .filter(n => n && Number.isFinite(n.lat))
          .map(n => ({lat: n.lat, lng: n.lng}));
      }
      if (path.length >= 2) {
        path.forEach(pt => addBound(pt.lat, pt.lng));
        activeShapes.push(new google.maps.Polyline({
          path, map, strokeColor: casingColor, strokeOpacity: 0.9, strokeWeight: 9, zIndex: 10,
        }));
        activeShapes.push(new google.maps.Polyline({
          path, map, strokeColor: routeColor, strokeOpacity: 0.96, strokeWeight: 5.5, zIndex: 11,
        }));
      }
    }

    let gRadiusCircle = null;
    if (!overlay.hero && origin && Number.isFinite(origin.lat) && Number.isFinite(overlay.radius) && overlay.radius > 0) {
      gRadiusCircle = new google.maps.Circle({
        center: {lat: origin.lat, lng: origin.lng},
        radius: overlay.radius,
        strokeColor: origin.outsideCoverage ? '#c95434' : routeColor,
        strokeOpacity: 0.55,
        strokeWeight: 1.75,
        fillColor: origin.outsideCoverage ? '#c95434' : routeColor,
        fillOpacity: 0.06,
        clickable: false,
        map,
      });
      activeShapes.push(gRadiusCircle);
    }

    if (origin && Number.isFinite(origin.lat)) {
      addBound(origin.lat, origin.lng);
      const originMarker = new google.maps.Marker({
        position: {lat: origin.lat, lng: origin.lng},
        map,
        icon: googleMarkerIcon(google, 'origin'),
        title: origin.name,
        zIndex: 500,
      });
      originMarker.addListener('click', () => {
        infoWindow.setContent(`<div class="map-popup"><strong class="mp-title">${escapeHtml(origin.name)}</strong><p class="mp-sub">${escapeHtml(origin.area || 'Starting point')}</p></div>`);
        infoWindow.open(map, originMarker);
      });
      activeMarkers.push(originMarker);
    }

    if (overlay.nearest && overlay.nearest.listing.quantity <= 0 &&
        (origin?.isCustom || overlay.nearest.shop.node !== overlay.start)) {
      const nNode = nodes.get(overlay.nearest.shop.node);
      if (nNode && Number.isFinite(nNode.lat)) {
        highlightNodes.add(nNode.id);
        addBound(nNode.lat, nNode.lng);
        const outMarker = new google.maps.Marker({
          position: {lat: nNode.lat, lng: nNode.lng},
          map,
          icon: googleMarkerIcon(google, 'out'),
          title: overlay.nearest.shop.name,
          zIndex: 600,
        });
        outMarker.__kind = 'out';
        outMarker.addListener('click', () => {
          infoWindow.setContent(shopPopupHtml(overlay.nearest.shop, nNode, origin, overlay.nearest));
          infoWindow.open(map, outMarker);
        });
        activeMarkers.push(outMarker);
        markersByNode.set(nNode.id, outMarker);
      }
    }

    if (overlay.match) {
      const destNode = nodes.get(overlay.match.shop.node);
      const available = overlay.match.listing.quantity > 0;
      if (destNode && Number.isFinite(destNode.lat)) {
        highlightNodes.add(destNode.id);
        addBound(destNode.lat, destNode.lng);
        if (origin?.isCustom || destNode.id !== overlay.start) {
          const kind = available ? 'store' : 'out';
          const shopMarker = new google.maps.Marker({
            position: {lat: destNode.lat, lng: destNode.lng},
            map,
            icon: googleMarkerIcon(google, kind),
            title: overlay.match.shop.name,
            zIndex: 700,
          });
          shopMarker.__kind = kind;
          shopMarker.addListener('click', () => {
            infoWindow.setContent(shopPopupHtml(overlay.match.shop, destNode, origin, overlay.match));
            infoWindow.open(map, shopMarker);
          });
          activeMarkers.push(shopMarker);
          markersByNode.set(destNode.id, shopMarker);
        }
      }
    }

    for (const [nodeId, list] of shopsByNode) {
      if (highlightNodes.has(nodeId)) continue;
      const node = nodes.get(nodeId);
      if (!node || !Number.isFinite(node.lat)) continue;
      const shop = list[0];
      const dot = new google.maps.Marker({
        position: {lat: node.lat, lng: node.lng},
        map,
        icon: googleMarkerIcon(google, 'dot'),
        title: shop.name,
        zIndex: 100,
      });
      dot.__kind = 'dot';
      dot.addListener('click', () => {
        infoWindow.setContent(shopPopupHtml(shop, node, origin));
        infoWindow.open(map, dot);
      });
      activeMarkers.push(dot);
      markersByNode.set(nodeId, dot);
    }

    if (pointCount > 1) {
      map.fitBounds(bounds, fitPadding());
    } else if (gRadiusCircle && gRadiusCircle.getBounds()) {
      map.fitBounds(gRadiusCircle.getBounds(), fitPadding());
    } else if (pointCount === 1) {
      map.panTo(bounds.getCenter());
      map.setZoom(15);
    }
  }

  let spotlightNodeId = null;
  function highlightShop(nodeId) {
    if (spotlightNodeId !== null && markersByNode.has(spotlightNodeId)) {
      const prev = markersByNode.get(spotlightNodeId);
      prev.setIcon(googleMarkerIcon(google, prev.__kind || 'dot', false));
    }
    spotlightNodeId = nodeId ?? null;
    if (spotlightNodeId !== null && markersByNode.has(spotlightNodeId)) {
      const next = markersByNode.get(spotlightNodeId);
      next.setIcon(googleMarkerIcon(google, next.__kind || 'dot', true));
    }
  }

  emit();
  paintOverlay(options);

  return {
    update(next) { paintOverlay(next); },
    zoom(delta) { map.setZoom((map.getZoom() || 15) + (delta > 0 ? 1 : -1)); },
    setSatellite(enabled) {
      satellite = enabled;
      map.setMapTypeId(satellite ? google.maps.MapTypeId.HYBRID : google.maps.MapTypeId.ROADMAP);
      emit();
    },
    setTheme(isDark) {
      darkMode = Boolean(isDark);
      map.setOptions({styles: darkMode ? GOOGLE_DARK_STYLES : []});
    },
    setDockOpen(open) {
      dockOpen = Boolean(open);
    },
    highlightShop,
    fitAllLahore() {
      const bounds = new google.maps.LatLngBounds();
      for (const node of nodes.values()) {
        if (Number.isFinite(node.lat)) bounds.extend({lat: node.lat, lng: node.lng});
      }
      map.fitBounds(bounds, fitPadding());
    },
    setFullscreen(enabled) {
      map.setOptions({gestureHandling: enabled ? 'greedy' : (options.hero ? 'cooperative' : 'greedy')});
      setTimeout(() => {
        google.maps.event.trigger(map, 'resize');
        if (!enabled && options.hero) {
          const origin = resolveOrigin(lastOverlay, nodes, data.defaultNode);
          if (origin && Number.isFinite(origin.lat)) {
            map.panTo({lat: origin.lat, lng: origin.lng});
            map.setZoom(15);
          }
        }
      }, 90);
    },
    disconnect() {
      clearLayers();
      infoWindow.close();
      container.innerHTML = '';
    },
  };
}

// ---------- Unified Map Controller (Google Maps JS API -> OpenStreetMap Leaflet -> Offline Canvas) ----------

export function createMap(container, data, initial = {}) {
  const nodes = new Map(data.nodes.map(node => [node.id, node]));
  const shopNodes = new Set(data.shops.map(shop => shop.node));
  const shopsByNode = new Map();
  for (const shop of data.shops) {
    if (!shopsByNode.has(shop.node)) shopsByNode.set(shop.node, []);
    shopsByNode.get(shop.node).push(shop);
  }
  const groups = new Map();
  for (const node of nodes.values()) {
    if (!groups.has(node.area)) groups.set(node.area, []);
    groups.get(node.area).push(node);
  }

  let latestOverlay = {...initial};
  let satellite = false;
  let traffic = false;
  let disconnected = false;

  const reportStatus = status => {
    if (!disconnected && typeof initial.onStatusChange === 'function') {
      initial.onStatusChange(status);
    }
  };

  let engine = createCanvasEngine(container, data, nodes, shopNodes, groups, latestOverlay);
  reportStatus({
    provider: 'offline',
    providerLabel: hasGeoCoordinates(data) ? 'Loading map…' : 'Offline map',
    satellite,
  });

  function mountLeaflet() {
    return loadLeaflet().then(L => {
      if (disconnected) return;
      engine?.disconnect();
      engine = createLeafletEngine(L, container, data, nodes, shopsByNode, latestOverlay, reportStatus);
      if (satellite) engine.setSatellite(true);
      if (traffic) engine.setTraffic?.(true);
    }).catch(() => {
      if (disconnected) return;
      reportStatus({provider: 'offline', providerLabel: 'Offline map', satellite: false});
    });
  }

  function mountMapLibre() {
    return loadMapLibre().then(maplibregl => {
      if (disconnected) return;
      engine?.disconnect();
      engine = createMapLibreEngine(maplibregl, container, data, nodes, shopsByNode, latestOverlay, reportStatus);
      if (satellite) engine.setSatellite(true);
      if (traffic) engine.setTraffic?.(true);
    }).catch(() => {
      if (!disconnected) mountLeaflet();
    });
  }

  function mountPreferred() {
    if (!hasGeoCoordinates(data)) return;
    const gmapsKey = getGoogleMapsKey();
    if (gmapsKey) {
      loadGoogleMaps(gmapsKey).then(google => {
        if (disconnected) return;
        engine?.disconnect();
        engine = createGoogleMapsEngine(google, container, data, nodes, shopsByNode, latestOverlay, reportStatus);
        if (satellite) engine.setSatellite(true);
      }).catch(() => {
        if (!disconnected) {
          if (data?.tomtomMaps && hasWebGLSupport()) mountMapLibre();
          else mountLeaflet();
        }
      });
    } else if (data?.tomtomMaps && hasWebGLSupport()) {
      mountMapLibre();
    } else {
      mountLeaflet();
    }
  }

  mountPreferred();

  return {
    update(next) {
      latestOverlay = {...latestOverlay, ...next};
      engine?.update(latestOverlay);
    },
    zoom(delta) {
      engine?.zoom(delta);
    },
    toggleSatellite() {
      satellite = !satellite;
      engine?.setSatellite(satellite);
      return satellite;
    },
    toggleTraffic() {
      traffic = !traffic;
      engine?.setTraffic?.(traffic);
      return traffic;
    },
    setTheme(isDark) {
      engine?.setTheme?.(isDark);
    },
    setDockOpen(open) {
      latestOverlay.dockOpen = Boolean(open);
      engine?.setDockOpen?.(Boolean(open));
    },
    highlightShop(nodeId) {
      engine?.highlightShop?.(nodeId);
    },
    reloadProvider() {
      mountPreferred();
    },
    fitAllLahore() {
      engine?.fitAllLahore?.();
    },
    setFullscreen(enabled) {
      engine?.setFullscreen?.(enabled);
    },
    disconnect() {
      disconnected = true;
      engine?.disconnect();
    },
  };
}
