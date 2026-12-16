// Unified Three.js 3D Visual Engine for NearStock
// 1) Global 3D Hyperlocal Spatial Graph backdrop (scroll + pointer + light/dark theme reactive)
// 2) Home Interactive 3D Lahore Network Radar & Arc Routes showcase
// 3) Seller Hub 3D Translucent Glass Prism accent
// Shares a single cached Three.js ESM import, pauses when offscreen/hidden, respects reduced-motion.

let threePromise = null;

export function loadThree() {
  if (threePromise) return threePromise;
  const cdns = [
    'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js',
    'https://unpkg.com/three@0.170.0/build/three.module.js',
  ];
  threePromise = (async () => {
    for (const url of cdns) {
      try {
        return await import(url);
      } catch {}
    }
    threePromise = null;
    return null;
  })();
  return threePromise;
}

const prefersReducedMotion = () =>
  Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

const isDark = () => document.documentElement.dataset.theme === 'dark';

// ---------- 1. Global Ambient 3D Spatial Graph Backdrop ----------

export function initAmbient3D(host) {
  if (!host || prefersReducedMotion()) return { setTheme() {}, dispose() {} };

  let disposed = false;
  let cleanup = null;
  let applyTheme = () => {};

  loadThree().then(THREE => {
    if (!THREE || disposed || !host.isConnected) return;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
    } catch {
      return;
    }

    const isMobile = window.innerWidth <= 860;
    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 1.75);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = 'ambient-3d-canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 80);
    camera.position.set(0, 0, 14);

    const root = new THREE.Group();
    scene.add(root);

    // Sculpted 3D spatial nodes + connecting road-graph edges
    const nodeCount = isMobile ? 34 : 58;
    const spreadX = isMobile ? 14 : 24;
    const spreadY = isMobile ? 16 : 16;
    const spreadZ = 10;

    const nodes = [];
    const pointPositions = new Float32Array(nodeCount * 3);
    for (let i = 0; i < nodeCount; i++) {
      const x = (Math.random() - 0.5) * spreadX;
      const y = (Math.random() - 0.5) * spreadY;
      const z = (Math.random() - 0.5) * spreadZ;
      nodes.push({
        x, y, z,
        vx: (Math.random() - 0.5) * 0.0045,
        vy: (Math.random() - 0.5) * 0.0045,
        phase: Math.random() * Math.PI * 2,
      });
      pointPositions[i * 3] = x;
      pointPositions[i * 3 + 1] = y;
      pointPositions[i * 3 + 2] = z;
    }

    const pointGeo = new THREE.BufferGeometry();
    pointGeo.setAttribute('position', new THREE.BufferAttribute(pointPositions, 3));
    const pointMat = new THREE.PointsMaterial({
      color: 0x0f6b56,
      size: isMobile ? 0.14 : 0.16,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const pointsMesh = new THREE.Points(pointGeo, pointMat);
    root.add(pointsMesh);

    // Pre-allocated dynamic line segments for nearby spatial connections
    const maxSegments = nodeCount * 4;
    const linePositions = new Float32Array(maxSegments * 6);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
    lineGeo.setDrawRange(0, 0);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x0f6b56,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
    });
    const linesMesh = new THREE.LineSegments(lineGeo, lineMat);
    root.add(linesMesh);

    // Sculpted floating wireframe polyhedra + sweeping 3D topographic mesh across the full site background
    const orbGeo = new THREE.IcosahedronGeometry(1.6, 2);
    const orbMat = new THREE.MeshBasicMaterial({
      color: 0x0b5d4a,
      wireframe: true,
      transparent: true,
      opacity: 0.17,
    });
    const accents = [
      { pos: [-6.6, 3.0, -5.0], scale: 1.5, speed: 0.0022 },
      { pos: [7.4, -2.0, -5.6], scale: 1.85, speed: -0.0018 },
      { pos: [-0.8, 4.4, -6.8], scale: 1.35, speed: 0.0016 },
    ].map(cfg => {
      const m = new THREE.Mesh(orbGeo, orbMat);
      m.position.set(...cfg.pos);
      m.scale.setScalar(cfg.scale);
      m.userData.speed = cfg.speed;
      root.add(m);
      return m;
    });

    const waveGeo = new THREE.PlaneGeometry(38, 24, isMobile ? 18 : 30, isMobile ? 10 : 16);
    const waveMat = new THREE.MeshBasicMaterial({
      color: 0x0b5d4a,
      wireframe: true,
      transparent: true,
      opacity: 0.145,
      depthWrite: false,
    });
    const waveMesh = new THREE.Mesh(waveGeo, waveMat);
    waveMesh.rotation.x = -Math.PI * 0.34;
    waveMesh.position.set(0, -3.5, -5.4);
    root.add(waveMesh);
    const waveBaseY = Float32Array.from(waveGeo.attributes.position.array);

    applyTheme = dark => {
      if (dark) {
        pointMat.color.setHex(0x34d399);
        pointMat.opacity = 0.78;
        lineMat.color.setHex(0x10b981);
        lineMat.opacity = 0.28;
        orbMat.color.setHex(0x34d399);
        orbMat.opacity = 0.18;
        waveMat.color.setHex(0x34d399);
        waveMat.opacity = 0.16;
      } else {
        pointMat.color.setHex(0x0b5d4a);
        pointMat.opacity = 0.62;
        lineMat.color.setHex(0x0b5d4a);
        lineMat.opacity = 0.25;
        orbMat.color.setHex(0x0b5d4a);
        orbMat.opacity = 0.17;
        waveMat.color.setHex(0x0b5d4a);
        waveMat.opacity = 0.145;
      }
    };
    applyTheme(isDark());

    let pointerX = 0, pointerY = 0;
    let targetScroll = 0, smoothScroll = 0;

    const onPointerMove = e => {
      pointerX = (e.clientX / window.innerWidth) * 2 - 1;
      pointerY = (e.clientY / window.innerHeight) * 2 - 1;
    };
    const onScroll = () => {
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      targetScroll = Math.min(1, window.scrollY / maxScroll);
    };
    const onResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });

    let rafId = 0;
    const linkDistSq = isMobile ? 16 : 19;

    function animate(now) {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      if (document.hidden || document.body.classList.contains('map-fullscreen-open')) return;

      const t = now * 0.001;
      smoothScroll += (targetScroll - smoothScroll) * 0.06;

      // Update drifting spatial nodes
      for (let i = 0; i < nodeCount; i++) {
        const n = nodes[i];
        n.x += n.vx;
        n.y += n.vy;
        if (Math.abs(n.x) > spreadX * 0.52) n.vx *= -1;
        if (Math.abs(n.y) > spreadY * 0.52) n.vy *= -1;
        pointPositions[i * 3] = n.x;
        pointPositions[i * 3 + 1] = n.y + Math.sin(t * 0.7 + n.phase) * 0.14;
        pointPositions[i * 3 + 2] = n.z;
      }
      pointGeo.attributes.position.needsUpdate = true;

      // Rebuild delicate spatial edges between nearby nodes
      let seg = 0;
      for (let i = 0; i < nodeCount && seg < maxSegments; i++) {
        const ax = pointPositions[i * 3], ay = pointPositions[i * 3 + 1], az = pointPositions[i * 3 + 2];
        for (let j = i + 1; j < nodeCount && seg < maxSegments; j++) {
          const bx = pointPositions[j * 3], by = pointPositions[j * 3 + 1], bz = pointPositions[j * 3 + 2];
          const dx = ax - bx, dy = ay - by, dz = az - bz;
          if (dx * dx + dy * dy + dz * dz < linkDistSq) {
            const o = seg * 6;
            linePositions[o] = ax; linePositions[o + 1] = ay; linePositions[o + 2] = az;
            linePositions[o + 3] = bx; linePositions[o + 4] = by; linePositions[o + 5] = bz;
            seg++;
          }
        }
      }
      lineGeo.setDrawRange(0, seg * 2);
      lineGeo.attributes.position.needsUpdate = true;

      for (const m of accents) {
        m.rotation.y += m.userData.speed;
        m.rotation.x += m.userData.speed * 0.6;
      }

      // Gentle silk-like 3D topography undulation in deep background
      const wArr = waveGeo.attributes.position.array;
      for (let i = 0; i < wArr.length; i += 3) {
        const bx = waveBaseY[i];
        const by = waveBaseY[i + 1];
        wArr[i + 2] = Math.sin(bx * 0.35 + t * 0.55) * Math.cos(by * 0.32 - t * 0.4) * 0.65;
      }
      waveGeo.attributes.position.needsUpdate = true;

      // Smooth scroll-linked camera glide + subtle pointer parallax
      camera.position.x += (pointerX * 0.85 - camera.position.x) * 0.04;
      camera.position.y += (-pointerY * 0.55 - smoothScroll * 2.2 - camera.position.y) * 0.04;
      camera.position.z += (14 - smoothScroll * 2.6 - camera.position.z) * 0.04;
      root.rotation.y = smoothScroll * 0.24;
      camera.lookAt(0, -smoothScroll * 1.4, 0);

      renderer.render(scene, camera);
    }
    rafId = requestAnimationFrame(animate);

    cleanup = () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      pointGeo.dispose(); pointMat.dispose();
      lineGeo.dispose(); lineMat.dispose();
      orbGeo.dispose(); orbMat.dispose();
      waveGeo.dispose(); waveMat.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  });

  return {
    setTheme(dark) { applyTheme(Boolean(dark)); },
    dispose() { disposed = true; cleanup?.(); },
  };
}

