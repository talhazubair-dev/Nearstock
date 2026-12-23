# NearStock Lahore — Live Hyperlocal Shop Stock Finder

**Live Production App:** [https://nearstock-sigma.vercel.app](https://nearstock-sigma.vercel.app/)  
**AI / GEO Index:** [`/llms.txt`](https://nearstock-sigma.vercel.app/llms.txt) · [`/llms-full.txt`](https://nearstock-sigma.vercel.app/llms-full.txt) · [`/sitemap.xml`](https://nearstock-sigma.vercel.app/sitemap.xml)

**NearStock** is a real-time hyperlocal inventory finder and pickup reservation platform built for **Lahore, Pakistan**. Buyers instantly see which nearby neighborhood shops have everyday groceries, dairy, fresh produce, household items, hardware, electronics, and first-aid medicines in stock within **300 m to 10 km**, compare live **PKR** prices, reserve items for counter pickup, and follow live-traffic street directions — while shopkeepers manage stock and orders inside a password-protected **Seller Hub**.

Engineered around an **ISO C++17 Data Structures & Algorithms core** (`src/`) and mirrored on **Vercel Serverless + Upstash Redis** (`api/`) for 24/7 multi-device access.

---

## Key Features

- **34 Lahore Neighborhoods & 238 Mapped Landmarks:** Covers **102+ neighborhood stores** and **214+ everyday products** across 14 departments (groceries, fresh produce, dairy & eggs, meat & poultry, personal care, home cleaning, household, kitchen, first aid, baby care, electronics, hardware, stationery, and pet supplies).
- **60 FPS WebGL Vector Maps & Live-Traffic Routing:** Powered by **MapLibre GL + TomTom Orbis Vector Maps** (Light, Obsidian Dark, Satellite, and Live Traffic modes) with English-first road labels, RTL Urdu shaping, exact Google Maps coordinates for 21 major Lahore landmarks (including **NASTP**, LUMS, FAST-NUCES, CMH, Emporium Mall), and strict radius filtering (`300 m`–`10 km`) with zero radius inflation.
- **Deterministic 6-Level Shop Ranking:** Custom **Stable Merge Sort** ranks shops by exact road distance → in-stock status → lowest PKR price → highest stock quantity → fastest acceptance timer (`2–10` min) → freshest update → shop ID.
- **Counter Pickup Reservations & Auto-Restock:** Buyers reserve quantities and receive a unique non-repeating pickup code (`NS-XXXX`) with a live 3-step order tracker. Unaccepted reservations automatically restore shelf stock once the store's timer expires.
- **Duplicate-Checked & Password-Protected Seller Hub:** Shopkeepers pin their exact street location, register unique store names and normalized phone numbers (`+92` / `0092` → `0`), and protect store management and deletion with salted password hashing (`scrypt` / constant-time comparison).
- **Bilingual AI Shopping Concierge:** Floating 3D-orb assistant supporting English, Urdu, and Roman Urdu (e.g., *doodh*, *pyaz*, *atta*, *panadol*) for single-shop recommendations and money-saving one-stop baskets.
- **Obsidian Botanical Glass UI & Adaptive 3D Scenes:** Built with **Poppins** & **JetBrains Mono**, GSAP choreography, and Light/Dark theme-adaptive **Three.js** scenes (3D Welcome Lahore City, 3D Network Radar, Live 3D Store Network).

---

## C++17 Data Structures & Algorithms Core

Every user interaction maps directly to a custom C++17 data structure in [`src/nearstock.hpp`](src/nearstock.hpp) and [`src/nearstock.cpp`](src/nearstock.cpp) (mirrored in [`api/index.js`](api/index.js)):

| Data Structure / Algorithm | Location | Complexity | Role in NearStock |
| --- | --- | --- | --- |
| **Generic Singly Linked List (`LinkedList<T>`)** | `src/nearstock.hpp` | Append `O(1)`, Find/Delete `O(n)` | Dynamic `shopRegistry` & `productRegistry` with `tail_` pointer, `removeById()` unlinking, and `std::unique_ptr` RAII. |
| **Self-Balancing AVL Tree (`AVLTree`)** | `src/nearstock.cpp` | Insert/Search `O(log V)` | Spatial GPS index with LL/RR/LR/RL rotations and exact spherical Haversine lower-bound subtree pruning. |
| **Dual Prefix Tries (`Trie`) + Edit-Distance-1** | `src/nearstock.cpp` | Prefix `O(L + k)` | Instant autocomplete across canonical English names (`trie_`), Roman-Urdu aliases (`keywordTrie_`), and 1-typo fuzzy matching. |
| **Weighted Road Graph + Min-Heap Dijkstra** | `src/nearstock.cpp` | `O((V + E) log V)` | Shortest street distances with strict radius pruning, lazy heap deletion, and parent backtracking. |
| **Custom Stable Merge Sort** | `src/nearstock.cpp` | `O(n log n)` worst-case | Deterministic 6-level ranking that cleanly resolves same-location shop ties. |
| **Bounded FIFO Queue (`std::deque`)** | `src/nearstock.cpp` | Push/Pop `O(1)`, Sweep `O(Q)` | Live pickup orders (capped at 250) with automatic expiry restocking (`expireStaleOrders()`). |
| **Nested Hash Maps & Sets (`unordered_map`)** | `src/nearstock.hpp` | `O(1)` average | `productId → shopId → Listing` shelf matrix and non-repeating pickup code guard (`issuedOrderCodes_`). |

---

## Project Structure

```text
NearStock/
├── src/
│   ├── nearstock.hpp        # C++17 DSA declarations (LinkedList, AVLTree, Trie, Market)
│   ├── nearstock.cpp        # Core C++17 implementations, password security & CSV persistence
│   └── main.cpp             # Multi-threaded C++17 HTTP server (cpp-httplib, 15 REST routes)
├── api/
│   ├── index.js             # Vercel Serverless API mirror + Upstash Redis + GEO/SEO pages
│   ├── routing.js           # 4-tier routing (Google / TomTom Orbis / OSRM / Dijkstra) & map styles
│   └── chat-engine.js       # Grounded bilingual AI Shopping Concierge engine
├── web/
│   ├── index.html           # Semantic entry + JSON-LD Knowledge Graph (Organization, HowTo, FAQ)
│   ├── styles.css           # Obsidian Botanical Glass & Warm Ivory Light theme (Poppins + Mono)
│   ├── app.js               # Buyer workspace, Seller Hub, Pickup Tracker & Password Unlock UI
│   ├── map.js               # 60 FPS MapLibre GL vector map, custom pins, traffic & gesture engine
│   ├── three-scenes.js      # Adaptive Light/Dark Three.js 3D city, radar & store network
│   ├── chat.js              # Scroll-locked AI Concierge drawer & 3D orb
│   └── motion.js            # GSAP + ScrollTrigger choreography
├── data/lahore/             # Road-calibrated 34-area Lahore CSV dataset
├── tests/api_test.py        # Automated API, routing & persistence test suite
├── tools/generate_lahore.py # Dataset calibration generator
├── CONTRIBUTING.md          # Team Git workflow, branching & PR guidelines
└── vercel.json              # Vercel rewrites (/llms.txt, /sitemap.xml, /area/*, /api/*)
```

---

## Quick Start (Local Development)

### Option 1 — Build & Run the C++17 Server
```bash
# Linux / macOS / WSL / MinGW-w64 (GCC 10+ / Clang 12+ with C++17)
make run
```
Or compile directly on Windows (MSYS2 UCRT64 / GCC 14):
```powershell
g++ -std=c++17 -O2 -D_WIN32_WINNT=0x0A00 -Isrc -Ithird_party src/main.cpp src/nearstock.cpp -o build/NearStock.exe -lws2_32 -lshell32 -static-libgcc -static-libstdc++
.\build\NearStock.exe --data data/lahore --web web --port 3000
```
Open `http://127.0.0.1:3000`.

### Option 2 — Run with Vercel Dev (Node.js Serverless API)
1. Copy `.env.example` to `.env.local` and fill in optional keys (`TOMTOM_API_KEY`, `UPSTASH_REDIS_*`, etc.).
2. Run:
   ```bash
   npx vercel dev
   ```

### Run Automated Checks
```bash
node --check api/index.js
node --check web/app.js
python tests/api_test.py
```

---

## REST API Overview

| Method & Endpoint | Purpose |
| --- | --- |
| `GET /api/bootstrap` | Load 34 Lahore areas, 238 landmarks, 428 roads, shops, and 214+ products. |
| `GET /api/suggestions?q=milk` | Autocomplete products via Dual Tries + Levenshtein-1 fuzzy search. |
| `GET /api/search?product=1&node=0&radius=2000` | Strict-radius Dijkstra + Merge Sort shop ranking. |
| `GET /api/nearest-node?lat=31.47&lng=74.27` | Snap GPS/pin coordinates to the nearest landmark via `AVLTree`. |
| `GET /api/route` · `POST /api/distance-matrix` | Live-traffic driving routes & distance matrix (TomTom Orbis / Google / OSRM). |
| `POST /api/shop` · `DELETE /api/shop` | Register/update unique stores and delete password-protected created stores. |
| `POST /api/shop-auth` | Verify salted store password (`X-Shop-Password`) for inventory management. |
| `GET/POST/DELETE /api/inventory` | View, add, update, or remove shelf listings (password-gated for custom stores). |
| `POST /api/purchase` · `GET /api/order` · `POST /api/order-status` | Reserve stock (`NS-XXXX`), track status, and accept/complete/cancel pickup orders. |
| `POST /api/chat` | Bilingual English/Urdu AI Shopping Concierge grounded in live stock. |

---

## Team Collaboration (Git Workflow)

All team members are welcome to contribute using feature branches and Pull Requests. See **[CONTRIBUTING.md](CONTRIBUTING.md)** for full instructions!

```bash
# 1. Sync latest main
git checkout main && git pull origin main

# 2. Create your feature branch
git checkout -b feat/your-task

# 3. Commit & push your changes
git add <your-files>
git commit -m "Describe your change clearly"
git push -u origin feat/your-task

# 4. Open a Pull Request on GitHub → Review → Merge into main
```

Every Pull Request gets an automatic **Vercel Preview URL**, and merging into `main` deploys straight to **[nearstock-sigma.vercel.app](https://nearstock-sigma.vercel.app/)**.
