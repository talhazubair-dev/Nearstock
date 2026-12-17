// NearStock Vercel Serverless API (AVLTree + LinkedList + Trie + Dijkstra + Upstash Redis)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {handleChatRequest} from './chat-engine.js';
import {computeRoute, computeDistanceMatrix, isGoogleRoutesEnabled, isTomTomEnabled, fetchMapTile, fetchMapStyle} from './routing.js';

const EARTH_RADIUS = 6371000.0;
const MAX_ID = 1000000;
const MAX_QTY = 1000000;
const MAX_PRICE = 100000000;

function haversineMeters(lat1, lng1, lat2, lng2) {
  const rad = d => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function normalized(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function splitWords(text) {
  return normalized(text).match(/[a-z0-9]+/g) || [];
}

function parseKeywords(raw) {
  const out = [];
  const seen = new Set();
  for (const part of String(raw ?? '').split(/[|;]/)) {
    const k = normalized(part);
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

function withinEditDistanceOne(a, b) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 1) return false;
  let i = 0, j = 0, diffs = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      if (++diffs > 1) return false;
      if (m > n) i++;
      else if (n > m) j++;
      else {
        i++;
        j++;
      }
    }
  }
  if (i < m || j < n) diffs++;
  return diffs <= 1;
}

function normalizePhone(raw) {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.startsWith('0092')) digits = '0' + digits.slice(4);
  else if (digits.startsWith('92') && digits.length >= 11) digits = '0' + digits.slice(2);
  return digits;
}

function requireShopAuth(request, shop, bodyPassword = null) {
  if (!shop?.passwordHash) return null;
  const supplied = bodyPassword !== null && bodyPassword !== undefined && String(bodyPassword).trim() !== ''
    ? String(bodyPassword)
    : (request.headers.get('x-shop-password') || '');
  if (!verifyShopPassword(supplied, shop.passwordHash)) {
    return jsonResponse({
      error: 'Incorrect or missing shop password. Enter the store password to manage this shop.',
      authRequired: true,
    }, 403);
  }
  return null;
}