// ---------- 2. Home Interactive 3D Lahore Network Radar & Route Arcs ----------

export function mountNetworkRadar3D(container) {
  if (!container || prefersReducedMotion()) return { setTheme() {}, dispose() {} };

  let disposed = false;
  let cleanup = null;
  let applyTheme = () => {};

  loadThree().then(THREE => {
    if (!THREE || disposed || !container.isConnected) return;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
    } catch {
      return;
    }

    const rect = container.getBoundingClientRect();
    const width = Math.max(240, rect.width || 520);
    const height = Math.max(180, rect.height || 230);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = 'scene-3d-canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const isNarrow = width < 440;
    const camera = new THREE.PerspectiveCamera(isNarrow ? 46 : 40, width / height, 0.1, 60);
    camera.position.set(0, isNarrow ? 5.1 : 4.4, isNarrow ? 10.2 : 8.2);
    camera.lookAt(0, 0.1, 0);

    scene.add(new THREE.AmbientLight(0xdff7e8, 1.0));
    const dirLight = new THREE.DirectionalLight(0x34d399, 2.2);
    dirLight.position.set(4, 8, 5);
    scene.add(dirLight);

    const stage = new THREE.Group();
    scene.add(stage);

    // 3D City topographic street grid plane
    const grid = new THREE.GridHelper(11, 18, 0x0b5d4a, 0x10b981);
    grid.material.opacity = isDark() ? 0.24 : 0.22;
    grid.material.transparent = true;
    stage.add(grid);

    // Concentric 500m reach radar rings
    const rings = [];
    for (let i = 0; i < 3; i++) {
      const rGeo = new THREE.RingGeometry(1.15 + i * 1.15, 1.2 + i * 1.15, 64);
      const rMat = new THREE.MeshBasicMaterial({
        color: 0x10b981,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.32 - i * 0.08,
      });
      const ring = new THREE.Mesh(rGeo, rMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.02;
      stage.add(ring);
      rings.push(ring);
    }

    // Expanding sonar pulse ring
    const pulseGeo = new THREE.RingGeometry(0.95, 1.05, 64);
    const pulseMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
    });
    const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
    pulseRing.rotation.x = -Math.PI / 2;
    pulseRing.position.y = 0.03;
    stage.add(pulseRing);

    // Center Blue GPS Origin Pin
    const originGeo = new THREE.OctahedronGeometry(0.28, 1);
    const originMat = new THREE.MeshStandardMaterial({
      color: 0x2563eb,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.55,
      roughness: 0.2,
      metalness: 0.25,
    });
    const originPin = new THREE.Mesh(originGeo, originMat);
    originPin.position.set(0, 0.55, 0);
    stage.add(originPin);

    // 7 Nearby Lahore Shop Pins + Glowing 3D Parabolic Route Arcs
    const shopCoords = [
      [-2.1, 1.2], [2.4, 0.9], [-1.5, -2.0], [1.9, -1.7],
      [3.3, -0.4], [-3.1, -0.5], [0.4, 2.5],
    ];
    const pinGeo = new THREE.SphereGeometry(0.16, 16, 16);
    const pinMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x0f6b56,
      emissiveIntensity: 0.6,
      roughness: 0.2,
    });
    const stemGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.36, 8);
    const stemMat = new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.6 });

    const travellers = [];
    const arcGeos = [];
    const arcMats = [];
    const dotGeo = new THREE.SphereGeometry(0.075, 10, 10);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xd9f5a8 });

    shopCoords.forEach(([sx, sz], idx) => {
      const pin = new THREE.Mesh(pinGeo, pinMat);
      pin.position.set(sx, 0.38, sz);
      stage.add(pin);
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.position.set(sx, 0.19, sz);
      stage.add(stem);

      // Parabolic route arc from GPS origin to shop pin
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, 0.45, 0),
        new THREE.Vector3(sx * 0.5, 1.15 + (idx % 3) * 0.28, sz * 0.5),
        new THREE.Vector3(sx, 0.38, sz),
      );
      const pts = curve.getPoints(32);
      const aGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const aMat = new THREE.LineBasicMaterial({
        color: idx < 3 ? 0x34d399 : 0x0f6b56,
        transparent: true,
        opacity: idx < 3 ? 0.72 : 0.35,
      });
      stage.add(new THREE.Line(aGeo, aMat));
      arcGeos.push(aGeo);
      arcMats.push(aMat);

      if (idx < 4) {
        const dot = new THREE.Mesh(dotGeo, dotMat);
        stage.add(dot);
        travellers.push({ dot, curve, offset: idx * 0.25, speed: 0.28 + idx * 0.04 });
      }
    });

    applyTheme = dark => {
      grid.material.opacity = dark ? 0.24 : 0.20;
      dotMat.color.setHex(dark ? 0xfef08a : 0xc27b14);
      pulseMat.color.setHex(dark ? 0x34d399 : 0x0b5d4a);
      pinMat.color.setHex(dark ? 0x10b981 : 0x0b5d4a);
      pinMat.emissive.setHex(dark ? 0x0f6b56 : 0x064e3b);
      pinMat.emissiveIntensity = dark ? 0.6 : 0.25;
      stemMat.color.setHex(dark ? 0x34d399 : 0x0b5d4a);
      rings.forEach((r, i) => {
        r.material.color.setHex(dark ? 0x10b981 : 0x0b5d4a);
        r.material.opacity = (dark ? 0.32 : 0.26) - i * 0.07;
      });
      arcMats.forEach((m, idx) => {
        m.color.setHex(dark ? (idx < 3 ? 0x34d399 : 0x0f6b56) : (idx < 3 ? 0x0b5d4a : 0x4b8f7d));
        m.opacity = dark ? (idx < 3 ? 0.72 : 0.35) : (idx < 3 ? 0.65 : 0.34);
      });
    };
    applyTheme(isDark());

    // Interactive pointer tilt inside showcase card
    let tiltX = 0, tiltY = 0;
    const onPointer = e => {
      const r = container.getBoundingClientRect();
      tiltX = ((e.clientX - r.left) / r.width - 0.5) * 0.65;
      tiltY = ((e.clientY - r.top) / r.height - 0.5) * 0.32;
    };
    const onLeave = () => { tiltX = 0; tiltY = 0; };
    container.addEventListener('pointermove', onPointer, { passive: true });
    container.addEventListener('pointerleave', onLeave, { passive: true });

    let inView = true;
    const io = new IntersectionObserver(entries => {
      inView = Boolean(entries[0]?.isIntersecting);
    }, { threshold: 0.05 });
    io.observe(container);

    const ro = new ResizeObserver(() => {
      if (!container.isConnected) return;
      const r = container.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const narrow = r.width < 440;
        camera.fov = narrow ? 46 : 40;
        camera.aspect = r.width / r.height;
        camera.position.y = narrow ? 5.1 : 4.4;
        camera.position.z = narrow ? 10.2 : 8.2;
        camera.updateProjectionMatrix();
        renderer.setSize(r.width, r.height);
      }
    });
    ro.observe(container);

    let rafId = 0;
    function animate(now) {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      if (!inView || document.hidden) return;

      const t = now * 0.001;
      stage.rotation.y += 0.0038;
      stage.rotation.x += (tiltY - stage.rotation.x) * 0.06;
      camera.position.x += (tiltX * 2.4 - camera.position.x) * 0.05;
      camera.lookAt(0, 0.15, 0);

      originPin.position.y = 0.55 + Math.sin(t * 2.4) * 0.08;
      originPin.rotation.y = t * 1.1;

      const p = (t * 0.55) % 1;
      const s = 0.35 + p * 3.4;
      pulseRing.scale.setScalar(s);
      pulseMat.opacity = (1 - p) * 0.55;

      for (const tr of travellers) {
        const u = (t * tr.speed + tr.offset) % 1;
        tr.dot.position.copy(tr.curve.getPoint(u));
      }

      renderer.render(scene, camera);
    }
    rafId = requestAnimationFrame(animate);

    cleanup = () => {
      cancelAnimationFrame(rafId);
      io.disconnect();
      ro.disconnect();
      container.removeEventListener('pointermove', onPointer);
      container.removeEventListener('pointerleave', onLeave);
      originGeo.dispose(); originMat.dispose();
      pinGeo.dispose(); pinMat.dispose();
      stemGeo.dispose(); stemMat.dispose();
      pulseGeo.dispose(); pulseMat.dispose();
      dotGeo.dispose(); dotMat.dispose();
      rings.forEach(r => { r.geometry.dispose(); r.material.dispose(); });
      arcGeos.forEach(g => g.dispose());
      arcMats.forEach(m => m.dispose());
      renderer.dispose();
    };
  });

  return {
    setTheme(dark) { applyTheme(Boolean(dark)); },
    dispose() { disposed = true; cleanup?.(); },
  };
}

