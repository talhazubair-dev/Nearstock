// NearStock Server-Side Routing Engine
// Tier 1: Google Maps Routes API v2 (TRAFFIC_AWARE) when GOOGLE_MAPS_API_KEY is configured
// Tier 2: TomTom Live Traffic Routing (card-free, 2,500 req/day) when TOMTOM_API_KEY is configured
// Tier 3: Calibrated Multi-Router (OSRM + Valhalla) with Lahore PKT traffic adjustment

const ROUTE_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_ROUTE_CACHE = 400;
const MAX_PAIR_CACHE = 800;

const routeCache = new Map();
const pairCache = new Map();

function getGoogleServerKey() {
  return String(
    process.env.GOOGLE_MAPS_API_KEY
    || process.env.GMAPS_API_KEY
    || process.env.GOOGLE_ROUTES_API_KEY
    || ''
  ).trim();
}

function getTomTomServerKey() {
  return String(
    process.env.TOMTOM_API_KEY
    || process.env.TOMTOM_ROUTING_KEY
    || ''
  ).trim();
}

function coordKey(lat, lng) {
  return `${Number(lat).toFixed(5)},${Number(lng).toFixed(5)}`;
}

function cacheGet(map, key) {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(map, key, value, maxSize) {
  if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { value, expiresAt: Date.now() + ROUTE_CACHE_TTL_MS });
}

function parseGoogleDurationSeconds(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  const m = String(raw || '').match(/^(\d+(?:\.\d+)?)s$/);
  return m ? Math.round(Number(m[1])) : 0;
}

// Decode Google Encoded Polyline (precision = 1e5) or Valhalla Polyline6 (precision = 1e6)
function decodePolyline(encoded, precision = 1e5) {
  const coords = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const len = encoded.length;
  while (index < len) {
    let shift = 0;
    let result = 0;
    let b;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < len);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < len);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);

    coords.push([lat / precision, lng / precision]);
  }
  return coords;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 4800) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Lahore PKT (UTC+5) time-of-day urban traffic multiplier
function lahoreTrafficFactor(now = new Date()) {
  const pktHour = (now.getUTCHours() + 5 + now.getUTCMinutes() / 60) % 24;
  if (pktHour >= 23 || pktHour < 7) return 1.18;          // Late night / early morning free-flow
  if ((pktHour >= 7.5 && pktHour < 10.5) || (pktHour >= 16.5 && pktHour < 21.0)) {
    return 1.56;                                           // Lahore morning/evening rush hour
  }
  return 1.40;                                             // Standard daytime urban traffic
}

export function calibrateLahoreDriveSeconds(distanceMeters, osrmSeconds, valhallaSeconds = null) {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return 0;
  const factor = lahoreTrafficFactor();
  const osrmCalibrated = Number.isFinite(osrmSeconds) && osrmSeconds > 0
    ? osrmSeconds * factor + Math.min(25, Math.max(8, distanceMeters / 250))
    : (distanceMeters / 8.5) * (factor / 1.40) + 15;

  if (Number.isFinite(valhallaSeconds) && valhallaSeconds > 0 && Number.isFinite(osrmSeconds) && osrmSeconds > 0) {
    // Valhalla captures signalized turns well on OSM, but can overestimate when maxspeed tags are missing.
    // Cap Valhalla's influence so it refines turn penalties without inflating long arterials.
    const cappedValhalla = Math.min(valhallaSeconds, osrmSeconds * 1.85 + 20);
    return Math.max(30, Math.round(osrmCalibrated * 0.78 + cappedValhalla * 0.22));
  }
  if (Number.isFinite(valhallaSeconds) && valhallaSeconds > 0) {
    return Math.max(30, Math.round(valhallaSeconds * 0.78));
  }
  return Math.max(30, Math.round(osrmCalibrated));
}

function formatOsrmManeuver(step) {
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
    const text = formatOsrmManeuver(step);
    const prev = merged[merged.length - 1];
    if (prev && road && prev.road === road && step.maneuver?.type !== 'roundabout') {
      prev.meters += meters;
    } else {
      merged.push({ road, text, meters });
    }
  }
  return merged;
}

