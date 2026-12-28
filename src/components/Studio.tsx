"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { defaultCharacter, sanitizeCharacter, type CharacterConfig, type RaceId, type StyleId } from "@/lib/character";
import { RACES, STYLES } from "@/lib/presets";
import { loadCatalog, type Catalog } from "@/three/assets";
import type { Measurements } from "@/three/character";
import type { MotionStatus, Playback, Viewer } from "@/three/viewer";
import { AnimationPanel, BodyPanel, FacePanel, RacePanel, StylePanel, WardrobePanel, type PanelProps } from "./panels";

const TABS = [["body", "Corpo"], ["face", "Rosto"], ["style", "Estilo"], ["race", "Raça"], ["wear", "Roupas"], ["anim", "Animação"], ["saved", "Galeria"]] as const;
type Tab = (typeof TABS)[number][0];

interface SavedCharacter {
  id: number;
  name: string;
  config: CharacterConfig;
  thumbnail: string | null;
}

export default function Studio() {
  const mount = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [config, setConfig] = useState<CharacterConfig>(defaultCharacter);
  const [tab, setTab] = useState<Tab>("body");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [stats, setStats] = useState<Measurements>({ height: 0, triangles: 0, noseToEye: 0, lipRatio: 0, earAlignment: 0, heads: 0 });
  const [playback, setPlayback] = useState<Playback>({ action: "idle", wave: false, speed: 1, live: false, rootMotion: false, seed: 1, targetSpeed: 0 });
  const [status, setStatus] = useState<MotionStatus>({ source: "loading", detail: "Carregando…" });
  const [live, setLive] = useState(false);
  const [fps, setFps] = useState(0);
  const [options, setOptions] = useState({ dqs: true, correctives: true, silhouette: false, wireframe: false });
  const [saved, setSaved] = useState<SavedCharacter[]>([]);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [toast, setToast] = useState("");
  const [built, setBuilt] = useState(0);

  const notify = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(""), 2800);
  };

  useEffect(() => {
    let disposed = false;
    (async () => {
      try {
        const { Viewer } = await import("@/three/viewer");
        if (disposed || !mount.current) return;
        const v = new Viewer(mount.current);
        v.onStatus = setStatus;
        v.onFps = setFps;
        viewer.current = v;
        setReady(true);
      } catch {
        setError("Não foi possível iniciar o WebGL neste navegador.");
        setBusy(false);
      }
    })();
    loadCatalog().then(setCatalog).catch((e: Error) => setError(e.message));
    fetch("/api/motion")
      .then((r) => r.json())
      .then((s: { live: boolean }) => {
        setLive(s.live);
        if (s.live) setPlayback((p) => ({ ...p, live: true }));
      })
      .catch(() => setLive(false));
    return () => {
      disposed = true;
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, []);

  // Rebuild the character shortly after the config stops changing.
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(async () => {
      const v = viewer.current;
      if (!v) return;
      setBusy(true);
      try {
        if (await v.setCharacter(config)) {
          setStats({ ...v.character.stats });
          setBuilt((n) => n + 1);
          setBusy(false);
          setError("");
        }
      } catch (e) {
        console.error(e);
        setError((e as Error).message);
        setBusy(false);
      }
    }, 70);
    return () => clearTimeout(timer);
  }, [config, ready]);

  useEffect(() => {
    if (ready) void viewer.current?.play(playback);
  }, [playback, ready]);

  useEffect(() => {
    viewer.current?.setOptions(options);
  }, [options, built]);

  const refreshSaved = useCallback(async () => {
    const res = await fetch("/api/characters");
    if (res.ok) setSaved(await res.json());
    else notify("Falha ao carregar a galeria");
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshSaved();
  }, [refreshSaved]);

  const update = useCallback<PanelProps["update"]>((patch) => setConfig((c) => (typeof patch === "function" ? patch(c) : { ...c, ...patch })), []);

  const save = async (asNew = false) => {
    const target = !asNew && savedId ? savedId : null;
    const res = await fetch(target ? `/api/characters/${target}` : "/api/characters", {
      method: target ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config, thumbnail: viewer.current?.thumbnail() }),
    });
    if (!res.ok) return notify("Não foi possível salvar");
    const row = (await res.json()) as SavedCharacter;
    setSavedId(row.id);
    notify(target ? "Alterações salvas" : "Personagem salvo na galeria");
    void refreshSaved();
  };

  const remove = async (id: number) => {
    const res = await fetch(`/api/characters/${id}`, { method: "DELETE" });
    if (!res.ok) return notify("Não foi possível excluir");
    if (id === savedId) setSavedId(null);
    void refreshSaved();
  };

  const randomize = () => {
    const r = () => Math.random();
    const pick = <T,>(list: T[]) => list[Math.floor(r() * list.length)];
    const male = r() > 0.5;
    setSavedId(null);
    setConfig((c) => ({
      ...defaultCharacter(), name: "Aventureiro aleatório", style: c.style, sex: male ? 1 : 0,
      age: 18 + Math.floor(r() * 45), weight: 0.3 + r() * 0.45, muscle: 0.3 + r() * 0.6, height: 0.25 + r() * 0.6,
      ethnicity: { african: r(), asian: r(), caucasian: r() },
      race: pick(Object.keys(RACES) as RaceId[]),
      details: Object.fromEntries(["head-round", "nose-scale-horiz", "eye-size", "chin-width", "mouth-scale-horiz", "cheek-bones"].map((k) => [k, r() * 1.2 - 0.6])),
      eyes: { color: pick(catalog?.eyeColors ?? ["brown"]) },
      hair: { ...c.hair, mode: "asset", asset: pick(male ? ["short01", "short02", "short03", "short04", "afro01"] : ["long01", "bob01", "bob02", "ponytail01", "braid01"]), color: pick(["#171210", "#4a2e1f", "#a5672f", "#d9b46a", "#7b2a8c"]) },
      outfit: { id: male ? `male_casualsuit0${1 + Math.floor(r() * 6)}` : pick(["female_casualsuit01", "female_casualsuit02", "female_sportsuit01", "female_elegantsuit01"]), color: "#ffffff", texture: "original" },
      shoes: { id: `shoes0${1 + Math.floor(r() * 6)}`, color: "#ffffff", texture: "original" },
    }));
  };

  const importJson = async (file: File | undefined) => {
    if (!file) return;
    try {
      setConfig(sanitizeCharacter(JSON.parse(await file.text())));
      setSavedId(null);
    } catch {
      notify("Arquivo JSON inválido");
    }
  };

  const panel = { config, update };
  const button = "rounded-lg border border-white/10 bg-slate-900/75 px-2.5 py-1.5 text-xs text-slate-200 backdrop-blur hover:border-violet-400";

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-[#12141c] text-slate-100">
      <header className="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2">
        <h1 className="mr-2 text-sm font-bold tracking-wide">⬢ Forja de Personagens</h1>
        <input value={config.name} onChange={(e) => update({ name: e.target.value })} aria-label="Nome do personagem" maxLength={80}
          className="w-48 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-sm outline-none focus:border-violet-400" />
        <div className="ml-auto flex flex-wrap gap-1.5">
          <button type="button" className={button} onClick={() => { setConfig(defaultCharacter()); setSavedId(null); }}>Novo</button>
          <button type="button" className={button} onClick={randomize}>Aleatório</button>
          <button type="button" className={`${button} !bg-violet-600`} onClick={() => save()}>{savedId ? "Salvar alterações" : "Salvar"}</button>
          {savedId && <button type="button" className={button} onClick={() => save(true)}>Salvar cópia</button>}
          <button type="button" className={button} disabled={busy}
            onClick={() => viewer.current?.exportGLB(config.name).then(() => notify("GLB exportado")).catch(() => notify("Falha ao exportar GLB"))}>Exportar GLB</button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <section className="relative h-[52dvh] min-h-0 md:h-auto md:flex-1">
          <div ref={mount} className="absolute inset-0" />
          <div className="pointer-events-none absolute left-3 top-3 space-y-0.5 text-[11px] text-slate-400">
            <div className="font-semibold text-slate-200">{RACES[config.race].label} · {STYLES[config.style as StyleId].label}</div>
            <div>{(stats.height * (1 + (RACES[config.race].scale - 1) * config.raceStrength)).toFixed(2)} m · {(stats.triangles / 1000).toFixed(1)}k triângulos · {fps} FPS</div>
            <div>52 ossos mixamorig · {options.dqs ? "dual quaternion" : "linear blend"}</div>
          </div>
          <div className="absolute right-3 top-3 flex flex-col gap-1.5">
            {([["full", "Corpo"], ["face", "Rosto"], ["side", "Perfil"], ["back", "Costas"]] as const).map(([id, label]) => (
              <button key={id} type="button" className={button} onClick={() => viewer.current?.view(id)}>{label}</button>
            ))}
          </div>
          <div className="absolute bottom-3 left-3 flex flex-wrap gap-1.5">
            {([["silhouette", "Silhueta"], ["wireframe", "Malha"], ["dqs", "Dual quat"], ["correctives", "Correctives"]] as const).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={options[k]} className={`${button} ${options[k] ? "!border-violet-400 !bg-violet-500/30" : ""}`}
                onClick={() => setOptions((o) => ({ ...o, [k]: !o[k] }))}>{label}</button>
            ))}
          </div>
          {busy && <div className="pointer-events-none absolute bottom-14 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/90 px-4 py-1.5 text-xs">Modelando…</div>}
          {error && <div role="alert" className="absolute left-1/2 top-1/2 -translate-x-1/2 rounded-lg bg-red-950 px-4 py-3 text-sm">{error}</div>}
          {toast && <div role="status" className="absolute bottom-3 right-3 rounded-lg bg-emerald-900 px-4 py-2 text-xs">{toast}</div>}
        </section>

        <aside className="flex min-h-0 flex-1 flex-col border-t border-white/10 bg-[#171a24] md:w-[360px] md:flex-none md:border-l md:border-t-0">
          <nav className="flex overflow-x-auto border-b border-white/10" role="tablist">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                className={`flex-auto whitespace-nowrap border-b-2 px-1.5 py-2.5 text-[11px] ${tab === id ? "border-violet-400 text-white" : "border-transparent text-slate-400 hover:text-white"}`}>
                {label}
              </button>
            ))}
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
            {tab === "body" && <BodyPanel {...panel} />}
            {tab === "face" && <FacePanel {...panel} stats={stats} catalog={catalog} />}
            {tab === "style" && <StylePanel {...panel} catalog={catalog} />}
            {tab === "race" && <RacePanel {...panel} />}
            {tab === "wear" && <WardrobePanel {...panel} catalog={catalog} />}
            {tab === "anim" && <AnimationPanel playback={playback} setPlayback={(p) => setPlayback((old) => ({ ...old, ...p }))} status={status} live={live} />}
            {tab === "saved" && (
              <div className="pt-3">
                {saved.length === 0 && <p className="text-xs text-slate-500">Nenhum personagem salvo ainda. Use “Salvar” no topo.</p>}
                <div className="grid grid-cols-2 gap-2">
                  {saved.map((s) => (
                    <div key={s.id} className={`overflow-hidden rounded-lg border ${s.id === savedId ? "border-violet-400" : "border-white/10"}`}>
                      <button type="button" className="block w-full text-left" onClick={() => { setConfig(sanitizeCharacter(s.config)); setSavedId(s.id); }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {s.thumbnail && <img src={s.thumbnail} alt={s.name} className="aspect-[4/5] w-full object-cover" />}
                        <span className="block truncate px-2 py-1 text-xs">{s.name}</span>
                      </button>
                      <button type="button" className="px-2 pb-1.5 text-[11px] text-red-300" onClick={() => remove(s.id)}>Excluir</button>
                    </div>
                  ))}
                </div>
                <label className="mt-4 block text-xs text-slate-400">Importar definição (.json)
                  <input type="file" accept="application/json" className="mt-1 block w-full text-[11px]" onChange={(e) => importJson(e.target.files?.[0])} />
                </label>
                <button type="button" className="mt-2 text-xs text-slate-300 underline"
                  onClick={() => {
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(new Blob([JSON.stringify(config, null, 2)], { type: "application/json" }));
                    a.download = "personagem.json";
                    a.click();
                  }}>Exportar definição atual (.json)</button>
              </div>
            )}
          </div>
          <footer className="border-t border-white/10 px-4 py-1.5 text-[10px] text-slate-500">Assets MakeHuman/MPFB2 (CC0) · animação motion-bricks.cpp (Apache-2.0)</footer>
        </aside>
      </div>
    </main>
  );
}