// ---------- 3. Seller Hub 3D Translucent Glass Prism Accent ----------

export function mountSellerPrism3D(container) {
  if (!container || prefersReducedMotion()) return { setTheme() {}, dispose() {} };

  let disposed = false;
  let cleanup = null;
  let applyTheme = () => {};

  loadThree().then(THREE => {
    if (!THREE || disposed || !container.isConnected) return;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
    } catch {
      return;
    }

    const rect = container.getBoundingClientRect();
    const size = Math.max(88, Math.round(rect.width || 150));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(size, size);
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = 'scene-3d-canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 20);
    camera.position.z = 4.2;

    scene.add(new THREE.AmbientLight(0xdff7e8, 0.9));
    const l1 = new THREE.DirectionalLight(0x34d399, 2.4);
    l1.position.set(3, 4, 4);
    scene.add(l1);
    const l2 = new THREE.PointLight(0xd9f5a8, 2.2, 10);
    l2.position.set(-3, -2, 3);
    scene.add(l2);

    const group = new THREE.Group();
    scene.add(group);

    // Outer glass wireframe cube (representing shelf/inventory blocks)
    const boxGeo = new THREE.BoxGeometry(1.45, 1.45, 1.45);
    const edgesGeo = new THREE.EdgesGeometry(boxGeo);
    const edgesMat = new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.62 });
    group.add(new THREE.LineSegments(edgesGeo, edgesMat));

    // Inner iridescent emerald octahedron core
    const coreGeo = new THREE.OctahedronGeometry(0.76, 0);
    const coreMat = new THREE.MeshPhysicalMaterial({
      color: 0x0f6b56,
      emissive: 0x0a3d31,
      emissiveIntensity: 0.5,
      roughness: 0.15,
      metalness: 0.2,
      clearcoat: 1,
      iridescence: 0.85,
      transparent: true,
      opacity: 0.9,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    group.add(core);

    applyTheme = dark => {
      edgesMat.color.setHex(dark ? 0x34d399 : 0x0b5d4a);
      edgesMat.opacity = dark ? 0.65 : 0.55;
      coreMat.color.setHex(dark ? 0x10b981 : 0x0b5d4a);
      coreMat.emissive.setHex(dark ? 0x0a3d31 : 0x064e3b);
      coreMat.emissiveIntensity = dark ? 0.52 : 0.24;
    };
    applyTheme(isDark());

    let inView = true;
    const io = new IntersectionObserver(entries => {
      inView = Boolean(entries[0]?.isIntersecting);
    }, { threshold: 0.05 });
    io.observe(container);

    let rafId = 0;
    function animate(now) {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      if (!inView || document.hidden) return;
      const t = now * 0.001;
      group.rotation.y = t * 0.45;
      group.rotation.x = Math.sin(t * 0.5) * 0.25 + 0.35;
      core.rotation.y = -t * 0.8;
      core.position.y = Math.sin(t * 1.8) * 0.08;
      renderer.render(scene, camera);
    }
    rafId = requestAnimationFrame(animate);

    cleanup = () => {
      cancelAnimationFrame(rafId);
      io.disconnect();
      boxGeo.dispose(); edgesGeo.dispose(); edgesMat.dispose();
      coreGeo.dispose(); coreMat.dispose();
      renderer.dispose();
    };
  });

  return {
    setTheme(dark) { applyTheme(Boolean(dark)); },
    dispose() { disposed = true; cleanup?.(); },
  };
}

// ---------- 5. Flagship Welcome Entry 3D Isometric Illuminated Lahore City & Live Stock Routes ----------
// Architectural 3D neighborhood skyline with procedural lit-window facades, glowing shop towers,
// storefront awnings, boulevard traffic lights, parabolic stock arcs, central GPS crystal,
// interactive drag-to-orbit, Buyer/Seller mood shifts, and cinematic fly-in warp on enter.