// ---------- Tier 1: Google Maps Routes API v2 ----------

async function fetchGoogleRouteV2(origin, destination, apiKey) {
  const payload = await fetchJsonWithTimeout(
    'https://routes.googleapis.com/directions/v2:computeRoutes',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.steps.distanceMeters,routes.legs.steps.navigationInstruction',
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
        destination: { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } },
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE',
        computeAlternativeRoutes: false,
        languageCode: 'en-US',
        units: 'METRIC',
      }),
    },
    5500,
  );
  const route = payload?.routes?.[0];
  if (!route || !Number.isFinite(route.distanceMeters)) return null;
  const distance = Math.round(route.distanceMeters);
  const duration = parseGoogleDurationSeconds(route.duration) || calibrateLahoreDriveSeconds(distance, 0);
  const encoded = route.polyline?.encodedPolyline || '';
  const coords = encoded ? decodePolyline(encoded, 1e5) : [];
  const rawSteps = route.legs?.[0]?.steps || [];
  const steps = rawSteps
    .map(s => ({
      road: '',
      text: String(s.navigationInstruction?.instructions || 'Continue along road').replace(/\s+/g, ' ').trim(),
      meters: Math.round(s.distanceMeters || 0),
    }))
    .filter(s => s.meters > 0);
  return { distance, duration, coords, steps, source: 'google' };
}

async function fetchGoogleMatrixV2(origin, destinations, apiKey) {
  const payload = await fetchJsonWithTimeout(
    'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'originIndex,destinationIndex,distanceMeters,duration,status,condition',
      },
      body: JSON.stringify({
        origins: [{ waypoint: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } } }],
        destinations: destinations.map(d => ({
          waypoint: { location: { latLng: { latitude: d.lat, longitude: d.lng } } },
        })),
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE',
      }),
    },
    6000,
  );
  if (!Array.isArray(payload)) return null;
  const results = [];
  for (const elem of payload) {
    const idx = Number(elem?.destinationIndex);
    if (!Number.isInteger(idx) || !destinations[idx]) continue;
    if (elem.condition && elem.condition !== 'ROUTE_EXISTS') continue;
    if (!Number.isFinite(elem.distanceMeters)) continue;
    const distance = Math.round(elem.distanceMeters);
    const duration = parseGoogleDurationSeconds(elem.duration) || calibrateLahoreDriveSeconds(distance, 0);
    results.push({ id: destinations[idx].id, distance, duration, source: 'google' });
  }
  return results.length ? results : null;
}

// ---------- Tier 2: TomTom Orbis Maps v2 Live Traffic Routing (Card-Free, Real-Time Traffic) ----------

async function fetchTomTomRoute(origin, destination, apiKey) {
  if (Math.abs(origin.lat - destination.lat) < 1e-6 && Math.abs(origin.lng - destination.lng) < 1e-6) {
    return { distance: 0, duration: 0, coords: [[origin.lat, origin.lng]], steps: [], source: 'tomtom' };
  }
  const url = `https://api.tomtom.com/maps/orbis/routing/calculateRoute/${origin.lat},${origin.lng}:${destination.lat},${destination.lng}/json?apiVersion=2&traffic=live&travelMode=car&routeType=fast&instructionsType=text&guidanceVersion=2&instructionPhonetics=none&language=en-US&key=${encodeURIComponent(apiKey)}`;
  const payload = await fetchJsonWithTimeout(url, {}, 5500);
  const route = payload?.routes?.[0];
  if (!route || !Number.isFinite(route.summary?.lengthInMeters)) return null;
  const distance = Math.round(route.summary.lengthInMeters);
  const duration = Math.round(route.summary.travelTimeInSeconds || calibrateLahoreDriveSeconds(distance, 0));
  const pts = route.legs?.[0]?.points || [];
  const coords = pts.map(p => [p.latitude, p.longitude]);
  const rawInst = route.guidance?.instructions || [];
  const steps = [];
  for (let i = 0; i < rawInst.length; i++) {
    const inst = rawInst[i];
    if (inst.maneuver === 'ARRIVE') continue;
    const nextOffset = rawInst[i + 1]?.routeOffsetInMeters ?? distance;
    const segMeters = Math.max(0, Math.round(nextOffset - (inst.routeOffsetInMeters || 0)));
    if (segMeters <= 0) continue;
    const text = String(inst.instructionMessage || inst.message || 'Continue along road').replace(/\s+/g, ' ').trim();
    const road = String(inst.nextRoadInfo?.streetName?.text || inst.street || '').trim();
    steps.push({ road, text, meters: segMeters });
  }
  return { distance, duration, coords, steps, source: 'tomtom' };
}