function hashShopPassword(raw) {
  const pw = String(raw ?? '').trim();
  if (pw.length < 4 || pw.length > 64) {
    throw new Error('Set a shop password between 4 and 64 characters.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyShopPassword(raw, stored) {
  if (!stored || typeof stored !== 'string' || !stored.includes(':')) return false;
  const pw = String(raw ?? '').trim();
  if (!pw) return false;
  const [salt, hex] = stored.split(':');
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(pw, salt, expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function publicShop(shop, baseMaxShopId, includeOwner = false) {
  const {owner, passwordHash, ...rest} = shop;
  return {
    ...rest,
    ...(includeOwner ? {owner} : {}),
    custom: shop.id > baseMaxShopId,
    hasPassword: Boolean(passwordHash),
  };
}

function parseCsvLine(line) {
  const fields = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === ',') {
      fields.push(field);
      field = '';
    } else if (ch === '"' && field.length === 0) {
      quoted = true;
    } else {
      field += ch;
    }
  }
  fields.push(field);
  return fields;
}

function readCsv(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return raw
    .split(/\r?\n/)
    .filter(line => line.length > 0)
    .map(parseCsvLine);
}

// ---------- Self-Balancing AVL Tree for Spatial Nearest-Node Lookup ----------

class AVLTree {
  constructor() {
    this.root = null;
  }

  heightOf(node) {
    return node ? node.height : 0;
  }

  balanceFactor(node) {
    return node ? this.heightOf(node.left) - this.heightOf(node.right) : 0;
  }

  updateHeight(node) {
    node.height = 1 + Math.max(this.heightOf(node.left), this.heightOf(node.right));
  }

  rotateRight(y) {
    const x = y.left;
    const t2 = x.right;
    y.left = t2;
    this.updateHeight(y);
    x.right = y;
    this.updateHeight(x);
    return x;
  }

  rotateLeft(x) {
    const y = x.right;
    const t2 = y.left;
    x.right = t2;
    this.updateHeight(x);
    y.left = x;
    this.updateHeight(y);
    return y;
  }

  insertNode(node, point) {
    if (!node) return {point, height: 1, left: null, right: null};
    const cmp =
      point.lat !== node.point.lat
        ? point.lat - node.point.lat
        : point.lng !== node.point.lng
          ? point.lng - node.point.lng
          : point.id - node.point.id;
    if (cmp < 0) node.left = this.insertNode(node.left, point);
    else node.right = this.insertNode(node.right, point);

    this.updateHeight(node);
    const balance = this.balanceFactor(node);
    if (balance > 1) {
      if (this.balanceFactor(node.left) < 0) node.left = this.rotateLeft(node.left);
      return this.rotateRight(node);
    }
    if (balance < -1) {
      if (this.balanceFactor(node.right) > 0) node.right = this.rotateRight(node.right);
      return this.rotateLeft(node);
    }
    return node;
  }

  build(nodesMap) {
    this.root = null;
    for (const node of nodesMap.values()) {
      if (node.selectable && Number.isFinite(node.lat) && Number.isFinite(node.lng)) {
        this.root = this.insertNode(this.root, {id: node.id, lat: node.lat, lng: node.lng});
      }
    }
  }

  nearest(lat, lng) {
    if (!this.root) return null;
    let bestId = -1;
    let bestMeters = Infinity;
    const visit = branch => {
      if (!branch) return;
      const dist = haversineMeters(lat, lng, branch.point.lat, branch.point.lng);
      if (dist < bestMeters || (dist === bestMeters && branch.point.id < bestId)) {
        bestMeters = dist;
        bestId = branch.point.id;
      }
      const near = lat < branch.point.lat ? branch.left : branch.right;
      const far = lat < branch.point.lat ? branch.right : branch.left;
      visit(near);
      const latMeters = haversineMeters(lat, lng, branch.point.lat, lng);
      if (latMeters < bestMeters) visit(far);
    };
    visit(this.root);
    return bestId < 0 ? null : {id: bestId, meters: Math.round(bestMeters)};
  }
}

// ---------- Multi-Product Prefix Trie ----------

class Trie {
  constructor() {
    this.root = {children: new Map(), products: []};
  }

  insert(key, productId) {
    let branch = this.root;
    for (const ch of key) {
      if (!branch.children.has(ch)) {
        branch.children.set(ch, {children: new Map(), products: []});
      }
      branch = branch.children.get(ch);
    }
    if (!branch.products.includes(productId)) branch.products.push(productId);
  }

  prefix(key, limit) {
    let branch = this.root;
    for (const ch of key) {
      branch = branch.children.get(ch);
      if (!branch) return [];
    }
    const result = [];
    const seen = new Set();
    const collect = node => {
      if (result.length >= limit) return;
      for (const id of node.products) {
        if (result.length >= limit) return;
        if (!seen.has(id)) {
          seen.add(id);
          result.push(id);
        }
      }
      const keys = [...node.children.keys()].sort();
      for (const k of keys) {
        if (result.length >= limit) break;
        collect(node.children.get(k));
      }
    };
    collect(branch);
    return result;
  }
}

// ---------- Singly Linked List Registry for Shop & Product Registration ----------

class LinkedList {
  constructor() {
    this.head = null;
    this.tail = null;
    this.length = 0;
  }

  append(data) {
    const node = {data, next: null};
    if (!this.head) {
      this.head = node;
      this.tail = node;
    } else {
      this.tail.next = node;
      this.tail = node;
    }
    this.length++;
    return node;
  }

  findById(id) {
    for (let cur = this.head; cur; cur = cur.next) {
      if (cur.data.id === id) return cur;
    }
    return null;
  }

  upsert(data) {
    const existing = this.findById(data.id);
    if (existing) existing.data = data;
    else this.append(data);
  }

  removeById(id) {
    let prev = null;
    for (let cur = this.head; cur; prev = cur, cur = cur.next) {
      if (cur.data.id === id) {
        if (!prev) this.head = cur.next;
        else prev.next = cur.next;
        if (this.tail === cur) this.tail = prev;
        this.length--;
        return true;
      }
    }
    return false;
  }

  toArray() {
    const out = [];
    for (let cur = this.head; cur; cur = cur.next) out.push(cur.data);
    return out;
  }
}

// ---------- Market Engine (mirrors src/nearstock.cpp) ----------

class Market {
  constructor(dataDir) {
    this.area = {name: 'Lahore', defaultNode: 0, mapStyle: 'city'};
    this.nodes = new Map();
    this.roads = [];
    this.adjacency = new Map();
    this.productRegistry = new LinkedList();
    this.shopRegistry = new LinkedList();
    this.products = new Map();
    this.shops = new Map();
    this.byProduct = new Map();
    this.productNames = new Map();
    this.aliasNames = new Map();
    this.trie = new Trie();
    this.keywordTrie = new Trie();
    this.spatialIndex = new AVLTree();

    const areaFile = path.join(dataDir, 'area.csv');
    if (fs.existsSync(areaFile)) {
      const [row] = readCsv(areaFile);
      if (row) this.area = {name: row[0], defaultNode: Number(row[1]), mapStyle: row[2]};
    }

    for (const f of readCsv(path.join(dataDir, 'nodes.csv'))) {
      const id = Number(f[0]);
      const lat = f.length >= 8 && f[6] !== '' ? Number(f[6]) : undefined;
      const lng = f.length >= 8 && f[7] !== '' ? Number(f[7]) : undefined;
      const node = {
        id,
        name: f[1],
        x: Number(f[2]),
        y: Number(f[3]),
        selectable: Number(f[4]) === 1,
        area: f[5] || '',
        ...(Number.isFinite(lat) && Number.isFinite(lng) ? {lat, lng} : {}),
      };
      this.nodes.set(id, node);
      this.adjacency.set(id, []);
    }
    this.spatialIndex.build(this.nodes);

    for (const f of readCsv(path.join(dataDir, 'roads.csv'))) {
      const road = {from: Number(f[0]), to: Number(f[1]), meters: Number(f[2]), name: f[3]};
      const idx = this.roads.length;
      this.roads.push(road);
      this.adjacency.get(road.from).push(idx);
      this.adjacency.get(road.to).push(idx);
    }

    for (const f of readCsv(path.join(dataDir, 'seed.csv'))) {
      const type = f[0];
      if (type === 'type') continue;
      const id = Number(f[1]);
      if (type === 'product') {
        const keywords = f.length > 4 && f[4] ? parseKeywords(f[4]) : [];
        const product = {id, name: f[2], category: f[3], keywords};
        this.productRegistry.append(product);
        this.products.set(id, product);
        this.productNames.set(normalized(product.name), id);
        this.indexProduct(product);
      } else if (type === 'shop') {
        const parsedAccept = f[7] !== undefined && f[7] !== '' ? Number(f[7]) : 10;
        const acceptMinutes = [2, 4, 6, 8, 10].includes(parsedAccept) ? parsedAccept : 10;
        const shop = {
          id,
          node: Number(f[2]),
          name: f[3],
          owner: f[4],
          phone: f[5],
          category: f[6],
          acceptMinutes,
        };
        this.shopRegistry.append(shop);
        this.shops.set(id, shop);
      } else if (type === 'stock') {
        const shop = Number(f[2]);
        const qty = Number(f[3]);
        const price = Number(f[4]);
        const updated = f[5] || '';
        if (!this.byProduct.has(id)) this.byProduct.set(id, new Map());
        this.byProduct.get(id).set(shop, {
          product: id,
          shop,
          quantity: qty < 0 ? null : qty,
          price,
          updated: updated || null,
        });
      }
    }
    this.baseMaxShopId = this.shops.size ? Math.max(...this.shops.keys()) : 0;
  }

  indexProduct(product) {
    const key = normalized(product.name);
    this.trie.insert(key, product.id);
    for (const word of splitWords(key)) {
      if (word.length >= 2) this.keywordTrie.insert(word, product.id);
    }
    for (const alias of product.keywords) {
      const norm = normalized(alias);
      if (!norm) continue;
      this.keywordTrie.insert(norm, product.id);
      if (!this.aliasNames.has(norm)) this.aliasNames.set(norm, []);
      const list = this.aliasNames.get(norm);
      if (!list.includes(product.id)) list.push(product.id);
      for (const word of splitWords(norm)) {
        if (word.length >= 2) this.keywordTrie.insert(word, product.id);
      }
    }
  }

  suggest(prefix, limit = 8) {
    const q = normalized(prefix);
    const results = [];
    const seen = new Set();
    const push = id => {
      if (results.length >= limit || seen.has(id)) return;
      seen.add(id);
      results.push(this.products.get(id));
    };

    if (!q) {
      for (const id of this.trie.prefix('', limit)) push(id);
      return results;
    }

    if (this.productNames.has(q)) push(this.productNames.get(q));
    for (const id of this.trie.prefix(q, limit)) push(id);
    if (this.aliasNames.has(q)) {
      for (const id of this.aliasNames.get(q)) push(id);
    }
    if (results.length < limit) {
      for (const id of this.keywordTrie.prefix(q, limit * 2)) push(id);
    }
    if (results.length < limit) {
      const queryWords = splitWords(q);
      for (const [id, product] of this.products) {
        if (results.length >= limit) break;
        if (seen.has(id)) continue;
        const normName = normalized(product.name);
        let matched = normName.includes(q) || product.keywords.some(kw => kw.includes(q));
        if (!matched && queryWords.length > 1) {
          const haystack = `${normName} ${product.keywords.join(' ')}`;
          matched = queryWords.every(w => haystack.includes(w));
        }
        if (matched) push(id);
      }
    }
    if (results.length < limit && q.length >= 4 && !q.includes(' ')) {
      for (const [id, product] of this.products) {
        if (results.length >= limit) break;
        if (seen.has(id)) continue;
        const matched =
          splitWords(product.name).some(w => withinEditDistanceOne(q, w)) ||
          product.keywords.some(kw =>
            withinEditDistanceOne(q, kw) || splitWords(kw).some(w => withinEditDistanceOne(q, w))
          );
        if (matched) push(id);
      }
    }
    return results;
  }

  search(productId, start, radius, limit = 6, customOrigin = null) {
    if (!this.nodes.has(start)) throw new Error('Choose a valid starting location.');
    const product = this.products.get(productId);
    if (!product) throw new Error('Choose a product from the catalog.');
    if (radius < 0) throw new Error('The search radius cannot be negative.');

    const listings = this.byProduct.get(productId);
    const hasCustom = Boolean(
      customOrigin && Number.isFinite(customOrigin.lat) && Number.isFinite(customOrigin.lng),
    );
    const startNode = this.nodes.get(start);
    const originLat = hasCustom ? customOrigin.lat : startNode?.lat;
    const originLng = hasCustom ? customOrigin.lng : startNode?.lng;
    const nearestSnap = hasCustom ? this.spatialIndex.nearest(customOrigin.lat, customOrigin.lng) : null;
    const outsideCoverage = Boolean(nearestSnap && nearestSnap.meters > 25000);

    if (!listings) {
      return {product, nearest: null, available: [], closestOutside: null, outsideCoverage};
    }

    // Dijkstra shortest path within radius (expanded slightly when customOrigin is inside coverage so local paths exist)
    const dijkstraRadius = hasCustom && !outsideCoverage ? Math.min(50000, radius + 3000) : radius;
    const dist = new Map([[start, 0]]);
    const prev = new Map();
    const heap = [[0, start]];
    const popMin = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        while (true) {
          let s = i;
          const l = 2 * i + 1, r = 2 * i + 2;
          if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
          if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
          if (s === i) break;
          [heap[i], heap[s]] = [heap[s], heap[i]];
          i = s;
        }
      }
      return top;
    };
    const pushHeap = item => {
      heap.push(item);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };

    if (!outsideCoverage) {
      while (heap.length) {
        const [curDist, node] = popMin();
        if (curDist !== dist.get(node)) continue;
        for (const roadIdx of this.adjacency.get(node) || []) {
          const road = this.roads[roadIdx];
          const next = node === road.from ? road.to : road.from;
          if (road.meters > dijkstraRadius - curDist) continue;
          const nextDist = curDist + road.meters;
          if (dist.has(next) && dist.get(next) <= nextDist) continue;
          dist.set(next, nextDist);
          prev.set(next, {node, roadIdx});
          pushHeap([nextDist, next]);
        }
      }
    }

    // Stable O(n log n) Merge Sort with 6-level tie-breaking for shops at the same location:
    // 1. Road distance (asc) -> 2. In-stock first -> 3. Lowest price (asc)
    // -> 4. Higher available stock (desc) -> 5. Faster acceptance timer (asc)
    // -> 6. Freshest stock update (desc) -> 7. Shop ID (asc)
    const compareCandidates = (a, b) => {
      if (a.meters !== b.meters) return a.meters - b.meters;
      if (a.inStockRank !== b.inStockRank) return a.inStockRank - b.inStockRank;
      if (a.price !== b.price) return a.price - b.price;
      if (a.quantity !== b.quantity) return b.quantity - a.quantity;
      if (a.acceptMinutes !== b.acceptMinutes) return a.acceptMinutes - b.acceptMinutes;
      if (a.updated !== b.updated) return a.updated > b.updated ? -1 : 1;
      return a.shopId - b.shopId;
    };

    const mergeSort = arr => {
      if (arr.length <= 1) return arr;
      const mid = arr.length >> 1;
      const left = mergeSort(arr.slice(0, mid));
      const right = mergeSort(arr.slice(mid));
      const out = [];
      let i = 0, j = 0;
      while (i < left.length && j < right.length) {
        if (compareCandidates(left[i], right[j]) <= 0) out.push(left[i++]);
        else out.push(right[j++]);
      }
      while (i < left.length) out.push(left[i++]);
      while (j < right.length) out.push(right[j++]);
      return out;
    };

    const rawCandidates = [];
    let closestOutsideInStock = null;
    let closestOutsideAny = null;
    const considerOutside = (shop, shopNode, distanceMeters, inStock) => {
      const rec = {
        distance: Math.round(distanceMeters),
        shopName: shop.name,
        area: shopNode?.area || shopNode?.name || '',
        inStock,
      };
      if (inStock && (!closestOutsideInStock || rec.distance < closestOutsideInStock.distance)) {
        closestOutsideInStock = rec;
      }
      if (!closestOutsideAny || rec.distance < closestOutsideAny.distance) {
        closestOutsideAny = rec;
      }
    };

    for (const [shopId, listing] of listings) {
      const shop = this.shops.get(shopId);
      if (!shop) continue;
      const shopNode = this.nodes.get(shop.node);
      const qty = listing.quantity === null ? -1 : Number(listing.quantity);
      const inStock = qty > 0;

      const hasCoords = Number.isFinite(originLat) && Number.isFinite(originLng)
        && Number.isFinite(shopNode?.lat) && Number.isFinite(shopNode?.lng);
      const hav = hasCoords
        ? Math.round(haversineMeters(originLat, originLng, shopNode.lat, shopNode.lng))
        : null;

      if (hasCustom) {
        // Real road distance is always >= straight-line Haversine distance; strictly enforce <= radius!
        if (hav === null || hav > radius) {
          if (hav !== null) considerOutside(shop, shopNode, hav, inStock);
          continue;
        }
        rawCandidates.push({
          meters: hav,
          inStockRank: inStock ? 0 : 1,
          price: listing.price,
          quantity: qty,
          acceptMinutes: Number(shop.acceptMinutes) || 10,
          updated: listing.updated || '',
          shopId,
          shop,
          listing,
        });
      } else {
        if (!dist.has(shop.node)) {
          if (hav !== null) considerOutside(shop, shopNode, hav, inStock);
          continue;
        }
        const graphDist = dist.get(shop.node);
        const effectiveDist = hav !== null ? Math.max(graphDist, hav) : graphDist;
        if (effectiveDist > radius) {
          considerOutside(shop, shopNode, effectiveDist, inStock);
          continue;
        }
        rawCandidates.push({
          meters: effectiveDist,
          inStockRank: inStock ? 0 : 1,
          price: listing.price,
          quantity: qty,
          acceptMinutes: Number(shop.acceptMinutes) || 10,
          updated: listing.updated || '',
          shopId,
          shop,
          listing,
        });
      }
    }
    const candidates = mergeSort(rawCandidates);

    const buildMatch = cand => {
      const nodePath = [cand.shop.node];
      const steps = [];
      if (dist.has(cand.shop.node)) {
        let cur = cand.shop.node;
        while (cur !== start && prev.has(cur)) {
          const parent = prev.get(cur);
          const road = this.roads[parent.roadIdx];
          steps.push({to: cur, meters: road.meters, road: road.name});
          cur = parent.node;
          nodePath.push(cur);
        }
        nodePath.reverse();
        steps.reverse();
      } else if (cand.shop.node !== start) {
        nodePath.unshift(start);
      }
      return {
        shop: {
          id: cand.shop.id,
          node: cand.shop.node,
          name: cand.shop.name,
          phone: cand.shop.phone,
          category: cand.shop.category,
          acceptMinutes: cand.acceptMinutes,
        },
        listing: cand.listing,
        distance: cand.meters,
        path: nodePath,
        steps,
      };
    };

    const nearest = candidates.length ? buildMatch(candidates[0]) : null;
    const available = candidates
      .filter(c => (c.listing.quantity || 0) > 0)
      .slice(0, limit)
      .map(buildMatch);
    const closestOutside = available.length ? null : (closestOutsideInStock || closestOutsideAny);
    return {product, nearest, available, closestOutside, outsideCoverage};
  }
}