export function mountWelcomeShowcase3D(container) {
  if (!container || prefersReducedMotion()) {
    return { setMood() {}, warpOut() {}, dispose() {} };
  }

  let disposed = false;
  let cleanup = null;
  let mood = 'idle'; // 'idle' | 'buyer' | 'seller'
  let warping = false;

  loadThree().then(THREE => {
    if (!THREE || disposed || !container.isConnected) return;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'default' });
    } catch {
      return;
    }

    const isMobile = window.innerWidth <= 760;
    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.24;
    renderer.domElement.className = 'welcome-3d-canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x051410, 0.032);

    const getFraming = () => {
      const w = Math.max(320, window.innerWidth);
      const h = Math.max(480, window.innerHeight);
      const aspect = w / h;
      if (aspect < 0.85) {
        // Portrait phone/tablet: pull camera back so full city width fits & aim lower to lift city into top stage
        const camZ = Math.min(18.0, Math.max(13.2, 8.0 / Math.max(0.42, aspect)));
        return { fov: 48, camY: camZ * 0.54, camZ, lookY: -2.15, cityY: 0.25 };
      }
      return { fov: 37, camY: 5.9, camZ: 10.1, lookY: -0.55, cityY: -0.55 };
    };

    let framing = getFraming();
    const camera = new THREE.PerspectiveCamera(framing.fov, window.innerWidth / window.innerHeight, 0.1, 100);
    camera.position.set(0, framing.camY, framing.camZ);

    // Sculpted cinematic 4-point lighting
    scene.add(new THREE.AmbientLight(0xd1fae5, 0.72));
    const keyLight = new THREE.DirectionalLight(0x34d399, 2.8);
    keyLight.position.set(9, 15, 10);
    scene.add(keyLight);

    const fillLight = new THREE.PointLight(0x2dd4bf, 3.4, 30);
    fillLight.position.set(-8, 6, 7);
    scene.add(fillLight);

    const warmLight = new THREE.PointLight(0xfbbf24, 2.6, 28);
    warmLight.position.set(8, 4.5, -6);
    scene.add(warmLight);

    const centerGlow = new THREE.PointLight(0x38bdf8, 2.4, 12);
    centerGlow.position.set(0, 1.8, 0);
    scene.add(centerGlow);

    const city = new THREE.Group();
    city.position.y = framing.cityY;
    city.rotation.y = Math.PI * 0.24;
    scene.add(city);

    const disposables = [];

    // Procedural high-DPI lit architectural window facade texture (instant, zero network!)
    function makeFacadeTexture(isShop) {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 256;
      const g = c.getContext('2d');
      g.fillStyle = isShop ? '#0b382c' : '#081f19';
      g.fillRect(0, 0, 128, 256);

      // Subtle architectural concrete floor lines
      g.fillStyle = isShop ? 'rgba(110,231,183,0.16)' : 'rgba(52,211,153,0.09)';
      for (let y = 0; y < 256; y += 22) g.fillRect(0, y, 128, 2);

      // Lit upper glass windows
      const cols = 4;
      const rows = 9;
      for (let r = 0; r < rows; r++) {
        for (let col = 0; col < cols; col++) {
          const seed = (r * 17 + col * 31 + (isShop ? 7 : 3)) % 11;
          const lit = isShop ? seed > 2 : seed > 5;
          if (!lit) continue;
          const warm = seed === 9 || (isShop && seed === 6);
          g.fillStyle = warm
            ? (isShop ? 'rgba(253,224,71,0.78)' : 'rgba(253,230,138,0.42)')
            : (isShop ? 'rgba(110,231,183,0.72)' : 'rgba(52,211,153,0.30)');
          g.fillRect(10 + col * 28, 12 + r * 22, 18, 11);
        }
      }

      // Ground-floor glowing storefront vitrine for partner shops
      if (isShop) {
        const grad = g.createLinearGradient(0, 214, 0, 254);
        grad.addColorStop(0, 'rgba(110,231,183,0.92)');
        grad.addColorStop(1, 'rgba(254,240,138,0.85)');
        g.fillStyle = grad;
        g.fillRect(8, 218, 112, 32);
      }

      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      disposables.push(tex);
      return tex;
    }

    const regularTex = makeFacadeTexture(false);
    const shopTex = makeFacadeTexture(true);

    // 1) Illuminated Architectural Street Grid Base + Soft Central Plaza Glow
    const groundGeo = new THREE.PlaneGeometry(26, 26);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x051914,
      roughness: 0.78,
      metalness: 0.22,
      transparent: true,
      opacity: 0.92,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    city.add(ground);
    disposables.push(groundGeo, groundMat);

    const gridHelper = new THREE.GridHelper(24, 24, 0x10b981, 0x0a382c);
    gridHelper.material.transparent = true;
    gridHelper.material.opacity = 0.48;
    city.add(gridHelper);

    // Main illuminated boulevards (cross avenues)
    const roadMat = new THREE.MeshBasicMaterial({
      color: 0x0d4f3f,
      transparent: true,
      opacity: 0.36,
    });
    const roadHGeo = new THREE.PlaneGeometry(24, 0.56);
    const roadH = new THREE.Mesh(roadHGeo, roadMat);
    roadH.rotation.x = -Math.PI / 2;
    roadH.position.y = 0.005;
    city.add(roadH);

    const roadV = new THREE.Mesh(roadHGeo, roadMat);
    roadV.rotation.x = -Math.PI / 2;
    roadV.rotation.z = Math.PI / 2;
    roadV.position.y = 0.005;
    city.add(roadV);
    disposables.push(roadHGeo, roadMat);

    // 2) Architectural 3D Neighborhood Buildings & Highlighted Stocked Shop Towers
    const baseBldgGeo = new THREE.BoxGeometry(1, 1, 1);
    const edgeBoxGeo = new THREE.EdgesGeometry(baseBldgGeo);
    const roofCapGeo = new THREE.BoxGeometry(0.94, 0.06, 0.94);
    const baseGlowGeo = new THREE.PlaneGeometry(1.38, 1.38);
    disposables.push(baseBldgGeo, edgeBoxGeo, roofCapGeo, baseGlowGeo);

    const regularRoofMat = new THREE.MeshStandardMaterial({ color: 0x0a2921, roughness: 0.4, metalness: 0.3 });
    const regularSideMat = new THREE.MeshStandardMaterial({
      map: regularTex,
      emissiveMap: regularTex,
      emissive: new THREE.Color(0x34d399),
      emissiveIntensity: 0.35,
      roughness: 0.38,
      metalness: 0.28,
    });
    const regularMaterials = [regularSideMat, regularSideMat, regularRoofMat, regularRoofMat, regularSideMat, regularSideMat];

    const shopRoofMat = new THREE.MeshPhysicalMaterial({
      color: 0x10b981,
      emissive: 0x0f6b56,
      emissiveIntensity: 0.7,
      roughness: 0.16,
      metalness: 0.35,
      clearcoat: 1,
    });
    const shopSideMat = new THREE.MeshPhysicalMaterial({
      map: shopTex,
      emissiveMap: shopTex,
      emissive: new THREE.Color(0x34d399),
      emissiveIntensity: 0.65,
      roughness: 0.2,
      metalness: 0.3,
      clearcoat: 0.85,
    });
    const shopMaterials = [shopSideMat, shopSideMat, shopRoofMat, shopRoofMat, shopSideMat, shopSideMat];

    const regularEdgeMat = new THREE.LineBasicMaterial({ color: 0x155e4b, transparent: true, opacity: 0.42 });
    const shopEdgeMat = new THREE.LineBasicMaterial({ color: 0x6ee7b7, transparent: true, opacity: 0.9 });
    const shopBaseGlowMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.22,
    });
    const beaconGeo = new THREE.OctahedronGeometry(0.16, 0);
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0xa7f3d0 });
    const beaconRingGeo = new THREE.TorusGeometry(0.27, 0.018, 10, 36);
    const beaconRingMat = new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.78 });
    disposables.push(
      regularRoofMat, regularSideMat, shopRoofMat, shopSideMat,
      regularEdgeMat, shopEdgeMat, shopBaseGlowMat,
      beaconGeo, beaconMat, beaconRingGeo, beaconRingMat,
    );

    const shopTowers = [];
    const shopCoords = [
      [-2.5, -2.5, 2.05], [2.5, -1.5, 2.55], [-3.5, 1.5, 1.85],
      [3.5, 2.5, 2.3], [-1.5, 3.5, 1.75], [1.5, -3.5, 2.15],
      [-4.5, -0.5, 1.6], [4.5, -2.5, 1.95],
    ];
    const shopKeySet = new Set(shopCoords.map(([x, z]) => `${x},${z}`));

    const blockCoords = [
      [-5.5, -4.5, 1.05], [-3.5, -4.5, 1.38], [-1.5, -5.5, 0.92], [0.5, -5.5, 1.24],
      [3.5, -4.5, 1.48], [5.5, -4.5, 0.95], [-5.5, -2.5, 1.22], [-1.5, -2.5, 0.78],
      [0.5, -2.5, 1.08], [5.5, -0.5, 1.32], [-5.5, 1.5, 1.08], [-1.5, 1.5, 0.85],
      [1.5, 1.5, 0.95], [5.5, 1.5, 1.18], [-4.5, 3.5, 1.28], [-2.5, 4.5, 0.9],
      [0.5, 4.5, 1.22], [2.5, 4.5, 1.02], [4.5, 4.5, 1.38], [-3.5, -1.5, 0.74],
      [2.5, 0.5, 0.85], [-0.5, 2.5, 0.78], [5.5, 3.5, 0.92], [-5.5, 4.5, 1.1],
    ];

    for (const [bx, bz, bh] of blockCoords) {
      if (shopKeySet.has(`${bx},${bz}`)) continue;
      const w = 0.8 + ((Math.abs(bx * 7 + bz * 3) % 3) * 0.08);
      const d = 0.8 + ((Math.abs(bx * 3 + bz * 5) % 3) * 0.08);
      const m = new THREE.Mesh(baseBldgGeo, regularMaterials);
      m.scale.set(w, bh, d);
      m.position.set(bx, bh * 0.5, bz);
      city.add(m);

      const e = new THREE.LineSegments(edgeBoxGeo, regularEdgeMat);
      e.scale.set(w, bh, d);
      e.position.copy(m.position);
      city.add(e);
    }

    // Highlighted NearStock Partner Shop Towers with Lit Facades, Cornice Cap & Orbital Beacon Ring
    shopCoords.forEach(([sx, sz, sh], idx) => {
      const group = new THREE.Group();
      group.position.set(sx, 0, sz);

      const pad = new THREE.Mesh(baseGlowGeo, shopBaseGlowMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.y = 0.015;
      group.add(pad);

      const w = 0.88, d = 0.88;
      const mesh = new THREE.Mesh(baseBldgGeo, shopMaterials);
      mesh.scale.set(w, sh, d);
      mesh.position.y = sh * 0.5;
      group.add(mesh);

      const edges = new THREE.LineSegments(edgeBoxGeo, shopEdgeMat);
      edges.scale.set(w, sh, d);
      edges.position.y = sh * 0.5;
      group.add(edges);

      const cap = new THREE.Mesh(roofCapGeo, shopRoofMat);
      cap.position.y = sh + 0.03;
      group.add(cap);

      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.y = sh + 0.48;
      group.add(beacon);

      const bRing = new THREE.Mesh(beaconRingGeo, beaconRingMat);
      bRing.rotation.x = Math.PI * 0.5;
      bRing.position.y = sh + 0.48;
      group.add(bRing);

      city.add(group);
      shopTowers.push({ group, mesh, edges, cap, beacon, bRing, baseH: sh, phase: idx * 0.82 });
    });

    // 3) Central Buyer GPS Landmark (Glass Beam + Sapphire Crystal + Dual Staggered 500m Radar Waves)
    const beamGeo = new THREE.CylinderGeometry(0.05, 0.24, 1.35, 16, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
    });
    const centerBeam = new THREE.Mesh(beamGeo, beamMat);
    centerBeam.position.set(0, 0.68, 0);
    city.add(centerBeam);

    const pinGeo = new THREE.OctahedronGeometry(0.34, 0);
    const pinMat = new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.95,
      roughness: 0.1,
      metalness: 0.2,
      clearcoat: 1,
    });
    const centerPin = new THREE.Mesh(pinGeo, pinMat);
    centerPin.position.set(0, 1.05, 0);
    city.add(centerPin);
    disposables.push(beamGeo, beamMat, pinGeo, pinMat);

    const pulseRingGeo = new THREE.RingGeometry(0.46, 0.54, 64);
    const pulseRings = [0, 0.5].map(offset => {
      const m = new THREE.MeshBasicMaterial({
        color: 0x34d399,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.7,
      });
      disposables.push(m);
      const ring = new THREE.Mesh(pulseRingGeo, m);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.04;
      city.add(ring);
      return { ring, mat: m, offset };
    });
    disposables.push(pulseRingGeo);

    // 4) Street-Grid Route Pulses + Elevated Parabolic Live-Stock Arcs
    const routes = [];
    const arcs = [];
    const packetGeo = new THREE.SphereGeometry(0.082, 10, 10);
    const packetMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    const arcPulseMat = new THREE.MeshBasicMaterial({ color: 0x6ee7b7 });
    const routeLineMat = new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.72 });
    const arcLineMat = new THREE.LineBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.34 });
    disposables.push(packetGeo, packetMat, arcPulseMat, routeLineMat, arcLineMat);

    shopCoords.forEach(([sx, sz, sh], idx) => {
      // Manhattan street path
      const turnFirstX = idx % 2 === 0;
      const p0 = new THREE.Vector3(0, 0.06, 0);
      const p1 = turnFirstX ? new THREE.Vector3(sx, 0.06, 0) : new THREE.Vector3(0, 0.06, sz);
      const p2 = new THREE.Vector3(sx, 0.06, sz);
      const path = new THREE.CurvePath();
      path.add(new THREE.LineCurve3(p0, p1));
      path.add(new THREE.LineCurve3(p1, p2));

      const lGeo = new THREE.BufferGeometry().setFromPoints([p0, p1, p2]);
      disposables.push(lGeo);
      city.add(new THREE.Line(lGeo, routeLineMat));

      const packet = new THREE.Mesh(packetGeo, packetMat);
      city.add(packet);
      routes.push({ packet, path, offset: idx / shopCoords.length, speed: 0.25 + (idx % 3) * 0.05 });

      // Elevated parabolic stock-signal arc for top 5 nearby stores
      if (idx < 5) {
        const startV = new THREE.Vector3(0, 1.0, 0);
        const endV = new THREE.Vector3(sx, sh + 0.48, sz);
        const midV = new THREE.Vector3(sx * 0.5, Math.max(sh, 1.8) + 1.45, sz * 0.5);
        const curve = new THREE.QuadraticBezierCurve3(startV, midV, endV);
        const aGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(32));
        disposables.push(aGeo);
        city.add(new THREE.Line(aGeo, arcLineMat));

        const spark = new THREE.Mesh(packetGeo, arcPulseMat);
        spark.scale.setScalar(0.75);
        city.add(spark);
        arcs.push({ spark, curve, offset: idx * 0.2, speed: 0.34 + idx * 0.03 });
      }
    });

    // 5) Live Boulevard Traffic Lights gliding smoothly along main cross avenues
    const trafficGeo = new THREE.BoxGeometry(0.18, 0.06, 0.09);
    const headMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
    const tailMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
    disposables.push(trafficGeo, headMat, tailMat);
    const cars = [];
    for (let i = 0; i < (isMobile ? 8 : 14); i++) {
      const axis = i % 2 === 0 ? 'x' : 'z';
      const dir = i % 4 < 2 ? 1 : -1;
      const lane = dir * 0.14;
      const car = new THREE.Mesh(trafficGeo, dir > 0 ? headMat : tailMat);
      if (axis === 'z') car.rotation.y = Math.PI / 2;
      car.position.y = 0.04;
      city.add(car);
      cars.push({ car, axis, dir, lane, offset: (i / 14) * 20 - 10, speed: 1.45 + (i % 3) * 0.35 });
    }

    // 6) Calm Rising Ambient City Fireflies (crisp depth motes)
    const moteCount = isMobile ? 55 : 100;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePos[i * 3] = (Math.random() - 0.5) * 16;
      motePos[i * 3 + 1] = 0.4 + Math.random() * 5.2;
      motePos[i * 3 + 2] = (Math.random() - 0.5) * 16;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    const moteMat = new THREE.PointsMaterial({
      color: 0xa7f3d0,
      size: 0.058,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    });
    const motes = new THREE.Points(moteGeo, moteMat);
    city.add(motes);
    disposables.push(moteGeo, moteMat);

    // Interactive Pointer Parallax + Drag-to-Orbit in the 3D sky
    let px = 0, py = 0;
    let dragging = false;
    let lastDragX = 0;
    let userOrbitVel = 0;

    const onMove = e => {
      if (e.pointerType !== 'touch') {
        px = (e.clientX / window.innerWidth) * 2 - 1;
        py = (e.clientY / window.innerHeight) * 2 - 1;
      }
      if (dragging) {
        const dx = e.clientX - lastDragX;
        lastDragX = e.clientX;
        userOrbitVel = dx * 0.0055;
        city.rotation.y += userOrbitVel;
      }
    };
    const onDown = e => {
      if (e.target.closest?.('.role-gate-card')) return;
      dragging = true;
      lastDragX = e.clientX;
    };
    const onUp = () => { dragging = false; };
    const onResize = () => {
      framing = getFraming();
      city.position.y = framing.cityY;
      camera.fov = framing.fov;
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onUp, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });

    const moodCfg = {
      idle:   { shopEm: new THREE.Color(0x34d399), edge: new THREE.Color(0x6ee7b7), route: new THREE.Color(0x34d399), towerBoost: 1.0, dy: 0, dz: 0 },
      buyer:  { shopEm: new THREE.Color(0x2dd4bf), edge: new THREE.Color(0x5eead4), route: new THREE.Color(0x38bdf8), towerBoost: 1.05, dy: -0.55, dz: -0.9 },
      seller: { shopEm: new THREE.Color(0xf59e0b), edge: new THREE.Color(0xfcd34d), route: new THREE.Color(0xfbbf24), towerBoost: 1.24, dy: -0.35, dz: -0.65 },
    };

    let rafId = 0;
    let entryProg = 0;
    let warpProg = 0;
    let smoothBoost = 1.0;

    function animate(now) {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      if (document.hidden) return;

      const t = now * 0.001;
      entryProg = Math.min(1, entryProg + 0.032);
      const easeOut = 1 - Math.pow(1 - entryProg, 3);

      const target = moodCfg[mood] || moodCfg.idle;
      shopSideMat.emissive.lerp(target.shopEm, 0.07);
      shopRoofMat.color.lerp(target.shopEm, 0.07);
      shopEdgeMat.color.lerp(target.edge, 0.07);
      beaconMat.color.lerp(target.edge, 0.07);
      beaconRingMat.color.lerp(target.edge, 0.07);
      routeLineMat.color.lerp(target.route, 0.07);
      arcLineMat.color.lerp(target.route, 0.07);
      smoothBoost += (target.towerBoost - smoothBoost) * 0.08;

      if (warping) {
        warpProg = Math.min(1, warpProg + 0.08);
      }

      const goalZ = framing.camZ + target.dz;
      const goalY = framing.camY + target.dy;
      const targetCamZ = warping ? goalZ - warpProg * 6.5 : goalZ + (1 - easeOut) * 2.8;
      const targetCamY = warping ? goalY - warpProg * 3.2 : goalY + (1 - easeOut) * 1.4;
      camera.position.z += (targetCamZ - camera.position.z) * (warping ? 0.16 : 0.07);
      camera.position.y += (targetCamY - py * 0.6 - camera.position.y) * 0.06;
      camera.position.x += (px * 1.4 - camera.position.x) * 0.05;
      camera.lookAt(0, framing.lookY, 0);

      // Dignified turntable + smooth inertial coasting after drag
      if (!dragging) {
        userOrbitVel *= 0.94;
        city.rotation.y += (warping ? 0.018 : 0.0021) + userOrbitVel;
      }

      // Central GPS beacon & staggered 500m radar waves
      centerPin.position.y = 1.05 + Math.sin(t * 2.5) * 0.11;
      centerPin.rotation.y = t * 1.3;
      for (const pr of pulseRings) {
        const p = (t * 0.42 + pr.offset) % 1;
        pr.ring.scale.setScalar(0.5 + p * 8.6);
        pr.mat.opacity = (1 - p) * 0.52;
      }

      // Animate partner shop towers, cornice caps & orbital beacon rings
      for (const st of shopTowers) {
        const h = st.baseH * smoothBoost;
        st.mesh.scale.y = h;
        st.mesh.position.y = h * 0.5;
        st.edges.scale.y = h;
        st.edges.position.y = h * 0.5;
        st.cap.position.y = h + 0.03;
        const by = h + 0.46 + Math.sin(t * 2.2 + st.phase) * 0.09;
        st.beacon.position.y = by;
        st.beacon.rotation.y = t * 1.5 + st.phase;
        st.bRing.position.y = by;
        st.bRing.rotation.z = -t * 1.8 + st.phase;
        st.bRing.rotation.x = Math.PI * 0.42 + Math.sin(t + st.phase) * 0.18;
      }

      // Stream street-grid route packets
      for (const r of routes) {
        const u = (t * r.speed + r.offset) % 1;
        r.packet.position.copy(r.path.getPointAt(u));
      }

      // Stream elevated parabolic stock-signal sparks
      for (const a of arcs) {
        const u = (t * a.speed + a.offset) % 1;
        a.spark.position.copy(a.curve.getPoint(u));
      }

      // Glide boulevard traffic lights smoothly
      for (const c of cars) {
        let pos = ((c.offset + t * c.speed * c.dir + 11) % 22 + 22) % 22 - 11;
        if (c.axis === 'x') {
          c.car.position.x = pos;
          c.car.position.z = c.lane;
        } else {
          c.car.position.z = pos;
          c.car.position.x = c.lane;
        }
      }

      // Gentle rising atmospheric fireflies
      const arr = moteGeo.attributes.position.array;
      for (let i = 0; i < moteCount; i++) {
        arr[i * 3 + 1] += 0.0045;
        if (arr[i * 3 + 1] > 5.8) arr[i * 3 + 1] = 0.4;
      }
      moteGeo.attributes.position.needsUpdate = true;

      renderer.render(scene, camera);
    }
    rafId = requestAnimationFrame(animate);

    cleanup = () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('resize', onResize);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  });

  return {
    setMood(next) { mood = next || 'idle'; },
    warpOut() { warping = true; },
    dispose() { disposed = true; cleanup?.(); },
  };
}