async function fetchTomTomMatrix(origin, destinations, apiKey) {
  // Query TomTom Orbis Maps v2 in small parallel batches (respects 5 QPS free tier) so every shop card
  // matches the exact same Orbis street network + real-time traffic as calculateRoute.
  const results = [];
  const batchLimit = destinations.slice(0, 12);
  const chunkSize = 4;
  for (let i = 0; i < batchLimit.length; i += chunkSize) {
    const chunk = batchLimit.slice(i, i + chunkSize);
    const settled = await Promise.allSettled(
      chunk.map(async dest => {
        if (Math.abs(origin.lat - dest.lat) < 1e-6 && Math.abs(origin.lng - dest.lng) < 1e-6) {
          return { id: dest.id, distance: 0, duration: 0, source: 'tomtom' };
        }
        const url = `https://api.tomtom.com/maps/orbis/routing/calculateRoute/${origin.lat},${origin.lng}:${dest.lat},${dest.lng}/json?apiVersion=2&traffic=live&travelMode=car&routeType=fast&key=${encodeURIComponent(apiKey)}`;
        const payload = await fetchJsonWithTimeout(url, {}, 4800);
        const route = payload?.routes?.[0];
        if (!route || !Number.isFinite(route.summary?.lengthInMeters)) return null;
        const distance = Math.round(route.summary.lengthInMeters);
        const duration = Math.round(route.summary.travelTimeInSeconds || calibrateLahoreDriveSeconds(distance, 0));
        return { id: dest.id, distance, duration, source: 'tomtom' };
      }),
    );
    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value) results.push(s.value);
    }
  }
  return results.length ? results : null;
}

// ---------- Tier 3: Calibrated OSRM + Valhalla Multi-Router ----------