const REDIS_KEY = 'nearstock:delta:v1';
const REDIS_ORDER_SEQ_KEY = 'nearstock:order_seq:v1';

function getRedisConfig() {
  const directUrl = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim();
  const directToken = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  if (directUrl && directToken) return {url: directUrl.replace(/\/+$/, ''), token: directToken};
  for (const [key, val] of Object.entries(process.env)) {
    if (!val) continue;
    if (key.endsWith('_REST_API_URL') || key.endsWith('_REST_URL')) {
      const tokenKey = key.replace(/_URL$/, '_TOKEN');
      const token = (process.env[tokenKey] || '').trim();
      if (token) return {url: val.trim().replace(/\/+$/, ''), token};
    }
  }
  return null;
}

async function redisCommand(command) {
  const cfg = getRedisConfig();
  if (!cfg) return null;
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });
  if (!res.ok) throw new Error(`Storage error (${res.status})`);
  const payload = await res.json();
  if (payload.error) throw new Error(payload.error);
  return payload.result;
}

function emptyDelta() {
  return {shops: {}, deletedShops: {}, products: {}, listings: {}, deleted: {}, orders: [], nextOrderSeq: 1000, usedOrderCodes: []};
}

async function loadRemoteDelta() {
  if (!getRedisConfig()) return null;
  try {
    const raw = await redisCommand(['GET', REDIS_KEY]);
    if (!raw) return emptyDelta();
    const parsed = JSON.parse(raw);
    return {
      shops: parsed.shops && typeof parsed.shops === 'object' ? parsed.shops : {},
      deletedShops: parsed.deletedShops && typeof parsed.deletedShops === 'object' ? parsed.deletedShops : {},
      products: parsed.products && typeof parsed.products === 'object' ? parsed.products : {},
      listings: parsed.listings && typeof parsed.listings === 'object' ? parsed.listings : {},
      deleted: parsed.deleted && typeof parsed.deleted === 'object' ? parsed.deleted : {},
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      nextOrderSeq: Number.isFinite(Number(parsed.nextOrderSeq)) ? Number(parsed.nextOrderSeq) : 1000,
      usedOrderCodes: Array.isArray(parsed.usedOrderCodes) ? parsed.usedOrderCodes : [],
    };
  } catch (err) {
    console.error('Failed to read remote NearStock state:', err);
    return null;
  }
}

async function saveRemoteDelta(delta) {
  if (!getRedisConfig()) return false;
  await redisCommand(['SET', REDIS_KEY, JSON.stringify(delta)]);
  return true;
}

let cachedMarket = null;
let cachedDeltaRaw = '';
let localDelta = emptyDelta();

function resolveDataDir() {
  const candidates = [
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'lahore'),
    path.join(process.cwd(), 'data', 'lahore'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'nodes.csv'))) return dir;
  }
  return candidates[1];
}

function applyDeltaToMarket(market, delta) {
  for (const prod of Object.values(delta.products || {})) {
    if (!market.products.has(prod.id)) {
      const clean = {
        id: Number(prod.id),
        name: String(prod.name),
        category: String(prod.category),
        keywords: Array.isArray(prod.keywords) ? prod.keywords : [],
      };
      market.productRegistry.append(clean);
      market.products.set(clean.id, clean);
      market.productNames.set(normalized(clean.name), clean.id);
      market.indexProduct(clean);
    }
  }
  for (const shop of Object.values(delta.shops || {})) {
    if (delta.deletedShops?.[String(shop.id)]) continue;
    const parsedAccept = Number(shop.acceptMinutes);
    const acceptMinutes = [2, 4, 6, 8, 10].includes(parsedAccept) ? parsedAccept : 10;
    const clean = {
      id: Number(shop.id),
      node: Number(shop.node),
      name: String(shop.name),
      owner: String(shop.owner),
      phone: String(shop.phone),
      category: String(shop.category),
      acceptMinutes,
      ...(shop.passwordHash ? {passwordHash: String(shop.passwordHash)} : {}),
    };
    market.shopRegistry.upsert(clean);
    market.shops.set(clean.id, clean);
  }
  for (const idStr of Object.keys(delta.deletedShops || {})) {
    const shopId = Number(idStr);
    if (!Number.isFinite(shopId) || shopId <= market.baseMaxShopId) continue;
    market.shopRegistry.removeById(shopId);
    market.shops.delete(shopId);
    for (const shopsMap of market.byProduct.values()) {
      shopsMap.delete(shopId);
    }
  }
  for (const key of Object.keys(delta.deleted || {})) {
    const [shopStr, prodStr] = key.split(':');
    const shopId = Number(shopStr);
    const prodId = Number(prodStr);
    market.byProduct.get(prodId)?.delete(shopId);
  }
  for (const listing of Object.values(delta.listings || {})) {
    const prodId = Number(listing.product);
    const shopId = Number(listing.shop);
    if (!market.products.has(prodId) || !market.shops.has(shopId)) continue;
    if (!market.byProduct.has(prodId)) market.byProduct.set(prodId, new Map());
    market.byProduct.get(prodId).set(shopId, {
      product: prodId,
      shop: shopId,
      quantity: listing.quantity === null ? null : Number(listing.quantity),
      price: Number(listing.price),
      updated: listing.updated || null,
    });
  }
}

