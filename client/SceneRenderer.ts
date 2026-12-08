import * as THREE from 'three';
import { CATEGORY_COLORS, POWERUP_MAP } from '../shared/powerups.js';
import { WALL_HEIGHT, type GamePhase, type PlayerNetState, type PowerUpOrb, type TrailSegment } from '../shared/types.js';

const MAX_TRAIL_INSTANCES = 28000;
const MAX_PARTICLES = 360;

interface InterpPlayer {
  target: PlayerNetState;
  x: number;
  y: number;
  z: number;
  angle: number;
  lastUpdateMs: number;
}

interface PlayerVisual {
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
  labelSprite: THREE.Sprite;
  labelName: string;
  labelColor: string;
}

interface OrbVisual {
  group: THREE.Group;
  sphere: THREE.Mesh;
  ring: THREE.Mesh;
  sprite: THREE.Sprite;
  type: string;
}

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  color: THREE.Color;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export class SceneRenderer {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private fog: THREE.FogExp2;

  private floorMesh!: THREE.Mesh;
  private wallMeshes: THREE.Mesh[] = [];
  private wallMaterial!: THREE.MeshBasicMaterial;
  private monoliths: THREE.Mesh[] = [];
  private arenaSize = 120;

  // Instanced trails
  private trailMesh!: THREE.InstancedMesh;
  private segmentToInstance = new Map<number, number>();
  private instanceToSegment = new Map<number, number>();
  private activeInstanceCount = 0;
  private dummyObj = new THREE.Object3D();
  private tempColor = new THREE.Color();

  // Dynamic visuals
  private interpPlayers = new Map<string, InterpPlayer>();
  private playerVisuals = new Map<string, PlayerVisual>();
  private orbVisuals = new Map<number, OrbVisual>();
  private orbIconCache = new Map<string, THREE.CanvasTexture>();
  private countdownArrow!: THREE.Mesh;

  // Particles
  private particleMesh!: THREE.InstancedMesh;
  private particles: Particle[] = [];

  // State
  private phase: GamePhase = 'lobby';
  private localPlayerId: string | null = null;
  private spectateTargetId: string | null = null;
  private cameraAltMode = false; // Alive: false=FPP, true=Chase | Dead: false=Spectate FPP, true=Top-Down
  private noWallsActive = false;
  private currentRoll = 0;
  private currentFov = 78;
  private attractAngle = 0;
  private clock = new THREE.Clock();

  constructor(container: HTMLElement) {
    this.container = container;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#04050d');
    this.fog = new THREE.FogExp2('#04050d', 0.0085);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(
      78,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.15,
      450
    );

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    this.setupLights();
    this.setupArena();
    this.setupTrailInstances();
    this.setupParticles();
    this.setupCountdownArrow();

    window.addEventListener('resize', this.handleResize);
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private setupLights(): void {
    const ambient = new THREE.AmbientLight('#88aaff', 0.9);
    this.scene.add(ambient);
    const dir = new THREE.DirectionalLight('#ffffff', 0.9);
    dir.position.set(30, 80, 20);
    this.scene.add(dir);
  }

  private createFloorTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#050814';
    ctx.fillRect(0, 0, 512, 512);

    ctx.strokeStyle = 'rgba(0, 210, 255, 0.14)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(0, 245, 255, 0.34)';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, 512, 512);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
  }

  private createTrailTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.12, 'rgba(225, 225, 225, 0.95)');
    grad.addColorStop(0.5, 'rgba(170, 170, 170, 0.85)');
    grad.addColorStop(0.88, 'rgba(225, 225, 225, 0.95)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 1.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 128);

    // Subtle vertical energy lines
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(6, 0, 4, 128);
    ctx.fillRect(54, 0, 4, 128);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createWallTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#180510';
    ctx.fillRect(0, 0, 256, 128);

    // Horizontal laser scanlines
    for (let y = 0; y < 128; y += 16) {
      ctx.fillStyle = y === 0 || y === 112 ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.32)';
      ctx.fillRect(0, y, 256, 5);
    }
    // Vertical posts
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillRect(0, 0, 8, 128);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  private setupArena(): void {
    const floorTex = this.createFloorTexture();
    const floorMat = new THREE.MeshBasicMaterial({ map: floorTex });
    this.floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.scene.add(this.floorMesh);

    const wallTex = this.createWallTexture();
    this.wallMaterial = new THREE.MeshBasicMaterial({
      map: wallTex,
      color: new THREE.Color('#ff2255'),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88
    });

    for (let i = 0; i < 4; i++) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, WALL_HEIGHT * 1.45), this.wallMaterial);
      this.wallMeshes.push(mesh);
      this.scene.add(mesh);
    }

    // 4 directional beacon monoliths outside arena for spatial orientation in FPP
    const monolithColors = ['#00f5ff', '#ff2a85', '#39ff14', '#ffe600'];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(2.4, 28, 2.4),
        new THREE.MeshBasicMaterial({ color: monolithColors[i], transparent: true, opacity: 0.48 })
      );
      this.monoliths.push(m);
      this.scene.add(m);
    }

    this.applyArenaSize(120);
  }

  private applyArenaSize(size: number): void {
    this.arenaSize = size;
    const half = size / 2;
    const wallHeight = WALL_HEIGHT * 1.45;

    this.floorMesh.scale.set(size, size, 1);
    const floorMat = this.floorMesh.material as THREE.MeshBasicMaterial;
    if (floorMat.map) {
      floorMat.map.repeat.set(size / 8, size / 8);
      floorMat.map.needsUpdate = true;
    }

    if (this.wallMaterial.map) {
      this.wallMaterial.map.repeat.set(size / 8, 1);
      this.wallMaterial.map.needsUpdate = true;
    }

    // North (-Z), South (+Z), West (-X), East (+X)
    const configs = [
      { x: 0, z: -half, ry: 0 },
      { x: 0, z: half, ry: Math.PI },
      { x: -half, z: 0, ry: Math.PI / 2 },
      { x: half, z: 0, ry: -Math.PI / 2 }
    ];
    configs.forEach((c, idx) => {
      const w = this.wallMeshes[idx];
      w.scale.set(size, 1, 1);
      w.position.set(c.x, wallHeight / 2, c.z);
      w.rotation.y = c.ry;
    });

    const mDist = half + 12;
    this.monoliths[0].position.set(0, 14, -mDist);
    this.monoliths[1].position.set(mDist, 14, 0);
    this.monoliths[2].position.set(0, 14, mDist);
    this.monoliths[3].position.set(-mDist, 14, 0);
  }

  private setupTrailInstances(): void {
    const geom = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial({
      map: this.createTrailTexture(),
      color: 0xffffff
    });
    this.trailMesh = new THREE.InstancedMesh(geom, mat, MAX_TRAIL_INSTANCES);
    this.trailMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // CRITICAL: prevent Three.js from frustum culling entire trail mesh when (0,0,0) is behind camera
    this.trailMesh.frustumCulled = false;
    // Allocate instanceColor buffer before first render
    this.trailMesh.setColorAt(0, new THREE.Color(0xffffff));
    this.trailMesh.count = 0;
    this.scene.add(this.trailMesh);
  }

  private setupParticles(): void {
    const geom = new THREE.BoxGeometry(0.28, 0.28, 0.28);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(geom, mat, MAX_PARTICLES);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.setColorAt(0, new THREE.Color(0xffffff));
    this.particleMesh.count = 0;
    this.scene.add(this.particleMesh);
  }

  private setupCountdownArrow(): void {
    const shape = new THREE.Shape();
    shape.moveTo(2.4, 0);
    shape.lineTo(-0.8, -1.1);
    shape.lineTo(-0.2, 0);
    shape.lineTo(-0.8, 1.1);
    shape.closePath();

    const geom = new THREE.ShapeGeometry(shape);
    geom.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: '#00f5ff',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85
    });
    this.countdownArrow = new THREE.Mesh(geom, mat);
    this.countdownArrow.visible = false;
    this.scene.add(this.countdownArrow);
  }

  setLocalPlayerId(id: string | null): void {
    this.localPlayerId = id;
  }

  toggleCameraMode(): boolean {
    this.cameraAltMode = !this.cameraAltMode;
    return this.cameraAltMode;
  }

  isAltCamera(): boolean {
    return this.cameraAltMode;
  }

  cycleSpectateTarget(dir: 1 | -1): string | null {
    const alive = Array.from(this.interpPlayers.values())
      .map((p) => p.target)
      .filter((p) => p.alive);
    if (alive.length === 0) {
      this.spectateTargetId = null;
      return null;
    }
    const idx = alive.findIndex((p) => p.id === this.spectateTargetId);
    const nextIdx = idx === -1 ? 0 : (idx + dir + alive.length) % alive.length;
    this.spectateTargetId = alive[nextIdx].id;
    return alive[nextIdx].name;
  }

  getSpectateTargetName(): string | null {
    if (!this.spectateTargetId) return null;
    return this.interpPlayers.get(this.spectateTargetId)?.target.name ?? null;
  }

  clearTrails(): void {
    this.segmentToInstance.clear();
    this.instanceToSegment.clear();
    this.activeInstanceCount = 0;
    this.trailMesh.count = 0;
    this.trailMesh.instanceMatrix.needsUpdate = true;
    if (this.trailMesh.instanceColor) this.trailMesh.instanceColor.needsUpdate = true;
  }

  setFullTrails(trails: TrailSegment[]): void {
    this.clearTrails();
    this.applyTrailDeltas(trails, []);
  }

  applyTrailDeltas(newSegments: TrailSegment[], erasedIds: number[]): void {
    let dirtyMatrix = false;
    let dirtyColor = false;

    // Swap-with-last removal so active count stays packed and O(1)
    for (const segId of erasedIds) {
      const idx = this.segmentToInstance.get(segId);
      if (idx === undefined) continue;
      const lastIdx = this.activeInstanceCount - 1;
      if (idx !== lastIdx) {
        const lastSegId = this.instanceToSegment.get(lastIdx);
        this.trailMesh.getMatrixAt(lastIdx, this.dummyObj.matrix);
        this.trailMesh.setMatrixAt(idx, this.dummyObj.matrix);
        if (this.trailMesh.instanceColor) {
          this.trailMesh.getColorAt(lastIdx, this.tempColor);
          this.trailMesh.setColorAt(idx, this.tempColor);
        }
        if (lastSegId !== undefined) {
          this.segmentToInstance.set(lastSegId, idx);
          this.instanceToSegment.set(idx, lastSegId);
        }
      }
      this.segmentToInstance.delete(segId);
      this.instanceToSegment.delete(lastIdx);
      this.activeInstanceCount -= 1;
      dirtyMatrix = true;
      dirtyColor = true;
    }

    for (const seg of newSegments) {
      if (this.segmentToInstance.has(seg.id)) continue;
      if (this.activeInstanceCount >= MAX_TRAIL_INSTANCES) break;
      const idx = this.activeInstanceCount++;
      this.segmentToInstance.set(seg.id, idx);
      this.instanceToSegment.set(idx, seg.id);

      const dx = seg.x2 - seg.x1;
      const dz = seg.z2 - seg.z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dz, dx);

      this.dummyObj.position.set((seg.x1 + seg.x2) / 2, WALL_HEIGHT / 2, (seg.z1 + seg.z2) / 2);
      this.dummyObj.rotation.set(0, -angle, 0);
      this.dummyObj.scale.set(Math.max(0.25, len + seg.r * 1.4), WALL_HEIGHT, seg.r * 2.0);
      this.dummyObj.updateMatrix();

      this.trailMesh.setMatrixAt(idx, this.dummyObj.matrix);
      this.tempColor.set(seg.color);
      this.trailMesh.setColorAt(idx, this.tempColor);
      dirtyMatrix = true;
      dirtyColor = true;
    }

    this.trailMesh.count = this.activeInstanceCount;
    if (dirtyMatrix) this.trailMesh.instanceMatrix.needsUpdate = true;
    if (dirtyColor && this.trailMesh.instanceColor) this.trailMesh.instanceColor.needsUpdate = true;
  }

  spawnExplosion(x: number, y: number, z: number, colorHex: string, count = 28): void {
    const col = new THREE.Color(colorHex);
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= MAX_PARTICLES) {
        this.particles.shift();
      }
      const speed = 4 + Math.random() * 14;
      const theta = Math.random() * Math.PI * 2;
      const up = 2 + Math.random() * 10;
      this.particles.push({
        x,
        y: Math.max(0.4, y),
        z,
        vx: Math.cos(theta) * speed,
        vy: up,
        vz: Math.sin(theta) * speed,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.4,
        color: col
      });
    }
  }

  updateGameState(
    phase: GamePhase,
    arenaSize: number,
    players: PlayerNetState[],
    powerups: PowerUpOrb[],
    noWalls: boolean
  ): void {
    this.phase = phase;
    this.noWallsActive = noWalls;
    if (arenaSize !== this.arenaSize) {
      this.applyArenaSize(arenaSize);
    }

    const now = performance.now();
    const activeIds = new Set<string>();

    for (const p of players) {
      activeIds.add(p.id);
      const existing = this.interpPlayers.get(p.id);
      if (existing) {
        // Snap immediately if teleported/wrapped
        const jumpDist = Math.hypot(p.x - existing.x, p.z - existing.z);
        if (jumpDist > 12) {
          existing.x = p.x;
          existing.y = p.y;
          existing.z = p.z;
          existing.angle = p.angle;
        }
        existing.target = p;
        existing.lastUpdateMs = now;
      } else {
        this.interpPlayers.set(p.id, {
          target: p,
          x: p.x,
          y: p.y,
          z: p.z,
          angle: p.angle,
          lastUpdateMs: now
        });
      }
      this.syncPlayerVisual(p);
    }

    for (const id of Array.from(this.interpPlayers.keys())) {
      if (!activeIds.has(id)) {
        this.interpPlayers.delete(id);
        const vis = this.playerVisuals.get(id);
        if (vis) {
          this.scene.remove(vis.group);
          this.playerVisuals.delete(id);
        }
      }
    }

    this.syncPowerupOrbs(powerups);
  }

  private createNametagSprite(name: string, color: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'rgba(4, 8, 20, 0.72)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(12, 12, 232, 40, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.slice(0, 16), 128, 33);

    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(4.5, 1.12, 1);
    sprite.position.set(0, 2.7, 0);
    return sprite;
  }

  private syncPlayerVisual(p: PlayerNetState): void {
    let vis = this.playerVisuals.get(p.id);
    if (!vis) {
      const group = new THREE.Group();
      const bodyGeom = new THREE.ConeGeometry(0.58, 1.75, 6);
      bodyGeom.rotateZ(-Math.PI / 2);
      const bodyMat = new THREE.MeshBasicMaterial({ color: p.color });
      const bodyMesh = new THREE.Mesh(bodyGeom, bodyMat);
      bodyMesh.position.y = 0.72;
      group.add(bodyMesh);

      const ringGeom = new THREE.RingGeometry(0.62, 0.86, 20);
      ringGeom.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: p.color,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.75
      });
      const ringMesh = new THREE.Mesh(ringGeom, ringMat);
      ringMesh.position.y = 0.08;
      group.add(ringMesh);

      const labelSprite = this.createNametagSprite(p.name, p.color);
      group.add(labelSprite);

      this.scene.add(group);
      vis = { group, bodyMesh, ringMesh, labelSprite, labelName: p.name, labelColor: p.color };
      this.playerVisuals.set(p.id, vis);
    }

    if (vis.labelName !== p.name || vis.labelColor !== p.color) {
      vis.group.remove(vis.labelSprite);
      vis.labelSprite = this.createNametagSprite(p.name, p.color);
      vis.group.add(vis.labelSprite);
      vis.labelName = p.name;
      vis.labelColor = p.color;
      (vis.bodyMesh.material as THREE.MeshBasicMaterial).color.set(p.color);
      (vis.ringMesh.material as THREE.MeshBasicMaterial).color.set(p.color);
    }
  }

  private getOrbSpriteTexture(type: string): THREE.CanvasTexture {
    const cached = this.orbIconCache.get(type);
    if (cached) return cached;

    const def = POWERUP_MAP[type as keyof typeof POWERUP_MAP];
    const color = CATEGORY_COLORS[def.category];

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = 'rgba(4, 9, 22, 0.85)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(16, 14, 224, 100, 18);
    ctx.fill();
    ctx.stroke();

    ctx.font = '44px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(def.icon, 128, 50);

    ctx.fillStyle = color;
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText(def.shortPl, 128, 92);

    const tex = new THREE.CanvasTexture(canvas);
    this.orbIconCache.set(type, tex);
    return tex;
  }

  private syncPowerupOrbs(orbs: PowerUpOrb[]): void {
    const keepIds = new Set<number>();
    for (const orb of orbs) {
      keepIds.add(orb.id);
      if (this.orbVisuals.has(orb.id)) continue;

      const def = POWERUP_MAP[orb.type];
      const color = CATEGORY_COLORS[def.category];

      const group = new THREE.Group();
      group.position.set(orb.x, 1.35, orb.z);

      const sphere = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.75, 1),
        new THREE.MeshBasicMaterial({ color, wireframe: false, transparent: true, opacity: 0.9 })
      );
      group.add(sphere);

      const ringGeom = new THREE.RingGeometry(1.15, 1.42, 24);
      ringGeom.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(
        ringGeom,
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
      );
      ring.position.y = -1.25;
      group.add(ring);

      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.getOrbSpriteTexture(orb.type),
          transparent: true,
          depthTest: true
        })
      );
      sprite.position.set(0, 1.95, 0);
      sprite.scale.set(3.4, 1.7, 1);
      group.add(sprite);

      this.scene.add(group);
      this.orbVisuals.set(orb.id, { group, sphere, ring, sprite, type: orb.type });
    }

    for (const [id, vis] of this.orbVisuals.entries()) {
      if (!keepIds.has(id)) {
        this.scene.remove(vis.group);
        this.orbVisuals.delete(id);
      }
    }
  }

  renderFrame(): void {
    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.elapsedTime;

    // Wall color (red hazard vs cyan portal)
    const targetWallColor = this.noWallsActive ? '#00f5ff' : '#ff2255';
    this.wallMaterial.color.lerp(new THREE.Color(targetWallColor), 0.14);

    // Animate orbs
    for (const vis of this.orbVisuals.values()) {
      vis.sphere.rotation.y += dt * 2.2;
      vis.sphere.rotation.x += dt * 1.1;
      vis.sphere.position.y = Math.sin(elapsed * 3.5 + vis.group.position.x) * 0.25;
      vis.ring.rotation.z += dt * 1.6;
    }

    // Update particles
    if (this.particles.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < this.particles.length; i++) {
        const pt = this.particles[i];
        pt.life += dt;
        if (pt.life >= pt.maxLife) continue;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.z += pt.vz * dt;
        pt.vy -= 20 * dt;
        if (pt.y < 0.1) {
          pt.y = 0.1;
          pt.vy *= -0.4;
        }
        const scale = 1 - pt.life / pt.maxLife;
        this.dummyObj.position.set(pt.x, pt.y, pt.z);
        this.dummyObj.rotation.set(pt.life * 6, pt.life * 4, 0);
        this.dummyObj.scale.setScalar(Math.max(0.05, scale));
        this.dummyObj.updateMatrix();
        this.particleMesh.setMatrixAt(writeIdx, this.dummyObj.matrix);
        this.particleMesh.setColorAt(writeIdx, pt.color);
        this.particles[writeIdx] = pt;
        writeIdx++;
      }
      this.particles.length = writeIdx;
      this.particleMesh.count = writeIdx;
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }

    // Interpolate player poses + dead-reckoning during playing
    for (const ip of this.interpPlayers.values()) {
      const t = ip.target;
      if (this.phase === 'playing' && t.alive) {
        const predX = t.x + Math.cos(t.angle) * t.speed * dt;
        const predZ = t.z + Math.sin(t.angle) * t.speed * dt;
        ip.x = THREE.MathUtils.lerp(ip.x, predX, Math.min(1, dt * 18));
        ip.z = THREE.MathUtils.lerp(ip.z, predZ, Math.min(1, dt * 18));
        ip.y = THREE.MathUtils.lerp(ip.y, t.y, Math.min(1, dt * 20));
        ip.angle = lerpAngle(ip.angle, t.angle, Math.min(1, dt * 20));
      } else {
        ip.x = THREE.MathUtils.lerp(ip.x, t.x, Math.min(1, dt * 16));
        ip.y = THREE.MathUtils.lerp(ip.y, t.y, Math.min(1, dt * 16));
        ip.z = THREE.MathUtils.lerp(ip.z, t.z, Math.min(1, dt * 16));
        ip.angle = lerpAngle(ip.angle, t.angle, Math.min(1, dt * 16));
      }

      const vis = this.playerVisuals.get(t.id);
      if (vis) {
        vis.group.visible = t.alive;
        vis.group.position.set(ip.x, ip.y, ip.z);
        vis.group.rotation.y = -ip.angle;
        const scaleR = Math.max(0.5, t.radius / 0.45);
        vis.bodyMesh.scale.set(1, scaleR, scaleR);
        vis.ringMesh.scale.setScalar(scaleR);
      }
    }

    // Camera positioning
    this.updateCamera(dt, elapsed);

    this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(dt: number, elapsed: number): void {
    this.countdownArrow.visible = false;

    if (this.phase === 'lobby' || this.interpPlayers.size === 0) {
      this.fog.density = THREE.MathUtils.lerp(this.fog.density, 0.006, dt * 3);
      this.attractAngle += dt * 0.14;
      const r = this.arenaSize * 0.62;
      this.camera.position.set(Math.cos(this.attractAngle) * r, 38, Math.sin(this.attractAngle) * r);
      this.camera.lookAt(0, 0, 0);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 65, dt * 4);
      this.camera.updateProjectionMatrix();
      return;
    }

    const localInterp = this.localPlayerId ? this.interpPlayers.get(this.localPlayerId) : undefined;
    const isLocalAlive = Boolean(localInterp && localInterp.target.alive);

    // Determine who we are following
    let follow: InterpPlayer | undefined = isLocalAlive ? localInterp : undefined;
    if (!follow) {
      if (this.spectateTargetId) {
        const cand = this.interpPlayers.get(this.spectateTargetId);
        if (cand && cand.target.alive) follow = cand;
      }
      if (!follow) {
        for (const cand of this.interpPlayers.values()) {
          if (cand.target.alive) {
            follow = cand;
            this.spectateTargetId = cand.target.id;
            break;
          }
        }
      }
    }

    // Hide head mesh of followed player when in FPP so it doesn't clip camera
    for (const [id, vis] of this.playerVisuals.entries()) {
      const hideInFpp = follow && id === follow.target.id && (isLocalAlive ? !this.cameraAltMode : !this.cameraAltMode);
      vis.bodyMesh.visible = !hideInFpp;
      vis.labelSprite.visible = !hideInFpp;
    }

    // Top-down spectator overview when dead and alt mode active (or no alive players)
    if (!follow || (!isLocalAlive && this.cameraAltMode)) {
      this.fog.density = THREE.MathUtils.lerp(this.fog.density, 0.003, dt * 4);
      const orbit = elapsed * 0.12;
      const dist = this.arenaSize * 0.42;
      this.camera.position.set(Math.cos(orbit) * dist, this.arenaSize * 0.72, Math.sin(orbit) * dist);
      this.camera.lookAt(0, 0, 0);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 60, dt * 5);
      this.camera.updateProjectionMatrix();
      return;
    }

    const p = follow.target;
    const hasBlind = p.effects.some((e) => e.type === 'blind_others');
    const hasReverse = p.effects.some((e) => e.type === 'reverse_others');

    const targetFog = hasBlind ? 0.125 : 0.0085;
    this.fog.density = THREE.MathUtils.lerp(this.fog.density, targetFog, dt * 5);

    // Show starting arrow during countdown for local player
    if (this.phase === 'countdown' && isLocalAlive) {
      this.countdownArrow.visible = true;
      this.countdownArrow.position.set(
        follow.x + Math.cos(follow.angle) * 4.5,
        0.2,
        follow.z + Math.sin(follow.angle) * 4.5
      );
      this.countdownArrow.rotation.y = -follow.angle;
      (this.countdownArrow.material as THREE.MeshBasicMaterial).color.set(p.color);
    }

    const cos = Math.cos(follow.angle);
    const sin = Math.sin(follow.angle);

    if (isLocalAlive && this.cameraAltMode) {
      // Optional close 3rd-person chase cam
      const camX = follow.x - cos * 9.5;
      const camZ = follow.z - sin * 9.5;
      const camY = 5.4 + follow.y * 0.9;
      this.camera.position.set(camX, camY, camZ);
      this.camera.lookAt(follow.x + cos * 10, 1.1 + follow.y * 0.6, follow.z + sin * 10);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 74, dt * 6);
      this.camera.updateProjectionMatrix();
      return;
    }

    // TRUE FIRST-PERSON PERSPECTIVE (FPP)
    const eyeY = 1.55 + follow.y;
    const lookPitch = follow.y > 0.3 ? -0.18 * Math.min(1, follow.y / 4) : -0.025;
    const lookX = follow.x + cos * 16;
    const lookZ = follow.z + sin * 16;
    const lookY = eyeY + lookPitch * 16;

    this.camera.position.set(follow.x, eyeY, follow.z);
    this.camera.lookAt(lookX, lookY, lookZ);

    // Subtle banking roll when turning + wobble on reverse_others
    const angularDelta = lerpAngle(0, p.angle - follow.angle, 1);
    let targetRoll = THREE.MathUtils.clamp(-angularDelta * 1.4, -0.18, 0.18);
    if (hasReverse) {
      targetRoll += Math.sin(elapsed * 7) * 0.06;
    }
    this.currentRoll = THREE.MathUtils.lerp(this.currentRoll, targetRoll, dt * 10);
    this.camera.rotateZ(this.currentRoll);

    // Dynamic FOV based on speed & jump
    let targetFov = 78;
    if (p.speed > 20) targetFov = 93;
    else if (p.speed < 12) targetFov = 65;
    if (follow.y > 0.5) targetFov += 6;
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, dt * 6);
    this.camera.fov = this.currentFov;
    this.camera.updateProjectionMatrix();
  }
}