async function fetchOsrmRoute(origin, destination) {
  const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson&steps=true`;
  const payload = await fetchJsonWithTimeout(url, {}, 4500);
  const route = payload?.routes?.[0];
  if (!route || !Number.isFinite(route.distance)) return null;
  return {
    distance: Math.round(route.distance),
    rawDuration: Number(route.duration) || 0,
    coords: (route.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng]),
    steps: parseOsrmSteps(route.legs?.[0]),
  };
}

async function fetchValhallaRoute(origin, destination) {
  const payload = await fetchJsonWithTimeout(
    'https://valhalla1.openstreetmap.de/route',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locations: [
          { lat: origin.lat, lon: origin.lng },
          { lat: destination.lat, lon: destination.lng },
        ],
        costing: 'auto',
        units: 'kilometers',
      }),
    },
    3200,
  );
  const leg = payload?.trip?.legs?.[0];
  if (!leg || !Number.isFinite(leg.summary?.length)) return null;
  return {
    distance: Math.round(leg.summary.length * 1000),
    rawDuration: Number(leg.summary.time) || 0,
    coords: leg.shape ? decodePolyline(leg.shape, 1e6) : [],
    steps: (leg.maneuvers || [])
      .filter(m => Number(m.length) > 0 && m.type !== 4)
      .map(m => ({
        road: '',
        text: String(m.instruction || 'Continue along road').trim(),
        meters: Math.round(Number(m.length) * 1000),
      })),
  };
}

export async function computeRoute(origin, destination) {
  const key = `${coordKey(origin.lat, origin.lng)}->${coordKey(destination.lat, destination.lng)}`;
  const cached = cacheGet(routeCache, key);
  if (cached) return cached;

  const gKey = getGoogleServerKey();
  if (gKey) {
    try {
      const gRoute = await fetchGoogleRouteV2(origin, destination, gKey);
      if (gRoute) {
        cacheSet(routeCache, key, gRoute, MAX_ROUTE_CACHE);
        cacheSet(pairCache, key, { distance: gRoute.distance, duration: gRoute.duration, source: 'google' }, MAX_PAIR_CACHE);
        return gRoute;
      }
    } catch {
      // Fall through cleanly
    }
  }

  const ttKey = getTomTomServerKey();
  if (ttKey) {
    try {
      const ttRoute = await fetchTomTomRoute(origin, destination, ttKey);
      if (ttRoute) {
        cacheSet(routeCache, key, ttRoute, MAX_ROUTE_CACHE);
        cacheSet(pairCache, key, { distance: ttRoute.distance, duration: ttRoute.duration, source: 'tomtom' }, MAX_PAIR_CACHE);
        return ttRoute;
      }
    } catch {
      // Fall through cleanly
    }
  }

  const [osrmRes, valhallaRes] = await Promise.allSettled([
    fetchOsrmRoute(origin, destination),
    fetchValhallaRoute(origin, destination),
  ]);
  const osrm = osrmRes.status === 'fulfilled' ? osrmRes.value : null;
  const valhalla = valhallaRes.status === 'fulfilled' ? valhallaRes.value : null;

  if (!osrm && !valhalla) return null;

  const primary = osrm || valhalla;
  const distance = primary.distance;
  const duration = calibrateLahoreDriveSeconds(
    distance,
    osrm?.rawDuration ?? null,
    valhalla?.rawDuration ?? null,
  );
  const result = {
    distance,
    duration,
    coords: primary.coords,
    steps: primary.steps,
    source: osrm && valhalla ? 'calibrated-multi' : 'calibrated-road',
  };
  cacheSet(routeCache, key, result, MAX_ROUTE_CACHE);
  cacheSet(pairCache, key, { distance: result.distance, duration: result.duration, source: result.source }, MAX_PAIR_CACHE);
  return result;
}

export async function computeDistanceMatrix(origin, destinations) {
  const cleanDests = (Array.isArray(destinations) ? destinations : [])
    .filter(d => d && Number.isFinite(Number(d.lat)) && Number.isFinite(Number(d.lng)))
    .slice(0, 40)
    .map(d => ({ id: d.id, lat: Number(d.lat), lng: Number(d.lng) }));

  if (!cleanDests.length) return { entries: [], source: 'none' };

  const entries = [];
  const missing = [];
  for (const dest of cleanDests) {
    const key = `${coordKey(origin.lat, origin.lng)}->${coordKey(dest.lat, dest.lng)}`;
    const hit = cacheGet(pairCache, key);
    if (hit) {
      entries.push({ id: dest.id, ...hit });
    } else {
      missing.push(dest);
    }
  }
  if (!missing.length) {
    return { entries, source: entries[0]?.source || 'cache' };
  }

  const gKey = getGoogleServerKey();
  if (gKey) {
    try {
      const gEntries = await fetchGoogleMatrixV2(origin, missing, gKey);
      if (gEntries && gEntries.length) {
        for (const item of gEntries) {
          const d = missing.find(x => x.id === item.id);
          if (d) {
            cacheSet(
              pairCache,
              `${coordKey(origin.lat, origin.lng)}->${coordKey(d.lat, d.lng)}`,
              { distance: item.distance, duration: item.duration, source: 'google' },
              MAX_PAIR_CACHE,
            );
          }
          entries.push(item);
        }
        return { entries, source: 'google' };
      }
    } catch {
      // Fall through cleanly to OSRM table
    }
  }

  const ttKey = getTomTomServerKey();
  if (ttKey) {
    try {
      const ttEntries = await fetchTomTomMatrix(origin, missing, ttKey);
      if (ttEntries && ttEntries.length) {
        for (const item of ttEntries) {
          const d = missing.find(x => x.id === item.id);
          if (d) {
            cacheSet(
              pairCache,
              `${coordKey(origin.lat, origin.lng)}->${coordKey(d.lat, d.lng)}`,
              { distance: item.distance, duration: item.duration, source: 'tomtom' },
              MAX_PAIR_CACHE,
            );
          }
          entries.push(item);
        }
        return { entries, source: 'tomtom' };
      }
    } catch {
      // Fall through cleanly to OSRM table
    }
  }

  try {
    const coords = [`${origin.lng},${origin.lat}`, ...missing.map(d => `${d.lng},${d.lat}`)].join(';');
    const url = `https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&annotations=distance,duration`;
    const payload = await fetchJsonWithTimeout(url, {}, 5000);
    const distances = payload?.distances?.[0] || [];
    const durations = payload?.durations?.[0] || [];
    missing.forEach((dest, idx) => {
      const dist = distances[idx + 1];
      const dur = durations[idx + 1];
      if (Number.isFinite(dist)) {
        const roundedDist = Math.round(dist);
        const entry = {
          distance: roundedDist,
          duration: calibrateLahoreDriveSeconds(roundedDist, dur, null),
          source: 'calibrated-road',
        };
        cacheSet(pairCache, `${coordKey(origin.lat, origin.lng)}->${coordKey(dest.lat, dest.lng)}`, entry, MAX_PAIR_CACHE);
        entries.push({ id: dest.id, ...entry });
      }
    });
  } catch {
    // Return any cached entries cleanly
  }

  return { entries, source: entries[0]?.source || 'calibrated-road' };
}

export function isGoogleRoutesEnabled() {
  return Boolean(getGoogleServerKey());
}

export function isTomTomEnabled() {
  return Boolean(getTomTomServerKey());
}

const styleCache = new Map();
const STYLE_CACHE_TTL_MS = 60 * 60 * 1000;

function preferEnglishExpression(expr) {
  if (expr === '{name}') {
    return ['coalesce', ['get', 'name_en'], ['get', 'name']];
  }
  if (!Array.isArray(expr)) return expr;
  if (expr.length === 2 && expr[0] === 'get' && expr[1] === 'name') {
    return ['coalesce', ['get', 'name_en'], ['get', 'name']];
  }
  return expr.map(item => preferEnglishExpression(item));
}

export async function fetchMapStyle(mode = 'light', traffic = false) {
  const key = getTomTomServerKey();
  if (!key) return null;
  const cleanMode = mode === 'dark' || mode === 'satellite' ? mode : 'light';
  const mapParam = cleanMode === 'dark'
    ? 'basic_street-dark'
    : cleanMode === 'satellite'
      ? 'basic_street-satellite'
      : 'basic_street-light';
  const trafficParam = traffic
    ? `&trafficFlow=${cleanMode === 'light' ? 'flow_relative-light' : 'flow_relative-dark'}`
    : '';
  const cacheKey = `${cleanMode}:${traffic ? 1 : 0}`;
  const hit = styleCache.get(cacheKey);
  if (hit && Date.now() < hit.expiresAt) return hit.value;

  const url = `https://api.tomtom.com/maps/orbis/assets/styles/*/style.json?apiVersion=1&map=${mapParam}${trafficParam}&key=${encodeURIComponent(key)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const styleJson = await res.json();
    // Request crisp English labels across Lahore and cap vector overzoom at z=16 so zooming z16..19 is instant 60 FPS on GPU
    const vt = styleJson?.sources?.vectorTiles;
    if (vt && Array.isArray(vt.tiles)) {
      vt.tiles = vt.tiles.map(t => (t.includes('language=') ? t : `${t}${t.includes('?') ? '&' : '?'}language=en-GB`));
      vt.maxzoom = 16;
    }
    // Rewrite every symbol layer to prefer English (name_en) and tune font sizes/padding to match Google Maps
    // (TomTom's default 17-21px road/POI labels collide and hide surrounding location names!)
    if (Array.isArray(styleJson?.layers)) {
      for (const layer of styleJson.layers) {
        if (layer?.type !== 'symbol' || !layer.layout) continue;
        if (layer.layout['text-field'] !== undefined) {
          layer.layout['text-field'] = preferEnglishExpression(layer.layout['text-field']);
        }
        const id = String(layer.id || '');
        if (id === 'TransitLabels - Road') {
          layer.layout['text-font'] = ['Noto-Medium'];
          layer.layout['text-size'] = [
            'interpolate', ['linear'], ['zoom'],
            10, ['match', ['get', 'category'], ['motorway', 'trunk', 'primary'], 11.5, ['secondary', 'tertiary'], 11, 10],
            14, ['match', ['get', 'category'], ['motorway', 'trunk', 'primary'], 12.5, ['secondary', 'tertiary'], 12, 11],
            18, ['match', ['get', 'category'], ['motorway', 'trunk', 'primary'], 14, ['secondary', 'tertiary'], 13, 12],
          ];
          layer.layout['text-padding'] = 1;
          layer.layout['symbol-spacing'] = 240;
        } else if (id === 'POI') {
          layer.layout['text-font'] = ['Noto-Medium'];
          layer.layout['text-size'] = ['interpolate', ['linear'], ['zoom'], 12, 10.5, 15, 11.5, 18, 12.5];
          layer.layout['text-padding'] = 1;
          layer.layout['icon-padding'] = 1;
          layer.layout['text-max-width'] = 9;
        } else if (id === 'POI - Micro') {
          if (typeof layer.minzoom === 'number' && layer.minzoom > 14) layer.minzoom = 14;
          layer.layout['icon-padding'] = 1;
        } else if (id === 'Places - Neighbourhood') {
          layer.minzoom = 11;
          layer.layout['text-font'] = ['Noto-Medium'];
          layer.layout['text-size'] = ['interpolate', ['linear'], ['zoom'], 11, 10.5, 14, 12.5, 16, 13.5];
          layer.layout['text-letter-spacing'] = 0.04;
          layer.layout['text-padding'] = 1;
        } else if (id === 'Places - Village / Hamlet') {
          layer.layout['text-font'] = ['Noto-Medium'];
          layer.layout['text-size'] = ['interpolate', ['linear'], ['zoom'], 10, 10.5, 15, 13];
          layer.layout['text-padding'] = 1;
        } else if (id === 'Places - Town') {
          layer.layout['text-font'] = ['Noto-Medium'];
          layer.layout['text-size'] = ['interpolate', ['linear'], ['zoom'], 8, 12, 14, 15];
          layer.layout['text-padding'] = 1;
        } else if (id === 'Places - City') {
          layer.layout['text-font'] = ['Noto-Medium'];
          layer.layout['text-size'] = ['interpolate', ['linear'], ['zoom'], 5, 12, 10, 16, 15, 20];
        } else if (id === 'Places - Label point') {
          layer.layout['text-font'] = ['Noto-Medium'];
          layer.layout['text-size'] = ['interpolate', ['linear'], ['zoom'], 8, 10.5, 13, 12.5];
        }
      }
    }
    styleCache.set(cacheKey, { value: styleJson, expiresAt: Date.now() + STYLE_CACHE_TTL_MS });
    return styleJson;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchMapTile(style, z, x, y) {
  const key = getTomTomServerKey();
  if (!key) return null;
  if (!Number.isInteger(z) || z < 0 || z > 20) return null;
  const maxCoord = 1 << z;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= maxCoord || y >= maxCoord) {
    return null;
  }

  let upstreamUrl = '';
  let cacheControl = 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400';
  if (style === 'street-light' || style === 'street-dark') {
    upstreamUrl = `https://api.tomtom.com/maps/orbis/map-display/tile/${z}/${x}/${y}.png?apiVersion=1&style=${style}&tileSize=512&language=en-GB&key=${encodeURIComponent(key)}`;
  } else if (style === 'traffic') {
    upstreamUrl = `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/${z}/${x}/${y}.png?tileSize=512&key=${encodeURIComponent(key)}`;
    cacheControl = 'public, max-age=60, s-maxage=60, stale-while-revalidate=120';
  } else {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(upstreamUrl, { signal: controller.signal });
    if (!res.ok) return null;
    const body = await res.arrayBuffer();
    return {
      body,
      contentType: res.headers.get('content-type') || 'image/png',
      cacheControl,
    };
  } finally {
    clearTimeout(timer);
  }
}