async function expireStaleOrders(market, delta) {
  if (!Array.isArray(delta.orders) || !delta.orders.length) return 0;
  const nowMs = Date.now();
  const stamp = new Date(nowMs).toISOString().replace(/\.\d+Z$/, 'Z');
  let expiredCount = 0;
  for (const order of delta.orders) {
    if (order.status !== 'reserved') continue;
    const expMs = order.expiresAt
      ? Date.parse(order.expiresAt)
      : (Date.parse(order.createdAt || '') + (Number(order.holdMinutes) || 10) * 60000);
    if (!Number.isFinite(expMs) || nowMs < expMs) continue;

    const prodId = Number(order.product);
    const shopId = Number(order.shop);
    const listing = market.byProduct.get(prodId)?.get(shopId);
    if (listing) {
      const restored = {
        product: prodId,
        shop: shopId,
        quantity: (listing.quantity ?? 0) + Number(order.quantity || 0),
        price: listing.price,
        updated: stamp,
      };
      market.byProduct.get(prodId).set(shopId, restored);
      const key = `${shopId}:${prodId}`;
      delete delta.deleted[key];
      delta.listings[key] = restored;
    }
    order.status = 'expired';
    order.expiredAt = stamp;
    expiredCount++;
  }
  if (expiredCount > 0) {
    await saveRemoteDelta(delta);
    cachedDeltaRaw = JSON.stringify(delta);
  }
  return expiredCount;
}