// ---------- 6. Home Lahore Neighborhoods 3D GPS Constellation Map ----------
// Plots the 12 featured Lahore areas in their real-world GPS layout with glowing 3D beacons,
// inter-area trade routes, live light pulses, drag-to-orbit, and card-hover spotlight sync.

export function mountAreasShowcase3D(container, areas = []) {
  if (!container || !areas.length || prefersReducedMotion()) {
    return { focusArea() {}, setTheme() {}, dispose() {} };
  }

  let disposed = false;
  let cleanup = null;
  let focusedName = null;
  let applyTheme = () => {};

  loadThree().then(THREE => {
    if (!THREE || disposed || !container.isConnected) return;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'default' });
    } catch {
      return;
    }

    const rect = container.getBoundingClientRect();
    const width = Math.max(260, rect.width || 680);
    const height = Math.max(190, rect.height || 240);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, width < 640 ? 1.5 : 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = 'scene-3d-canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const getCam = (w, h) => {
      const narrow = w < 560;
      return {
        fov: narrow ? 46 : 36,
        y: narrow ? 6.2 : 5.0,
        z: narrow ? 11.4 : 8.8,
        aspect: w / Math.max(1, h),
      };
    };
    let camCfg = getCam(width, height);
    const camera = new THREE.PerspectiveCamera(camCfg.fov, camCfg.aspect, 0.1, 60);
    camera.position.set(0, camCfg.y, camCfg.z);
    camera.lookAt(0, 0.15, 0);

    const ambLight = new THREE.AmbientLight(0xdff7e8, 0.95);
    scene.add(ambLight);
    const dirLight = new THREE.DirectionalLight(0x34d399, 2.3);
    dirLight.position.set(5, 10, 6);
    scene.add(dirLight);
    const goldLight = new THREE.PointLight(0xfbbf24, 2.0, 22);
    goldLight.position.set(-5, 4, -4);
    scene.add(goldLight);

    const stage = new THREE.Group();
    scene.add(stage);

    const disposables = [];

    // Illuminated 3D Lahore topographic architectural plinth + double-bevel glass plate
    const plateGeo = new THREE.BoxGeometry(11.8, 0.16, 7.0);
    const plateMat = new THREE.MeshPhysicalMaterial({
      color: 0x062019,
      emissive: 0x041812,
      emissiveIntensity: 0.55,
      roughness: 0.26,
      metalness: 0.28,
      clearcoat: 0.85,
      transparent: true,
      opacity: 0.80,
    });
    const plate = new THREE.Mesh(plateGeo, plateMat);
    plate.position.y = -0.09;
    stage.add(plate);

    const borderGeo = new THREE.EdgesGeometry(plateGeo);
    const borderMat = new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.62 });
    const border = new THREE.LineSegments(borderGeo, borderMat);
    border.position.y = -0.09;
    stage.add(border);

    const gridDark = new THREE.GridHelper(11.4, 18, 0x10b981, 0x0d4a3a);
    gridDark.scale.z = 6.6 / 11.4;
    gridDark.position.y = 0.005;
    gridDark.material.transparent = true;
    gridDark.material.opacity = 0.44;
    stage.add(gridDark);

    const gridLight = new THREE.GridHelper(11.4, 18, 0x0b5d4a, 0x9bc7b8);
    gridLight.scale.z = 6.6 / 11.4;
    gridLight.position.y = 0.005;
    gridLight.material.transparent = true;
    gridLight.material.opacity = 0.42;
    stage.add(gridLight);

    // Subtle sweeping central sonar wave across the 3D map plate
    const sonarGeo = new THREE.RingGeometry(0.4, 0.48, 64);
    const sonarMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.45,
    });
    const sonarRing = new THREE.Mesh(sonarGeo, sonarMat);
    sonarRing.rotation.x = -Math.PI / 2;
    sonarRing.position.y = 0.015;
    stage.add(sonarRing);
    disposables.push(plateGeo, plateMat, borderGeo, borderMat, sonarGeo, sonarMat);

    // Normalize real Lahore GPS coordinates into 3D stage coordinates
    const valid = areas.filter(a => Number.isFinite(a.lat) && Number.isFinite(a.lng));
    const lats = valid.map(a => a.lat);
    const lngs = valid.map(a => a.lng);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
    const spanLat = Math.max(0.01, maxLat - minLat);
    const spanLng = Math.max(0.01, maxLng - minLng);

    const stemGeo = new THREE.CylinderGeometry(0.036, 0.072, 1, 10);
    const gemGeo = new THREE.OctahedronGeometry(0.24, 0);
    const crownRingGeo = new THREE.TorusGeometry(0.32, 0.018, 8, 32);
    const haloGeo = new THREE.RingGeometry(0.28, 0.38, 32);
    disposables.push(stemGeo, gemGeo, crownRingGeo, haloGeo);

    const beacons = valid.map((a, idx) => {
      const nx = valid.length === 1 ? 0 : ((a.lng - minLng) / spanLng - 0.5) * 8.8;
      const nz = valid.length === 1 ? 0 : (0.5 - (a.lat - minLat) / spanLat) * 4.8;
      const isFeatured = Boolean(a.featured);
      const h = (isFeatured ? 1.35 : 0.68) + Math.min(0.85, (a.count || 3) * 0.12);

      const g = new THREE.Group();
      g.position.set(nx, 0, nz);

      const stemMat = new THREE.MeshBasicMaterial({
        color: isFeatured ? 0xfbbf24 : 0x34d399,
        transparent: true,
        opacity: isFeatured ? 0.92 : 0.76,
      });
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.scale.y = h;
      stem.position.y = h * 0.5;
      g.add(stem);

      const gemMat = new THREE.MeshPhysicalMaterial({
        color: isFeatured ? 0xfcd34d : 0x34d399,
        emissive: isFeatured ? 0xd97706 : 0x0f6b56,
        emissiveIntensity: isFeatured ? 0.95 : 0.78,
        roughness: 0.14,
        metalness: 0.3,
        clearcoat: 1,
      });
      const gem = new THREE.Mesh(gemGeo, gemMat);
      gem.position.y = h + 0.28;
      g.add(gem);

      const cRingMat = new THREE.MeshBasicMaterial({
        color: isFeatured ? 0xfef08a : 0x6ee7b7,
        transparent: true,
        opacity: isFeatured ? 0.9 : 0.52,
      });
      const cRing = new THREE.Mesh(crownRingGeo, cRingMat);
      cRing.rotation.x = Math.PI * 0.45;
      cRing.position.y = h + 0.28;
      g.add(cRing);

      const haloMat = new THREE.MeshBasicMaterial({
        color: isFeatured ? 0xfbbf24 : 0x6ee7b7,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: isFeatured ? 0.85 : 0.55,
      });
      const halo = new THREE.Mesh(haloGeo, haloMat);
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.025;
      g.add(halo);

      stage.add(g);
      disposables.push(stemMat, gemMat, cRingMat, haloMat);
      return {
        area: a.area,
        featured: isFeatured,
        x: nx,
        z: nz,
        baseH: h,
        group: g,
        stem,
        stemMat,
        gem,
        gemMat,
        cRing,
        cRingMat,
        halo,
        haloMat,
        phase: idx * 0.65,
      };
    });

    // Floating atmospheric light motes above the 3D map
    const moteCount = width < 560 ? 28 : 48;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePos[i * 3] = (Math.random() - 0.5) * 11;
      motePos[i * 3 + 1] = 0.25 + Math.random() * 2.8;
      motePos[i * 3 + 2] = (Math.random() - 0.5) * 6.4;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    const moteMat = new THREE.PointsMaterial({
      color: 0xa7f3d0,
      size: 0.065,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    const motes = new THREE.Points(moteGeo, moteMat);
    stage.add(motes);
    disposables.push(moteGeo, moteMat);

    // Connect each neighborhood/store to its 2 nearest neighbors with glowing arcs + light pulses
    const edgesSeen = new Set();
    const pulses = [];
    const pulseGeo = new THREE.SphereGeometry(0.075, 10, 10);
    const pulseMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    const arcMat = new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.44 });
    disposables.push(pulseGeo, pulseMat, arcMat);

    beacons.forEach((b, i) => {
      const neighbors = beacons
        .map((other, j) => ({ j, d: Math.hypot(b.x - other.x, b.z - other.z) }))
        .filter(n => n.j !== i)
        .sort((p, q) => p.d - q.d)
        .slice(0, 2);

      for (const { j } of neighbors) {
        const key = i < j ? `${i}-${j}` : `${j}-${i}`;
        if (edgesSeen.has(key)) continue;
        edgesSeen.add(key);
        const o = beacons[j];
        const p0 = new THREE.Vector3(b.x, b.baseH + 0.24, b.z);
        const p2 = new THREE.Vector3(o.x, o.baseH + 0.24, o.z);
        const mid = new THREE.Vector3((b.x + o.x) * 0.5, Math.max(b.baseH, o.baseH) + 1.05, (b.z + o.z) * 0.5);
        const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
        const lGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(28));
        disposables.push(lGeo);
        stage.add(new THREE.Line(lGeo, arcMat));

        if (pulses.length < 14) {
          const dot = new THREE.Mesh(pulseGeo, pulseMat);
          stage.add(dot);
          pulses.push({ dot, curve, offset: pulses.length * 0.09, speed: 0.28 + (pulses.length % 3) * 0.05 });
        }
      }
    });

    // Focus radar ring that jumps to whichever card is hovered/selected
    const focusRingGeo = new THREE.RingGeometry(0.45, 0.56, 48);
    const focusRingMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
    });
    const focusRing = new THREE.Mesh(focusRingGeo, focusRingMat);
    focusRing.rotation.x = -Math.PI / 2;
    focusRing.position.y = 0.04;
    stage.add(focusRing);
    disposables.push(focusRingGeo, focusRingMat);

    // Smooth mouse drag (orbit + subtle pitch tilt) & mobile horizontal touch-swipe
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let orbitVel = 0;
    let pitchOffset = 0;
    const onDown = e => {
      if (e.pointerType === 'touch') return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onMove = e => {
      if (!dragging || e.pointerType === 'touch') return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      orbitVel = dx * 0.0065;
      stage.rotation.y += orbitVel;
      pitchOffset = Math.max(-0.22, Math.min(0.22, pitchOffset + dy * 0.0025));
    };
    const onUp = () => { dragging = false; };

    let touchStartX = 0, touchStartY = 0, touchLastX = 0, touchAxis = null;
    const onTouchStart = e => {
      if (e.touches.length !== 1) return;
      touchStartX = touchLastX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchAxis = null;
    };
    const onTouchMove = e => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (!touchAxis && (Math.abs(t.clientX - touchStartX) > 6 || Math.abs(t.clientY - touchStartY) > 6)) {
        touchAxis = Math.abs(t.clientX - touchStartX) >= Math.abs(t.clientY - touchStartY) ? 'x' : 'y';
      }
      if (touchAxis === 'x') {
        e.preventDefault();
        const dx = t.clientX - touchLastX;
        touchLastX = t.clientX;
        orbitVel = dx * 0.0075;
        stage.rotation.y += orbitVel;
      }
    };
    const onTouchEnd = () => { touchAxis = null; };

    container.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEnd, { passive: true });

    let inView = true;
    const io = new IntersectionObserver(entries => {
      inView = Boolean(entries[0]?.isIntersecting);
    }, { threshold: 0.04 });
    io.observe(container);

    const ro = new ResizeObserver(() => {
      if (!container.isConnected) return;
      const r = container.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        camCfg = getCam(r.width, r.height);
        camera.fov = camCfg.fov;
        camera.aspect = camCfg.aspect;
        camera.position.set(0, camCfg.y, camCfg.z);
        camera.updateProjectionMatrix();
        renderer.setSize(r.width, r.height);
      }
    });
    ro.observe(container);

    const emeraldCol = new THREE.Color(0x34d399);
    const emeraldEm = new THREE.Color(0x0f6b56);
    const goldCol = new THREE.Color(0xe8b968);
    const goldEm = new THREE.Color(0xc27b14);
    let darkThemeActive = isDark();

    applyTheme = dark => {
      darkThemeActive = Boolean(dark);
      if (darkThemeActive) {
        ambLight.color.setHex(0xdff7e8);
        ambLight.intensity = 0.95;
        dirLight.color.setHex(0x34d399);
        dirLight.intensity = 2.3;
        goldLight.intensity = 2.0;
        plateMat.color.setHex(0x062019);
        plateMat.emissive.setHex(0x041812);
        plateMat.emissiveIntensity = 0.55;
        plateMat.metalness = 0.32;
        plateMat.opacity = 0.80;
        borderMat.color.setHex(0x34d399);
        borderMat.opacity = 0.60;
        gridDark.visible = true;
        gridLight.visible = false;
        sonarMat.color.setHex(0x34d399);
        moteMat.color.setHex(0xa7f3d0);
        moteMat.opacity = 0.58;
        pulseMat.color.setHex(0xfef08a);
        arcMat.color.setHex(0x34d399);
        arcMat.opacity = 0.44;
        focusRingMat.color.setHex(0xe8b968);
        emeraldCol.setHex(0x34d399);
        emeraldEm.setHex(0x0f6b56);
        goldCol.setHex(0xe8b968);
        goldEm.setHex(0xc27b14);
      } else {
        ambLight.color.setHex(0xffffff);
        ambLight.intensity = 1.45;
        dirLight.color.setHex(0xffffff);
        dirLight.intensity = 1.65;
        goldLight.intensity = 1.1;
        plateMat.color.setHex(0xedf6f1);
        plateMat.emissive.setHex(0xd9ece3);
        plateMat.emissiveIntensity = 0.22;
        plateMat.metalness = 0.06;
        plateMat.opacity = 0.92;
        borderMat.color.setHex(0x0b5d4a);
        borderMat.opacity = 0.48;
        gridDark.visible = false;
        gridLight.visible = true;
        sonarMat.color.setHex(0x0b5d4a);
        moteMat.color.setHex(0x0b5d4a);
        moteMat.opacity = 0.30;
        pulseMat.color.setHex(0xd97706);
        arcMat.color.setHex(0x0f766e);
        arcMat.opacity = 0.46;
        focusRingMat.color.setHex(0xc27b14);
        emeraldCol.setHex(0x0b5d4a);
        emeraldEm.setHex(0x064e3b);
        goldCol.setHex(0xd98a1c);
        goldEm.setHex(0x9a5808);
      }
      for (const b of beacons) {
        const isGold = b.featured || (focusedName && b.area === focusedName);
        b.gemMat.color.copy(isGold ? goldCol : emeraldCol);
        b.gemMat.emissive.copy(isGold ? goldEm : emeraldEm);
        b.gemMat.emissiveIntensity = darkThemeActive ? (isGold ? 0.9 : 0.72) : (isGold ? 0.34 : 0.26);
        b.stemMat.color.copy(isGold ? goldCol : emeraldCol);
        b.stemMat.opacity = darkThemeActive ? (isGold ? 0.92 : 0.76) : (isGold ? 0.90 : 0.78);
        b.haloMat.color.copy(isGold ? goldCol : emeraldCol);
        b.cRingMat.color.copy(isGold ? goldCol : emeraldCol);
      }
    };
    applyTheme(isDark());

    let rafId = 0;
    function animate(now) {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      if (!inView || document.hidden) return;

      const t = now * 0.001;
      if (!dragging) {
        orbitVel *= 0.93;
        pitchOffset *= 0.95;
        stage.rotation.y += 0.0022 + orbitVel;
      }
      stage.rotation.x += (pitchOffset - stage.rotation.x) * 0.1;

      // Central sonar wave pulse
      const sp = (t * 0.36) % 1;
      sonarRing.scale.setScalar(0.5 + sp * 9.5);
      sonarMat.opacity = (1 - sp) * 0.38;

      let activeBeacon = null;
      for (const b of beacons) {
        const isHot = (focusedName && b.area === focusedName);
        const isGold = isHot || b.featured;
        if (isHot) activeBeacon = b;
        b.gemMat.color.lerp(isGold ? goldCol : emeraldCol, 0.12);
        b.gemMat.emissive.lerp(isGold ? goldEm : emeraldEm, 0.12);
        b.stemMat.color.lerp(isGold ? goldCol : emeraldCol, 0.12);
        b.haloMat.color.lerp(isGold ? goldCol : emeraldCol, 0.12);
        b.cRingMat.color.lerp(isGold ? goldCol : emeraldCol, 0.12);

        const targetScale = isHot ? 1.55 : (b.featured ? 1.28 : 1.0);
        b.gem.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.14);
        const gy = b.baseH + (isHot ? 0.56 : 0.28) + Math.sin(t * 2.4 + b.phase) * 0.07;
        b.gem.position.y = gy;
        b.gem.rotation.y = t * (isHot ? 2.6 : 1.2) + b.phase;
        b.cRing.position.y = gy;
        b.cRing.rotation.z = -t * (isHot ? 2.8 : 1.3) + b.phase;
      }

      if (activeBeacon) {
        focusRing.position.x += (activeBeacon.x - focusRing.position.x) * 0.16;
        focusRing.position.z += (activeBeacon.z - focusRing.position.z) * 0.16;
        const p = (t * 1.1) % 1;
        focusRing.scale.setScalar(0.8 + p * 2.2);
        focusRingMat.opacity = (1 - p) * 0.85;
      } else {
        focusRingMat.opacity += (0 - focusRingMat.opacity) * 0.12;
      }

      for (const pl of pulses) {
        const u = (t * pl.speed + pl.offset) % 1;
        pl.dot.position.copy(pl.curve.getPoint(u));
      }

      // Gentle rising ambient fireflies
      const arr = moteGeo.attributes.position.array;
      for (let i = 0; i < moteCount; i++) {
        arr[i * 3 + 1] += 0.0038;
        if (arr[i * 3 + 1] > 3.2) arr[i * 3 + 1] = 0.25;
      }
      moteGeo.attributes.position.needsUpdate = true;

      camera.lookAt(0, 0.25, 0);
      renderer.render(scene, camera);
    }
    rafId = requestAnimationFrame(animate);

    cleanup = () => {
      cancelAnimationFrame(rafId);
      io.disconnect();
      ro.disconnect();
      container.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
      for (const d of disposables) d.dispose();
      renderer.dispose();
    };
  });

  return {
    focusArea(name) { focusedName = name || null; },
    setTheme(dark) { applyTheme(Boolean(dark)); },
    dispose() { disposed = true; cleanup?.(); },
  };
}

