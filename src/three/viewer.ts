/** Scene, camera, render loop and animation playback controller. */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import type { CharacterConfig } from "@/lib/character";
import { ACTIONS, PROCEDURAL, blendPose, buildLoop, sampleLoop, standingPose, waveOverlay, type Looped, type MotionClip, type Pose } from "@/lib/motion";
import { STYLES } from "@/lib/presets";
import { Character } from "./character";
import { uniforms } from "./materials";

export interface Playback {
  action: string;
  wave: boolean;
  speed: number;
  live: boolean;
  rootMotion: boolean;
  seed: number;
  targetSpeed: number;
}

export interface MotionStatus {
  source: "live" | "library" | "procedural" | "loading" | "error";
  detail: string;
}

export class Viewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.05, 60);
  private controls: OrbitControls;
  readonly character = new Character();
  private grid: THREE.GridHelper;
  private timer = new THREE.Timer();
  private frame = 0;
  private time = 0;
  private animTime = 0;
  private playback: Playback = { action: "idle", wave: false, speed: 1, live: false, rootMotion: false, seed: 1, targetSpeed: 0 };
  private loop: Looped | null = null;
  private procedural: ((t: number) => Pose) | null = PROCEDURAL.stand;
  private current: Pose = standingPose();
  private from: Pose = standingPose();
  private fade = 1;
  private expressions: Record<string, number> = {};
  private style: CharacterConfig["style"] = "realistic";
  private baseScale = 1;
  private lastHipY = 0;
  private squash = 0;
  private ground = 0;
  private cache = new Map<string, Promise<{ loop: Looped; source: MotionStatus }>>();
  private request = 0;
  private observer: ResizeObserver;
  onStatus: (s: MotionStatus) => void = () => {};
  onFps: (fps: number) => void = () => {};
  private frames = 0;
  private fpsClock = 0;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";

    this.scene.background = new THREE.Color("#1a1d27");
    this.scene.fog = new THREE.Fog("#1a1d27", 7, 16);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    this.scene.add(new THREE.HemisphereLight("#dfe8ff", "#3a2c22", 0.7));
    const key = new THREE.DirectionalLight("#fff2e2", 2.1);
    key.position.set(2.2, 3.5, 2.8);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -2.5, right: 2.5, top: 3, bottom: -1, near: 0.5, far: 12 });
    key.shadow.bias = -0.0004;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight("#7da2ff", 1.4);
    rim.position.set(-2.5, 2, -2.5);
    this.scene.add(rim);

    const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 64), new THREE.ShadowMaterial({ opacity: 0.35 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.grid = new THREE.GridHelper(24, 48, "#414864", "#2b3044");
    this.grid.position.y = -0.002;
    this.scene.add(this.grid, this.character.group);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.minDistance = 0.35;
    this.controls.maxDistance = 9;
    this.controls.maxPolarAngle = Math.PI * 0.55;
    this.view("full");

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
    this.resize();
    this.tick();
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  view(name: "full" | "face" | "side" | "back") {
    const height = (this.character.stats.height || 1.68) * this.character.group.scale.y;
    const aspectFix = Math.max(1, 0.85 / (this.camera.aspect || 1));
    const t = this.character.group.children[0]?.position;
    const x = t?.x ?? 0, z = t?.z ?? 0;
    if (name === "face") {
      this.controls.target.set(x, height * 0.915, z);
      this.camera.position.set(x, height * 0.93, z + 0.85 * aspectFix);
    } else {
      this.controls.target.set(x, height * 0.52, z);
      const d = height * 2.25 * aspectFix;
      const angle = name === "side" ? Math.PI / 2 : name === "back" ? Math.PI : 0.22;
      this.camera.position.set(x + Math.sin(angle) * d, height * 0.66, z + Math.cos(angle) * d);
    }
    this.controls.update();
  }

  async setCharacter(config: CharacterConfig) {
    const first = !this.character.rig;
    if (!(await this.character.build(config))) return false;
    this.style = config.style;
    this.baseScale = this.character.group.scale.x;
    this.character.armSpread = Math.max(0, config.weight - 0.5) * 0.45 + Math.max(0, config.muscle - 0.5) * 0.3;
    this.expressions = config.expressions;
    if (first) this.view("full");
    return true;
  }

  setOptions(options: { dqs: boolean; correctives: boolean; silhouette: boolean; wireframe: boolean }) {
    uniforms.uDqs.value = options.dqs ? 1 : 0;
    uniforms.uCorrective.value = options.correctives ? 1 : 0;
    uniforms.uSilhouette.value = options.silhouette ? 1 : 0;
    this.character.group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && m.side !== THREE.BackSide) m.wireframe = options.wireframe;
    });
  }

  private loadClip(p: Playback, live: boolean) {
    const spec = ACTIONS[p.action];
    const speed = p.targetSpeed > 0 && p.action !== "idle" ? p.targetSpeed : (spec.speed ?? -1);
    const key = live ? `live:${spec.style}:${speed}:${p.seed}` : `lib:${spec.clip}`;
    let entry = this.cache.get(key);
    if (!entry) {
      entry = (async () => {
        if (live) {
          const res = await fetch("/api/motion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ style: spec.style, speed, frames: 180, seed: p.seed }) });
          if (!res.ok) throw new Error("serviço ao vivo indisponível");
          {
            const data = (await res.json()) as MotionClip & { ms: number };
            return { loop: buildLoop(data), source: { source: "live" as const, detail: `motion-bricks.cpp ao vivo · ${data.frames} quadros em ${data.ms} ms` } };
          }
        }
        const res = await fetch(`/motions/${spec.clip}.json`);
        if (!res.ok) throw new Error("clipe indisponível");
        const detail = "Biblioteca gerada com motion-bricks.cpp";
        return { loop: buildLoop((await res.json()) as MotionClip), source: { source: "library" as const, detail } };
      })();
      entry.catch(() => this.cache.delete(key));
      this.cache.set(key, entry);
    }
    return entry;
  }

  async play(playback: Playback) {
    const previous = this.playback;
    this.playback = playback;
    const same = previous.action === playback.action && previous.live === playback.live && previous.seed === playback.seed && previous.targetSpeed === playback.targetSpeed;
    if (same && (this.loop || this.procedural)) return;
    const spec = ACTIONS[playback.action] ?? ACTIONS.idle;
    const request = ++this.request;
    const start = (loop: Looped | null, procedural: ((t: number) => Pose) | null) => {
      this.from = this.current;
      this.fade = 0;
      this.animTime = 0;
      this.loop = loop;
      this.procedural = procedural;
    };
    if (spec.procedural) {
      start(null, PROCEDURAL[spec.procedural]);
      this.onStatus({ source: "procedural", detail: "Animação procedural (sem estilo equivalente no modelo G1)" });
      return;
    }
    this.onStatus({ source: "loading", detail: "Gerando movimento…" });
    // Respond immediately with the pre-generated clip, then swap in the live inference when it arrives.
    try {
      const { loop, source } = await this.loadClip(playback, false);
      if (request !== this.request) return;
      start(loop, null);
      this.onStatus(playback.live ? { source: "loading", detail: "Tocando da biblioteca · gerando ao vivo com motion-bricks.cpp…" } : source);
    } catch (error) {
      if (request === this.request) this.onStatus({ source: "error", detail: (error as Error).message });
    }
    if (!playback.live) return;
    try {
      const { loop, source } = await this.loadClip(playback, true);
      if (request !== this.request) return;
      start(loop, null);
      this.onStatus(source);
    } catch {
      if (request === this.request) this.onStatus({ source: "library", detail: "Serviço ao vivo indisponível · biblioteca gerada com motion-bricks.cpp" });
    }
  }

  private tick = () => {
    this.frame = requestAnimationFrame(this.tick);
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.05);
    this.time += dt;
    this.animTime += dt * this.playback.speed;
    this.frames++;
    this.fpsClock += dt;
    if (this.fpsClock > 1) {
      this.onFps(Math.round(this.frames / this.fpsClock));
      this.frames = 0;
      this.fpsClock = 0;
    }

    if (this.character.rig) {
      let pose = this.loop ? sampleLoop(this.loop, this.animTime) : (this.procedural ?? PROCEDURAL.stand)(this.animTime);
      const moving = this.loop && this.playback.action !== "idle";
      const metresPerSecond = moving ? (Math.hypot(...this.loop!.stride) * this.character.hipHeight * this.loop!.fps) / this.loop!.poses.length * this.playback.speed : 0;
      if (this.playback.wave || (this.playback.action === "wave" && this.loop)) pose = waveOverlay(pose, this.time);
      this.fade = Math.min(1, this.fade + dt / 0.4);
      const blended = blendPose(this.from, pose, this.fade * this.fade * (3 - 2 * this.fade));
      this.current = { ...blended, travel: pose.travel };

      let travel: [number, number] = [0, 0];
      if (this.playback.rootMotion && moving) {
        const h = this.character.hipHeight;
        const wrap = (v: number) => ((((v + 3) % 6) + 6) % 6) - 3;
        travel = [wrap(pose.travel[0] * h), wrap(pose.travel[1] * h)];
      } else this.ground = (this.ground + metresPerSecond * dt * this.baseScale) % 0.5;
      this.grid.position.z = this.playback.rootMotion ? 0 : -this.ground;

      this.character.animate(this.current, dt, this.time, this.playback.rootMotion ? metresPerSecond * 0.4 : metresPerSecond, travel);

      // Squash & stretch (cartoon): driven by vertical hip velocity, volume preserving.
      const amount = STYLES[this.style].squash;
      const hipY = this.character.bones[0].position.y;
      const velocity = dt > 0 ? (hipY - this.lastHipY) / dt : 0;
      this.lastHipY = hipY;
      this.squash += (THREE.MathUtils.clamp(velocity * 0.22, -0.12, 0.14) * amount - this.squash) * Math.min(1, dt * 14);
      const s = 1 + this.squash;
      this.character.group.scale.set(this.baseScale / Math.sqrt(s), this.baseScale * s, this.baseScale / Math.sqrt(s));

      const blink = this.time % 4.3 < 0.16 ? Math.sin(((this.time % 4.3) / 0.16) * Math.PI) : 0;
      this.character.setExpressions({ ...this.expressions, blink: Math.min(1, (this.expressions.blink ?? 0) + blink) });
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  thumbnail(): string {
    const source = this.renderer.domElement;
    const canvas = document.createElement("canvas");
    canvas.width = 200;
    canvas.height = 250;
    const scale = Math.max(200 / source.width, 250 / source.height);
    this.renderer.render(this.scene, this.camera);
    canvas.getContext("2d")!.drawImage(source, (200 - source.width * scale) / 2, (250 - source.height * scale) / 2, source.width * scale, source.height * scale);
    return canvas.toDataURL("image/jpeg", 0.75);
  }

  async exportGLB(name: string) {
    const seconds = this.loop ? this.loop.poses.length / this.loop.fps : 3;
    const times = Array.from({ length: Math.ceil(seconds * 30) }, (_, i) => i / 30);
    const poses = times.map((t) => (this.loop ? sampleLoop(this.loop, t) : (this.procedural ?? PROCEDURAL.stand)(t)));
    const { scene, animations } = this.character.exportScene({ times, poses });
    const data = (await new GLTFExporter().parseAsync(scene, { binary: true, animations })) as ArrayBuffer;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([data], { type: "model/gltf-binary" }));
    link.download = `${name.replace(/[^\w-]+/g, "_") || "personagem"}.glb`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