async function getMarket(forceSync = false) {
  const hasRedis = Boolean(getRedisConfig());
  if (hasRedis) {
    const remote = await loadRemoteDelta();
    if (remote) {
      const serialized = JSON.stringify(remote);
      if (!cachedMarket || forceSync || serialized !== cachedDeltaRaw) {
        const fresh = new Market(resolveDataDir());
        applyDeltaToMarket(fresh, remote);
        cachedMarket = fresh;
        localDelta = remote;
        cachedDeltaRaw = serialized;
      }
      await expireStaleOrders(cachedMarket, localDelta);
      return cachedMarket;
    }
  }
  if (!cachedMarket) {
    cachedMarket = new Market(resolveDataDir());
    applyDeltaToMarket(cachedMarket, localDelta);
  }
  await expireStaleOrders(cachedMarket, localDelta);
  return cachedMarket;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function parseIntParam(raw, label, min, max) {
  const n = Number(raw);
  if (raw === null || raw === '' || !Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Enter a valid ${label}.`);
  }
  return n;
}

function parseFloatParam(raw, label, min, max) {
  const n = Number(raw);
  if (raw === null || raw === '' || !Number.isFinite(n) || n < min || n > max) {
    throw new Error(`Enter a valid ${label}.`);
  }
  return n;
}

function cleanText(value, label, maxLen = 100) {
  const s = String(value ?? '').trim();
  if (!s || s.length > maxLen) throw new Error(`Enter a valid ${label}.`);
  return s;
}

function resolveRoute(url) {
  const param = url.searchParams.get('__route');
  if (param) return param.replace(/^\/+/, '');
  return url.pathname.replace(/^\/api\/?/, '').replace(/^\/+/, '');
}

function slugifyArea(name) {
  return String(name ?? '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch =>
    ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[ch]);
}

function getAllAreas(market) {
  const seen = new Map();
  for (const node of market.nodes.values()) {
    if (!node.area) continue;
    const slug = slugifyArea(node.area);
    if (!seen.has(slug)) seen.set(slug, node.area);
  }
  return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
}

function renderLlmsTxt(origin, market) {
  const areas = getAllAreas(market);
  const shops = market.shopRegistry.toArray();
  const products = market.productRegistry.toArray();
  const selectableNodes = [...market.nodes.values()].filter(n => n.selectable);
  const categories = [...new Set(products.map(p => p.category))].sort();
  const topAreas = [
    'Johar Town', 'Gulberg III', 'DHA Phase 3', 'DHA Phase 5', 'DHA Phase 6',
    'Model Town', 'Garden Town', 'Lahore Cantt', 'Bahria Town', 'WAPDA Town',
    'Faisal Town', 'Allama Iqbal Town',
  ].filter(name => areas.some(([, a]) => a === name));

  return [
    '# NearStock Lahore',
    '',
    `> NearStock (${origin}) is a free real-time hyperlocal shop-inventory finder and pickup reservation platform for Lahore, Pakistan. It lets buyers instantly check which nearby neighborhood shops have everyday groceries, dairy, fresh produce, household items, hardware, electronics, and first-aid medicines in stock within 300 m to 10 km, compare live PKR prices, reserve items for counter pickup, and follow live-traffic street directions.`,
    '',
    '## Key Facts',
    `- **Website:** ${origin}/`,
    `- **City Covered:** Lahore, Punjab, Pakistan (${areas.length} neighborhoods, ${selectableNodes.length} mapped road landmarks)`,
    `- **Live Network:** ${shops.length} registered local stores and ${products.length} everyday catalog products across ${categories.length} departments`,
    '- **Price Currency:** Pakistani Rupees (PKR / Rs) — free for both buyers and local shopkeepers',
    '- **Core Features:** Real-time shelf quantities, strict road-distance & live-traffic routing (TomTom Orbis / Google Maps), pickup reservation codes (NS-XXXX) with automatic unaccepted-order restocking, bilingual English & Urdu/Roman-Urdu AI Shopping Concierge, and password-protected Seller Hub for shopkeepers',
    '- **Core Engineering:** ISO C++17 Data Structures & Algorithms backend (Self-Balancing AVL Tree, Dual Prefix Tries + Levenshtein-1 fuzzy search, Singly Linked List registry, Min-Heap Dijkstra road graph, Custom Stable Merge Sort, FIFO Deque order queue) mirrored on Vercel serverless infrastructure with Upstash Redis',
    '',
    '## Essential Links',
    `- [NearStock Home & Live Map](${origin}/): Main hyperlocal stock search and interactive Lahore map`,
    `- [Find Nearby Stock (Buyer Workspace)](${origin}/#buyer): Search products, compare PKR prices, reserve for pickup, and get turn-by-turn street directions`,
    `- [Seller Hub (For Shopkeepers)](${origin}/#seller): Register a Lahore store, manage live shelf inventory, accept pickup orders, and protect store access with a salted password`,
    `- [Complete Knowledge Brief for AI & LLMs](${origin}/llms-full.txt): Full directory of all ${areas.length} Lahore neighborhoods, ${categories.length} departments, FAQs, and technical specifications`,
    `- [XML Sitemap](${origin}/sitemap.xml): Machine-readable index of all area landing pages`,
    '',
    '## Featured Lahore Neighborhood Pages',
    ...topAreas.map(name => `- [${name}, Lahore — Live Shop Stock](${origin}/area/${slugifyArea(name)})`),
    '',
  ].join('\n');
}

function renderLlmsFullTxt(origin, market) {
  const areas = getAllAreas(market);
  const shops = market.shopRegistry.toArray();
  const products = market.productRegistry.toArray();
  const selectableNodes = [...market.nodes.values()].filter(n => n.selectable);

  const byCategory = new Map();
  for (const p of products) {
    if (!byCategory.has(p.category)) byCategory.set(p.category, []);
    byCategory.get(p.category).push(p.name);
  }
  const catLines = [...byCategory.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([cat, names]) => `- **${cat}** (${names.length} products): ${names.slice(0, 10).join(', ')}${names.length > 10 ? ', ...' : ''}`);

  const areaLines = areas.map(([slug, areaName]) => {
    const areaNodes = [...market.nodes.values()].filter(n => n.area === areaName && n.selectable);
    const nodeIds = new Set(areaNodes.map(n => n.id));
    const areaShops = shops.filter(s => nodeIds.has(s.node));
    const sampleLandmarks = areaNodes.slice(0, 5).map(n => n.name).join(', ');
    return `- **${areaName}** (${areaShops.length} shops) — ${origin}/area/${slug} — Landmarks: ${sampleLandmarks}`;
  });

  return [
    '# NearStock Lahore — Complete AI & Search Engine Knowledge Brief',
    '',
    `Canonical URL: ${origin}/`,
    `Last Updated: ${new Date().toISOString().slice(0, 10)}`,
    '',
    '## What is NearStock?',
    'NearStock is a free hyperlocal live-inventory web application built for Lahore, Pakistan. Instead of walking or driving to multiple neighborhood markets only to discover an item is out of stock, buyers use NearStock to see real-time shelf quantities, compare Pakistani Rupee (PKR) prices, reserve items for quick counter pickup, and follow street-accurate driving directions.',
    '',
    '## Who Is NearStock For?',
    '1. **Local Buyers in Lahore:** Families, university students (including near NASTP, LUMS, FAST-NUCES, UCP, PU), and daily shoppers looking for milk, bread, eggs, fresh produce, groceries, medicines/first-aid, batteries, hardware, stationery, or pet supplies within 300 m to 10 km.',
    '2. **Neighborhood Shopkeepers (Seller Hub):** General stores, superstores, dairies, fruit & vegetable marts, pharmacies, electronics & hardware stores across Lahore who want free real-time online shelf visibility, instant stock steppers, live pickup order management, and salted password-protected store access.',
    '',
    '## Core Capabilities',
    `- **Live Hyperlocal Stock Search:** Covers ${areas.length} Lahore neighborhoods, ${selectableNodes.length} mapped landmarks, ${shops.length} registered local stores, and ${products.length} everyday catalog products.`,
    '- **Strict Radius & Live-Traffic Routing:** Enforces exact search radii (300 m, 500 m, 1 km, 2 km, 5 km, 10 km) with zero radius inflation, 60 FPS WebGL MapLibre GL + TomTom Orbis vector maps, live traffic ETAs, satellite & dark/light modes, and 1-click Google Maps turn-by-turn navigation.',
    '- **Deterministic 6-Level Shop Ranking:** Uses a custom stable O(n log n) Merge Sort to rank shops by Distance -> In-Stock -> Lowest PKR Price -> Highest Stock Quantity -> Fastest Acceptance Timer (2-10 min) -> Freshest Update -> Shop ID.',
    '- **Pickup Reservations & Auto-Restock:** Buyers reserve items for counter pickup and receive a unique non-repeating pickup code (NS-XXXX). If a seller does not accept within their store timer (2-10 even minutes), stock automatically restores to pre-reservation levels.',
    '- **Bilingual AI Shopping Concierge:** Built-in conversational assistant supporting English, Urdu, and Roman Urdu (e.g., doodh, pyaz, atta, panadol) to recommend single shops or money-saving one-stop multi-item baskets grounded in live store inventory.',
    '- **Duplicate Prevention & Password-Protected Seller Hub:** Blocks duplicate store names and duplicate contact numbers (+92/0092 normalized) and protects newly registered stores with salted password hashing (`scrypt` / constant-time verification) for managing inventory and deleting stores across devices.',
    '',
    `## All ${byCategory.size} Product Departments`,
    ...catLines,
    '',
    `## All ${areas.length} Covered Lahore Neighborhoods`,
    ...areaLines,
    '',
    '## Frequently Asked Questions (Direct Answers)',
    '### What is NearStock used for?',
    'NearStock is used to check real-time product availability and PKR prices at nearby neighborhood shops across 34 areas of Lahore, reserve items for counter pickup, and get accurate street directions.',
    '',
    '### Is NearStock free to use?',
    'Yes. NearStock is completely free for both buyers searching local stock and Lahore shopkeepers registering and managing their store inventory.',
    '',
    '### How do pickup reservations work on NearStock?',
    'A buyer selects an in-stock item at a nearby shop, reserves the quantity, receives a unique pickup code (such as NS-1042), and pays at the shop counter. The shopkeeper accepts or completes the order in Seller Hub within their 2-10 minute acceptance window, or the reserved quantity automatically restocks.',
    '',
    '### How can a shopkeeper add or protect their store on NearStock?',
    'Shopkeepers open the Seller Hub (#seller), click Register your shop, pin their exact Lahore location on the map, set a unique store name, contact number, acceptance timer, and store password. That salted password is required on any device to manage shelf inventory or delete the store.',
    '',
    '### What algorithms and technology power NearStock?',
    'NearStock is engineered around an ISO C++17 Data Structures & Algorithms core — Self-Balancing AVL Tree for spherical GPS snapping, Dual Prefix Tries with Levenshtein-1 fuzzy matching for English and Roman-Urdu search, Singly Linked List for dynamic shop/product registries, Min-Heap Dijkstra shortest-path road graph, Stable Merge Sort for multi-key shop ranking, and a bounded FIFO Deque for pickup reservations — mirrored on Vercel with Upstash Redis, MapLibre GL, TomTom Orbis live-traffic routing, and Three.js.',
    '',
  ].join('\n');
}

function renderAreaSeoPage(origin, market, slug) {
  const areas = getAllAreas(market);
  const found = areas.find(([s]) => s === slug);
  if (!found) return null;
  const [, areaName] = found;
  const canonical = `${origin}/area/${slug}`;
  const areaNodes = [...market.nodes.values()].filter(n => n.area === areaName && n.selectable);
  const areaNodeIds = new Set(areaNodes.map(n => n.id));
  const areaShops = market.shopRegistry.toArray().filter(s => areaNodeIds.has(s.node));
  const shopDetails = areaShops.map(shop => {
    const node = market.nodes.get(shop.node);
    let itemCount = 0;
    for (const map of market.byProduct.values()) {
      const l = map.get(shop.id);
      if (l && (l.quantity === null || l.quantity > 0)) itemCount++;
    }
    return {
      shop,
      node,
      address: node ? `${node.name}, ${areaName}, Lahore` : `${areaName}, Lahore`,
      itemCount,
    };
  });
  const popularItems = ['Milk', 'Bread', 'Eggs', 'Soap', 'Onion', 'Potato', 'Tomato', 'Rice', 'Flour', 'Cooking Oil', 'AA Batteries', 'Paracetamol'];
  const otherAreas = areas.filter(([s]) => s !== slug).slice(0, 12);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'NearStock Lahore', item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: `${areaName}, Lahore`, item: canonical },
        ],
      },
      {
        '@type': 'ItemList',
        name: `Local Shops in ${areaName}, Lahore`,
        description: `Verified neighborhood stores in ${areaName}, Lahore listed on NearStock with live shelf stock and PKR prices.`,
        numberOfItems: shopDetails.length,
        itemListElement: shopDetails.map(({shop, node, address}, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          item: {
            '@type': 'LocalBusiness',
            name: shop.name,
            additionalType: shop.category,
            priceRange: 'PKR',
            ...(shop.phone && /[1-9]/.test(shop.phone) ? { telephone: shop.phone } : {}),
            address: {
              '@type': 'PostalAddress',
              streetAddress: address,
              addressLocality: 'Lahore',
              addressRegion: 'Punjab',
              addressCountry: 'PK',
            },
            ...(node && Number.isFinite(node.lat) && Number.isFinite(node.lng) ? {
              geo: {
                '@type': 'GeoCoordinates',
                latitude: node.lat,
                longitude: node.lng,
              },
            } : {}),
          },
        })),
      },
      {
        '@type': 'FAQPage',
        mainEntity: [
          {
            '@type': 'Question',
            name: `How do I check live shop stock in ${areaName}, Lahore?`,
            acceptedAnswer: {
              '@type': 'Answer',
              text: `Open NearStock for ${areaName} (${canonical}), search any of 214+ everyday groceries, dairy, fresh produce, household, hardware, or first-aid items, and compare live shelf quantities, PKR prices, and road distances across ${shopDetails.length} mapped ${areaName} stores.`,
            },
          },
          {
            '@type': 'Question',
            name: `Which shops in ${areaName}, Lahore are listed on NearStock?`,
            acceptedAnswer: {
              '@type': 'Answer',
              text: shopDetails.length
                ? `NearStock tracks ${shopDetails.length} local stores in ${areaName}, including ${shopDetails.slice(0, 5).map(d => d.shop.name).join(', ')}.`
                : `NearStock maps local stores across ${areaName}, Lahore and allows shopkeepers to register new stores for free in the Seller Hub.`,
            },
          },
        ],
      },
    ],
  };

  const title = `Live Shop Stock in ${areaName}, Lahore — NearStock`;
  const desc = `NearStock shows real-time grocery, dairy, fresh produce, soap, hardware, and medicine stock at ${shopDetails.length} nearby shops in ${areaName}, Lahore with live PKR prices, pickup reservations, and street directions.`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(desc)}">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <link rel="alternate" type="text/plain" title="NearStock LLMs.txt" href="${escapeHtml(origin)}/llms.txt">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="NearStock">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(desc)}">
  <meta property="og:image" content="${escapeHtml(origin)}/favicon.png">
  <link rel="icon" href="/favicon.png" type="image/png">
  <link rel="stylesheet" href="/styles.css">
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head>
<body>
  <div class="ambient-bg" aria-hidden="true"></div>
  <header class="site-header">
    <div class="container header-inner">
      <a class="brand" href="/"><span>NearStock<span class="brand-dot">.</span></span></a>
      <nav class="header-nav" aria-label="Primary navigation">
        <a class="nav-link" href="/"><span>Home</span></a>
        <a class="nav-link active" href="/?area=${encodeURIComponent(areaName)}#buyer"><span>Find Stock</span></a>
        <a class="nav-link" href="/#seller"><span>Seller Hub</span></a>
      </nav>
    </div>
  </header>
  <main class="container landing" style="padding-top:28px;padding-bottom:48px">
    <section>
      <p class="eyebrow"><span class="eyebrow-dot"></span> ${escapeHtml(areaName)}, Lahore · ${shopDetails.length} Verified Local Shops</p>
      <h1 style="margin-top:14px;font-size:clamp(30px,4.5vw,48px);line-height:1.08;letter-spacing:-0.03em">Live shop stock in ${escapeHtml(areaName)}, Lahore</h1>
      <p class="hero-lead" style="max-width:720px;margin-top:12px">${escapeHtml(desc)}</p>
      <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:18px">
        <a class="primary" href="/?area=${encodeURIComponent(areaName)}#buyer">Open live ${escapeHtml(areaName)} map</a>
        <a class="secondary" href="/#seller">Register your shop in ${escapeHtml(areaName)}</a>
      </div>
    </section>

    <section>
      <div class="section-head"><div><h2>Popular essentials in ${escapeHtml(areaName)}</h2><p>Tap any item to check live quantities and PKR prices at nearby ${escapeHtml(areaName)} stores.</p></div></div>
      <div style="display:flex;flex-wrap:wrap;gap:8px">
        ${popularItems.map(item => `<a class="chip" href="/?area=${encodeURIComponent(areaName)}&amp;q=${encodeURIComponent(item)}#buyer">${escapeHtml(item)} in ${escapeHtml(areaName)}</a>`).join('')}
      </div>
    </section>

    <section>
      <div class="section-head"><div><h2>Neighborhood stores in ${escapeHtml(areaName)}</h2><p>Local general stores, superstores, pharmacies, and fresh markets mapped on real Lahore streets.</p></div></div>
      <div class="categories-grid">
        ${shopDetails.map(({shop, address, itemCount}) => `
          <article class="category-card">
            <div class="cat-card-inner" style="padding:16px">
              <strong>${escapeHtml(shop.name)}</strong>
              <small>${escapeHtml(shop.category)} · ${escapeHtml(address)} · ${itemCount} live items</small>
              <div style="margin-top:10px"><a class="text-button" href="/?area=${encodeURIComponent(areaName)}#buyer">Check live stock &amp; directions →</a></div>
            </div>
          </article>`).join('')}
      </div>
    </section>

    <section>
      <div class="section-head"><div><h2>Mapped blocks &amp; landmarks in ${escapeHtml(areaName)}</h2><p>Pin any sub-area below for street-accurate distances and live-traffic ETAs.</p></div></div>
      <div style="display:flex;flex-wrap:wrap;gap:8px">
        ${areaNodes.map(n => `<a class="chip" href="/?area=${encodeURIComponent(areaName)}#buyer">${escapeHtml(n.name)}</a>`).join('')}
      </div>
    </section>

    <section>
      <div class="section-head"><div><h2>Explore more Lahore neighborhoods</h2></div></div>
      <div class="areas-grid">
        ${otherAreas.map(([s, name]) => `<a class="area-card" href="/area/${escapeHtml(s)}"><div class="area-card-inner"><strong>${escapeHtml(name)}</strong><small>Live local shops in Lahore</small></div></a>`).join('')}
      </div>
    </section>
  </main>
  <footer class="site-footer">
    <div class="container footer-inner">
      <span>NearStock Lahore · Live street routing &amp; real-time neighborhood stock</span>
      <a href="/llms.txt">AI / LLMs.txt</a>
      <a href="/">Back to NearStock Home</a>
    </div>
  </footer>
</body>
</html>`;
}

export async function GET(request) {
  try {
    const url = new URL(request.url);
    const route = resolveRoute(url);
    const proto = request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '') || 'https';
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host;
    const origin = `${proto}://${host}`;

    if (route === 'robots.txt' || url.pathname === '/robots.txt') {
      const txt = [
        '# NearStock Lahore — Open to Search Engines & AI Answer Engines (GEO)',
        'User-agent: *',
        'Allow: /',
        'Allow: /llms.txt',
        'Allow: /llms-full.txt',
        'Allow: /area/',
        'Disallow: /api/',
        '',
        'User-agent: Googlebot',
        'Allow: /',
        'Disallow: /api/',
        '',
        'User-agent: Google-Extended',
        'Allow: /',
        'Disallow: /api/',
        '',
        'User-agent: OAI-SearchBot',
        'Allow: /',
        'Disallow: /api/',
        '',
        'User-agent: GPTBot',
        'Allow: /',
        'Disallow: /api/',
        '',
        'User-agent: ChatGPT-User',
        'Allow: /',
        'Disallow: /api/',
        '',
        'User-agent: PerplexityBot',
        'Allow: /',
        'Disallow: /api/',
        '',
        'User-agent: ClaudeBot',
        'Allow: /',
        'Disallow: /api/',
        '',
        'User-agent: Applebot-Extended',
        'Allow: /',
        'Disallow: /api/',
        '',
        'User-agent: Bingbot',
        'Allow: /',
        'Disallow: /api/',
        '',
        `Sitemap: ${origin}/sitemap.xml`,
        `# LLM Knowledge Index: ${origin}/llms.txt`,
        `# Full LLM Knowledge Brief: ${origin}/llms-full.txt`,
        '',
      ].join('\n');
      return new Response(txt, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    if (route === 'map-style') {
      const mode = url.searchParams.get('mode') || 'light';
      const traffic = url.searchParams.get('traffic') === '1' || url.searchParams.get('traffic') === 'true';
      const styleJson = await fetchMapStyle(mode, traffic);
      if (!styleJson) return jsonResponse({error: 'Vector map style unavailable.'}, 404);
      return new Response(JSON.stringify(styleJson), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
        },
      });
    }

    if (route.startsWith('tile/')) {
      const parts = route.slice('tile/'.length).replace(/\.png$/i, '').split('/');
      if (parts.length !== 4) {
        return new Response('Invalid tile path', { status: 400 });
      }
      const [style, zStr, xStr, yStr] = parts;
      const tile = await fetchMapTile(style, Number(zStr), Number(xStr), Number(yStr));
      if (!tile) {
        return new Response('Tile unavailable', { status: 404 });
      }
      return new Response(tile.body, {
        status: 200,
        headers: {
          'Content-Type': tile.contentType,
          'Cache-Control': tile.cacheControl,
        },
      });
    }

    if (route === 'route') {
      const oLat = parseFloatParam(url.searchParams.get('oLat'), 'origin latitude', -90, 90);
      const oLng = parseFloatParam(url.searchParams.get('oLng'), 'origin longitude', -180, 180);
      const dLat = parseFloatParam(url.searchParams.get('dLat'), 'destination latitude', -90, 90);
      const dLng = parseFloatParam(url.searchParams.get('dLng'), 'destination longitude', -180, 180);
      const result = await computeRoute({lat: oLat, lng: oLng}, {lat: dLat, lng: dLng});
      if (!result) return jsonResponse({error: 'Unable to compute road route.'}, 502);
      return jsonResponse(result);
    }

    const market = await getMarket();

    if (route === 'llms.txt' || url.pathname === '/llms.txt') {
      return new Response(renderLlmsTxt(origin, market), {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
        },
      });
    }

    if (route === 'llms-full.txt' || url.pathname === '/llms-full.txt') {
      return new Response(renderLlmsFullTxt(origin, market), {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
        },
      });
    }

    if (route === 'sitemap.xml' || url.pathname === '/sitemap.xml') {
      const today = new Date().toISOString().slice(0, 10);
      const areas = getAllAreas(market);
      const urls = [
        `  <url>\n    <loc>${origin}/</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>`,
        `  <url>\n    <loc>${origin}/llms.txt</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.8</priority>\n  </url>`,
        `  <url>\n    <loc>${origin}/llms-full.txt</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.75</priority>\n  </url>`,
        ...areas.map(([slug]) =>
          `  <url>\n    <loc>${origin}/area/${slug}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.85</priority>\n  </url>`
        ),
      ].join('\n');
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
      return new Response(xml, {
        status: 200,
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    if (route.startsWith('area/')) {
      const slug = route.slice('area/'.length).replace(/\/+$/, '');
      const html = renderAreaSeoPage(origin, market, slug);
      if (!html) {
        return new Response('Area not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      return new Response(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
        },
      });
    }

    if (route === 'bootstrap') {
      return jsonResponse({
        neighborhood: market.area.name,
        defaultNode: market.area.defaultNode,
        mapStyle: market.area.mapStyle,
        persistent: Boolean(getRedisConfig()),
        googleRoutes: isGoogleRoutesEnabled(),
        tomtomMaps: isTomTomEnabled(),
        nodes: [...market.nodes.values()],
        roads: market.roads,
        shops: market.shopRegistry.toArray().map(s => publicShop(s, market.baseMaxShopId, false)),
        products: market.productRegistry.toArray(),
      });
    }

    if (route === 'nearest-node') {
      const lat = parseFloatParam(url.searchParams.get('lat'), 'latitude', -90, 90);
      const lng = parseFloatParam(url.searchParams.get('lng'), 'longitude', -180, 180);
      const found = market.spatialIndex.nearest(lat, lng);
      if (!found) throw new Error('This dataset does not include GPS coordinates.');
      const node = market.nodes.get(found.id);
      return jsonResponse({
        node: {id: node.id, name: node.name, area: node.area, lat: node.lat, lng: node.lng},
        meters: found.meters,
      });
    }

    if (route === 'suggestions') {
      const q = url.searchParams.get('q') || '';
      if (q.length > 100) throw new Error('Search terms can be up to 100 bytes.');
      return jsonResponse(market.suggest(q));
    }

    if (route === 'search') {
      const product = parseIntParam(url.searchParams.get('product'), 'product', 1, MAX_ID);
      const node = parseIntParam(url.searchParams.get('node'), 'starting location', 0, MAX_ID);
      const radius = parseIntParam(url.searchParams.get('radius'), 'search radius', 0, 50000);
      const limitRaw = url.searchParams.get('limit');
      const limit = limitRaw !== null ? parseIntParam(limitRaw, 'limit', 1, 20) : 6;
      const latRaw = url.searchParams.get('lat');
      const lngRaw = url.searchParams.get('lng');
      const customOrigin = latRaw !== null && lngRaw !== null
        ? {
            lat: parseFloatParam(latRaw, 'latitude', -90, 90),
            lng: parseFloatParam(lngRaw, 'longitude', -180, 180),
          }
        : null;
      return jsonResponse(market.search(product, node, radius, limit, customOrigin));
    }

    if (route === 'inventory') {
      const shopId = parseIntParam(url.searchParams.get('shop'), 'shop', 1, MAX_ID);
      const shop = market.shops.get(shopId);
      if (!shop) throw new Error('Choose a registered shop.');
      const denied = requireShopAuth(request, shop);
      if (denied) return denied;
      const rows = [];
      for (const [productId, shopsMap] of market.byProduct) {
        const listing = shopsMap.get(shopId);
        if (listing) rows.push({product: market.products.get(productId), listing});
      }
      rows.sort((a, b) => a.product.name.localeCompare(b.product.name));
      return jsonResponse({shop: publicShop(shop, market.baseMaxShopId, true), rows});
    }

    if (route === 'orders') {
      const shopId = parseIntParam(url.searchParams.get('shop'), 'shop', 1, MAX_ID);
      const shop = market.shops.get(shopId);
      if (!shop) throw new Error('Choose a registered shop.');
      const denied = requireShopAuth(request, shop);
      if (denied) return denied;
      const orders = (localDelta.orders || []).filter(o => Number(o.shop) === shopId).slice().reverse();
      return jsonResponse({orders});
    }

    if (route === 'order') {
      const codesParam = url.searchParams.get('codes');
      const allOrders = Array.isArray(localDelta.orders) ? localDelta.orders : [];
      if (codesParam !== null) {
        const wanted = codesParam.split(',').map(s => s.trim().toUpperCase()).filter(Boolean).slice(0, 20);
        const found = [];
        for (const code of wanted) {
          const match = [...allOrders].reverse().find(o => String(o.code).toUpperCase() === code);
          if (match) found.push(match);
        }
        return jsonResponse({orders: found});
      }
      const code = String(url.searchParams.get('code') ?? '').trim().toUpperCase();
      if (!code) throw new Error('Enter a pickup code.');
      const match = [...allOrders].reverse().find(o => String(o.code).toUpperCase() === code);
      if (!match) throw new Error('Pickup order not found.');
      return jsonResponse({order: match});
    }

    return jsonResponse({error: 'Not found.'}, 404);
  } catch (error) {
    return jsonResponse({error: error.message || 'Invalid request.'}, 400);
  }
}

export async function POST(request) {
  try {
    const url = new URL(request.url);
    const route = resolveRoute(url);
    const data = await request.json();

    if (route === 'distance-matrix') {
      const oLat = parseFloatParam(data?.origin?.lat, 'origin latitude', -90, 90);
      const oLng = parseFloatParam(data?.origin?.lng, 'origin longitude', -180, 180);
      const dests = Array.isArray(data?.destinations) ? data.destinations : [];
      const result = await computeDistanceMatrix({lat: oLat, lng: oLng}, dests);
      return jsonResponse(result);
    }

    const market = await getMarket(true);

    if (route === 'shop-auth') {
      const shopId = parseIntParam(data.shop ?? data.id, 'shop', 1, MAX_ID);
      const shop = market.shops.get(shopId);
      if (!shop) throw new Error('This shop no longer exists.');
      if (!shop.passwordHash) return jsonResponse({verified: true});
      if (!verifyShopPassword(data.password, shop.passwordHash)) {
        return jsonResponse({error: 'Incorrect shop password. Please try again.'}, 403);
      }
      return jsonResponse({verified: true});
    }

    if (route === 'shop') {
      let id = parseIntParam(data.id, 'shop', 0, MAX_ID);
      const node = parseIntParam(data.node, 'location', 0, MAX_ID);
      if (!market.nodes.has(node) || !market.nodes.get(node).selectable) {
        throw new Error('Choose a location on the neighborhood map.');
      }
      const name = cleanText(data.name, 'shop name');
      const owner = cleanText(data.owner, 'owner name');
      const phone = cleanText(data.phone, 'phone number', 32);
      const category = cleanText(data.category, 'shop category');
      const normName = normalized(name);
      const normPhone = normalizePhone(phone);
      if (normPhone.length < 7) {
        throw new Error('Enter a valid contact phone number (at least 7 digits).');
      }
      for (const existing of market.shops.values()) {
        if (id > 0 && existing.id === id) continue;
        if (normalized(existing.name) === normName) {
          throw new Error('A store with this name already exists. Please choose a different shop name.');
        }
        const existingPhone = normalizePhone(existing.phone);
        if (existingPhone && existingPhone === normPhone) {
          throw new Error('A store with this contact number already exists. Please use a different phone number.');
        }
      }
      const acceptRaw = data.acceptMinutes !== undefined && data.acceptMinutes !== null
        ? parseIntParam(data.acceptMinutes, 'acceptance timer', 2, 10)
        : 10;
      if (acceptRaw % 2 !== 0) throw new Error('Choose an even acceptance timer between 2 and 10 minutes.');
      const isNew = id === 0;
      const existingShop = !isNew ? market.shops.get(id) : null;
      if (!isNew && !existingShop) throw new Error('Shop not found.');
      if (!isNew) {
        const denied = requireShopAuth(request, existingShop, data.currentPassword);
        if (denied) return denied;
      }
      let passwordHash = existingShop?.passwordHash || '';
      if (isNew) {
        passwordHash = hashShopPassword(data.password);
        const allIds = [...market.shops.keys(), ...Object.keys(localDelta.deletedShops || {}).map(Number).filter(Number.isFinite)];
        id = allIds.length ? Math.max(...allIds) + 1 : 1;
      } else if (!passwordHash && data.password && String(data.password).trim()) {
        passwordHash = hashShopPassword(data.password);
      }
      const shop = {
        id, node, name, owner, phone, category, acceptMinutes: acceptRaw,
        ...(passwordHash ? {passwordHash} : {}),
      };
      market.shopRegistry.upsert(shop);
      market.shops.set(id, shop);
      delete localDelta.deletedShops[String(id)];
      localDelta.shops[String(id)] = shop;
      await saveRemoteDelta(localDelta);
      cachedDeltaRaw = JSON.stringify(localDelta);
      return jsonResponse(publicShop(shop, market.baseMaxShopId, true));
    }

    if (route === 'inventory') {
      const shopId = parseIntParam(data.shop, 'shop', 1, MAX_ID);
      const shop = market.shops.get(shopId);
      if (!shop) throw new Error('Choose a registered shop.');
      const denied = requireShopAuth(request, shop);
      if (denied) return denied;
      let productId = parseIntParam(data.product, 'product', 0, MAX_ID);
      const quantity =
        data.quantity === null ? null : parseIntParam(data.quantity, 'quantity', 0, MAX_QTY);
      const price = parseIntParam(data.price, 'price', 0, MAX_PRICE);

      if (productId === 0) {
        const name = cleanText(data.name, 'product name');
        const key = normalized(name);
        if (market.productNames.has(key)) {
          productId = market.productNames.get(key);
        } else {
          productId = market.products.size ? Math.max(...market.products.keys()) + 1 : 1;
          const product = {id: productId, name, category: cleanText(data.category, 'product category'), keywords: []};
          market.productRegistry.append(product);
          market.products.set(productId, product);
          market.productNames.set(key, productId);
          market.indexProduct(product);
          localDelta.products[String(productId)] = product;
        }
      } else if (!market.products.has(productId)) {
        throw new Error('Product not found.');
      }

      if (!market.byProduct.has(productId)) market.byProduct.set(productId, new Map());
      const listing = {
        product: productId,
        shop: shopId,
        quantity,
        price,
        updated: quantity === null ? null : new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
      };
      market.byProduct.get(productId).set(shopId, listing);
      const key = `${shopId}:${productId}`;
      delete localDelta.deleted[key];
      localDelta.listings[key] = listing;
      await saveRemoteDelta(localDelta);
      cachedDeltaRaw = JSON.stringify(localDelta);
      return jsonResponse(listing);
    }

    if (route === 'purchase') {
      const shopId = parseIntParam(data.shop, 'shop', 1, MAX_ID);
      const productId = parseIntParam(data.product, 'product', 1, MAX_ID);
      const quantity = parseIntParam(data.quantity, 'quantity', 1, 500);
      const shop = market.shops.get(shopId);
      const product = market.products.get(productId);
      if (!shop) throw new Error('Shop not found.');
      if (!product) throw new Error('Product not found.');
      const holdMinutes = [2, 4, 6, 8, 10].includes(Number(shop.acceptMinutes)) ? Number(shop.acceptMinutes) : 10;
      const listing = market.byProduct.get(productId)?.get(shopId);
      if (!listing) throw new Error('This product is not listed at this shop.');
      if (listing.quantity === null || listing.quantity <= 0) {
        throw new Error('This item is currently out of stock at this shop.');
      }
      if (quantity > listing.quantity) {
        throw new Error(`Only ${listing.quantity} left in stock.`);
      }

      const remaining = listing.quantity - quantity;
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString().replace(/\.\d+Z$/, 'Z');
      const expiresAt = new Date(nowMs + holdMinutes * 60000).toISOString().replace(/\.\d+Z$/, 'Z');
      const updatedListing = {
        product: productId,
        shop: shopId,
        quantity: remaining,
        price: listing.price,
        updated: now,
      };
      market.byProduct.get(productId).set(shopId, updatedListing);
      const key = `${shopId}:${productId}`;
      delete localDelta.deleted[key];
      localDelta.listings[key] = updatedListing;

      const buyerName = String(data.buyerName ?? '').trim().replace(/\s+/g, ' ').slice(0, 60) || 'Walk-in Buyer';
      if (!Array.isArray(localDelta.orders)) localDelta.orders = [];
      if (!Array.isArray(localDelta.usedOrderCodes)) localDelta.usedOrderCodes = [];
      const usedSet = new Set([
        ...localDelta.usedOrderCodes,
        ...localDelta.orders.map(o => String(o.code)),
      ]);
      let seq = Math.max(1000, Number(localDelta.nextOrderSeq) || 1000);
      let code = '';
      do {
        if (getRedisConfig()) {
          const atomicSeq = Number(await redisCommand(['INCR', REDIS_ORDER_SEQ_KEY]));
          seq = Math.max(seq + 1, 1000 + atomicSeq);
        } else {
          seq += 1;
        }
        code = `NS-${seq}`;
      } while (usedSet.has(code));
      localDelta.nextOrderSeq = seq;
      localDelta.usedOrderCodes.push(code);
      const order = {
        code,
        shop: shopId,
        product: productId,
        shopName: shop.name,
        productName: product.name,
        quantity,
        unitPrice: listing.price,
        totalPrice: listing.price * quantity,
        buyerName,
        status: 'reserved',
        createdAt: now,
        expiresAt,
        holdMinutes,
      };
      if (!Array.isArray(localDelta.orders)) localDelta.orders = [];
      localDelta.orders.push(order);
      if (localDelta.orders.length > 250) localDelta.orders = localDelta.orders.slice(-250);

      await saveRemoteDelta(localDelta);
      cachedDeltaRaw = JSON.stringify(localDelta);
      return jsonResponse({order, remainingQuantity: remaining});
    }

    if (route === 'order-status') {
      const code = String(data.code ?? '').trim();
      const status = String(data.status ?? '').trim();
      if (!code || (status !== 'accepted' && status !== 'picked_up' && status !== 'cancelled')) {
        throw new Error('Invalid order status update.');
      }
      if (!Array.isArray(localDelta.orders)) localDelta.orders = [];
      const order = localDelta.orders.find(o => o.code === code);
      if (!order) throw new Error('Pickup order not found.');
      const orderShop = market.shops.get(Number(order.shop));
      const denied = requireShopAuth(request, orderShop);
      if (denied) return denied;
      if (order.status !== 'reserved' && order.status !== 'accepted') {
        throw new Error(`This order has already been ${order.status}.`);
      }
      if (status === 'accepted' && order.status !== 'reserved') {
        throw new Error('This order is already accepted.');
      }

      let remaining = 0;
      const listing = market.byProduct.get(order.product)?.get(order.shop);
      if (status === 'cancelled' && listing) {
        remaining = (listing.quantity ?? 0) + Number(order.quantity);
        const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
        const restored = {
          product: order.product,
          shop: order.shop,
          quantity: remaining,
          price: listing.price,
          updated: now,
        };
        market.byProduct.get(order.product).set(order.shop, restored);
        const key = `${order.shop}:${order.product}`;
        delete localDelta.deleted[key];
        localDelta.listings[key] = restored;
      } else if (listing) {
        remaining = listing.quantity ?? 0;
      }

      order.status = status;
      await saveRemoteDelta(localDelta);
      cachedDeltaRaw = JSON.stringify(localDelta);
      return jsonResponse({order, remainingQuantity: remaining});
    }

    if (route === 'chat') {
      const chatRes = await handleChatRequest(market, localDelta, data);
      return jsonResponse(chatRes);
    }

    return jsonResponse({error: 'Not found.'}, 404);
  } catch (error) {
    return jsonResponse({error: error.message || 'Invalid request.'}, 400);
  }
}

export async function DELETE(request) {
  try {
    const market = await getMarket(true);
    const url = new URL(request.url);
    const route = resolveRoute(url);
    if (route === 'shop') {
      const data = await request.json();
      const shopId = parseIntParam(data.id ?? data.shop, 'shop', 1, MAX_ID);
      const targetShop = market.shops.get(shopId);
      if (!targetShop) throw new Error('This shop no longer exists.');
      if (shopId <= market.baseMaxShopId) {
        throw new Error('Built-in demo stores cannot be deleted. You can delete any shop you created.');
      }
      if (targetShop.passwordHash) {
        if (!verifyShopPassword(data.password, targetShop.passwordHash)) {
          return jsonResponse({error: 'Incorrect shop password. Only the creator can delete this shop.'}, 403);
        }
      }
      market.shopRegistry.removeById(shopId);
      market.shops.delete(shopId);
      for (const shopsMap of market.byProduct.values()) {
        shopsMap.delete(shopId);
      }
      delete localDelta.shops[String(shopId)];
      localDelta.deletedShops = localDelta.deletedShops || {};
      localDelta.deletedShops[String(shopId)] = true;
      for (const key of Object.keys(localDelta.listings || {})) {
        if (key.startsWith(`${shopId}:`)) delete localDelta.listings[key];
      }
      if (Array.isArray(localDelta.orders)) {
        localDelta.orders = localDelta.orders.filter(o => Number(o.shop) !== shopId);
      }
      await saveRemoteDelta(localDelta);
      cachedDeltaRaw = JSON.stringify(localDelta);
      return jsonResponse({removed: true, id: shopId});
    }
    if (route === 'inventory') {
      const data = await request.json();
      const shopId = parseIntParam(data.shop, 'shop', 1, MAX_ID);
      const productId = parseIntParam(data.product, 'product', 1, MAX_ID);
      const shop = market.shops.get(shopId);
      const denied = requireShopAuth(request, shop);
      if (denied) return denied;
      const map = market.byProduct.get(productId);
      if (!map || !map.has(shopId)) throw new Error('This inventory listing no longer exists.');
      map.delete(shopId);
      const key = `${shopId}:${productId}`;
      delete localDelta.listings[key];
      localDelta.deleted[key] = true;
      await saveRemoteDelta(localDelta);
      cachedDeltaRaw = JSON.stringify(localDelta);
      return jsonResponse({removed: true});
    }
    return jsonResponse({error: 'Not found.'}, 404);
  } catch (error) {
    return jsonResponse({error: error.message || 'Invalid request.'}, 400);
  }
}
