"use client";

import { useState } from "react";
import type { CharacterConfig, Garment, RaceId, StyleId } from "@/lib/character";
import { ACTIONS, parseCommand } from "@/lib/motion";
import { BODY_GROUPS, EXPRESSION_LABELS, FACE_GROUPS, RACES, STORIES, STYLES } from "@/lib/presets";
import type { Catalog, CatalogItem } from "@/three/assets";
import type { Measurements } from "@/three/character";
import type { MotionStatus, Playback } from "@/three/viewer";
import { Chips, ColorPick, Section, Slider, Toggle } from "./ui";

export interface PanelProps {
  config: CharacterConfig;
  update: (patch: Partial<CharacterConfig> | ((c: CharacterConfig) => CharacterConfig)) => void;
}

const setDetail = (update: PanelProps["update"], id: string, v: number) => update((c) => ({ ...c, details: { ...c.details, [id]: v } }));

function DetailSliders({ config, update, groups }: PanelProps & { groups: typeof BODY_GROUPS }) {
  return (
    <>
      {groups.map((g, i) => (
        <Section key={g.title} title={g.title} badge={g.level} open={i === 0}>
          {g.sliders.map(([id, label]) => (
            <Slider key={id} label={label} min={-1} max={1} value={config.details[id] ?? 0} onChange={(v) => setDetail(update, id, v)} />
          ))}
        </Section>
      ))}
    </>
  );
}

export function BodyPanel({ config, update }: PanelProps) {
  const eth = (key: keyof CharacterConfig["ethnicity"], v: number) => update((c) => ({ ...c, ethnicity: { ...c.ethnicity, [key]: v } }));
  return (
    <>
      <p className="py-2 text-xs text-slate-500">Trabalhe na ordem: <b>1</b> grandes formas → <b>2</b> formas médias → <b>3</b> detalhe. Duplo clique zera um ajuste.</p>
      <Section title="Silhueta (blocking)" badge="1">
        <Chips columns={2} value={config.sex < 0.5 ? "f" : "m"} options={[["f", "Feminino"], ["m", "Masculino"]]}
          onChange={(v) => update((c) => ({
            ...c, sex: v === "m" ? 1 : 0,
            outfit: c.outfit && /male_/.test(c.outfit.id) ? { ...c.outfit, id: v === "m" ? "male_casualsuit01" : "female_casualsuit01" } : c.outfit,
            hair: { ...c.hair, asset: v === "m" ? "short02" : "long01" },
          }))} />
        <Slider label="Sexo (interpolação contínua)" value={config.sex} onChange={(sex) => update({ sex })} />
        <Slider label="Idade" min={8} max={80} step={1} value={config.age} format={(v) => `${v} anos`} onChange={(age) => update({ age })} />
        <Slider label="Altura" value={config.height} onChange={(height) => update({ height })} />
        <Slider label="Peso" value={config.weight} onChange={(weight) => update({ weight })} />
        <Slider label="Musculatura" value={config.muscle} onChange={(muscle) => update({ muscle })} />
        <Slider label="Proporções (incomum → ideal)" value={config.proportions} onChange={(proportions) => update({ proportions })} />
        {config.sex < 0.5 && <Slider label="Busto" value={config.cup} onChange={(cup) => update({ cup })} />}
      </Section>
      <Section title="Ascendência" badge="1" open={false}>
        <Slider label="Africana" value={config.ethnicity.african} onChange={(v) => eth("african", v)} />
        <Slider label="Asiática" value={config.ethnicity.asian} onChange={(v) => eth("asian", v)} />
        <Slider label="Europeia" value={config.ethnicity.caucasian} onChange={(v) => eth("caucasian", v)} />
      </Section>
      <DetailSliders config={config} update={update} groups={BODY_GROUPS} />
      <button type="button" className="mt-3 text-xs text-slate-400 underline" onClick={() => update({ details: {} })}>Zerar ajustes finos</button>
    </>
  );
}

export function FacePanel({ config, update, stats, catalog }: PanelProps & { stats: Measurements; catalog: Catalog | null }) {
  const harmonize = () => {
    update((c) => {
      const d = { ...c.details };
      const nudge = (id: string, delta: number) => (d[id] = Math.max(-1, Math.min(1, (d[id] ?? 0) + delta)));
      if (stats.noseToEye) nudge("nose-scale-horiz", (1 - stats.noseToEye) * 0.8);
      if (stats.lipRatio && stats.lipRatio < 1.2) nudge("mouth-lowerlip-volume", 0.25);
      nudge("ear-height", Math.max(-0.5, Math.min(0.5, -stats.earAlignment * 0.3)));
      if ((d["eye-depth"] ?? 0) > -0.1) nudge("eye-depth", -0.15);
      if ((d["brow-ridge"] ?? 0) < 0.1) nudge("brow-ridge", 0.1);
      return { ...c, details: d };
    });
  };
  const measure = (label: string, value: string, ok: boolean) => (
    <div className="flex justify-between py-0.5 text-xs"><span className="text-slate-400">{label}</span><span className={ok ? "text-emerald-300" : "text-amber-300"}>{value}</span></div>
  );
  return (
    <>
      <Section title="Referências anatômicas">
        {measure("Nariz ÷ distância interocular (≈1,0)", stats.noseToEye.toFixed(2), Math.abs(stats.noseToEye - 1) < 0.2)}
        {measure("Extensão lábio inf. ÷ sup.", stats.lipRatio.toFixed(2), stats.lipRatio >= 1)}
        {measure("Orelha vs. eixo sobrancelha–nariz", `${stats.earAlignment >= 0 ? "+" : ""}${stats.earAlignment.toFixed(1)} cm`, Math.abs(stats.earAlignment) < 1.2)}
        {measure("Altura em cabeças", stats.heads.toFixed(1), stats.heads > 6.5)}
        <p className="py-1 text-[11px] text-slate-500">Medidas aproximadas, obtidas da malha atual.</p>
        <button type="button" onClick={harmonize} className="mt-1 w-full rounded-lg bg-white/10 py-1.5 text-xs hover:bg-white/15">Harmonizar proporções</button>
      </Section>
      <DetailSliders config={config} update={update} groups={FACE_GROUPS} />
      <Section title="Expressões (blend shapes)" open={false}>
        {EXPRESSION_LABELS.map(([id, label]) => (
          <Slider key={id} label={label} value={config.expressions[id] ?? 0} onChange={(v) => update((c) => ({ ...c, expressions: { ...c.expressions, [id]: v } }))} />
        ))}
      </Section>
      <Section title="Olhos e sobrancelhas" open={false}>
        <Chips columns={3} value={config.eyes.color} options={(catalog?.eyeColors ?? []).map((c) => [c, EYE_NAMES[c] ?? c])} onChange={(color) => update({ eyes: { color } })} />
        <Chips columns={3} value={config.eyebrows} options={[["none", "Nenhuma"], ...(catalog?.items.filter((i) => i.category === "eyebrows").map((i) => [i.id, i.label] as [string, string]) ?? [])]} onChange={(eyebrows) => update({ eyebrows })} />
      </Section>
    </>
  );
}

const EYE_NAMES: Record<string, string> = { blue: "Azul", bluegreen: "Azul-verde", brown: "Castanho", brownlight: "Mel", deepblue: "Azul escuro", green: "Verde", grey: "Cinza", ice: "Gelo", lightblue: "Azul claro" };

export function StylePanel({ config, update, catalog }: PanelProps & { catalog: Catalog | null }) {
  const skin = (patch: Partial<CharacterConfig["skin"]>) => update((c) => ({ ...c, skin: { ...c.skin, ...patch } }));
  const det = (patch: Partial<CharacterConfig["detailing"]>) => update((c) => ({ ...c, detailing: { ...c.detailing, ...patch } }));
  return (
    <>
      <Section title="Estilo artístico">
        <Chips<StyleId> value={config.style} options={Object.entries(STYLES).map(([id, s]) => [id as StyleId, s.label])} onChange={(style) => update({ style })} />
        <p className="text-[11px] text-slate-500">{STYLES[config.style].description}</p>
      </Section>
      <Section title="História visual">
        <div className="space-y-1.5">
          {Object.entries(STORIES).map(([id, s]) => (
            <button key={id} type="button" onClick={() => update(s.apply)}
              className={`w-full rounded-lg border p-2 text-left ${config.story === id ? "border-violet-400 bg-violet-500/20" : "border-white/10 bg-white/5 hover:border-white/30"}`}>
              <span className="block text-xs font-semibold">{s.label}</span>
              <span className="block text-[11px] text-slate-400">{s.description}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Pele PBR em camadas">
        <label className="block py-1 text-xs text-slate-300">Textura base
          <select className="mt-1 w-full rounded bg-slate-800 p-1.5" value={config.skin.texture} onChange={(e) => skin({ texture: e.target.value })}>
            <option value="auto">Automática (idade, ascendência, sexo)</option>
            {catalog?.skins.map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
          </select>
        </label>
        <ColorPick label="Tonalidade" value={config.skin.tint ?? "#c99a7e"} swatches={["#8d5a3c", "#c98f6b", "#e8c0a4", "#6f8f45", "#7a8fbf", "#9c3b30"]} onChange={(tint) => skin({ tint })} />
        {config.skin.tint && <button type="button" className="text-[11px] text-slate-400 underline" onClick={() => skin({ tint: null })}>Usar cor original</button>}
        <Slider label="Meso · poros (normal)" value={config.skin.pores} onChange={(pores) => skin({ pores })} />
        <Slider label="Meso · rugas finas (normal)" value={config.skin.wrinkles} onChange={(wrinkles) => skin({ wrinkles })} />
        <Slider label="Micro · ruído tileável" value={config.skin.micro} onChange={(micro) => skin({ micro })} />
        <Slider label="Baixa freq. · oleosidade (gloss)" value={config.skin.oil} onChange={(oil) => skin({ oil })} />
        <Slider label="Ressecamento" value={config.skin.dryness} onChange={(dryness) => skin({ dryness })} />
        <Slider label="Cicatrizes" value={config.skin.scars} onChange={(scars) => skin({ scars })} />
        {config.style !== "realistic" && <p className="text-[11px] text-amber-300/80">Relevo e brilho atuam apenas no estilo Realista.</p>}
      </Section>
      <Section title="Detalhamento procedural (curvatura + AO)">
        <Toggle label="Ativar em roupas e armaduras" value={config.detailing.enabled} onChange={(enabled) => det({ enabled })} />
        <Slider label="Sujeira nas cavidades" value={config.detailing.dirt} onChange={(dirt) => det({ dirt })} />
        <Slider label="Desgaste nas bordas" value={config.detailing.wear} onChange={(wear) => det({ wear })} />
        <Slider label="Contraste do grunge" value={config.detailing.grunge} onChange={(grunge) => det({ grunge })} />
        <Slider label="Tiling do grunge" value={config.detailing.scale} onChange={(scale) => det({ scale })} />
      </Section>
      <Section title="Postura">
        <Slider label="Curvada ← → rígida" min={-1} max={1} value={config.posture} onChange={(posture) => update({ posture })} />
      </Section>
    </>
  );
}

export function RacePanel({ config, update }: PanelProps) {
  return (
    <>
      {(["Clássicas", "Antropomórficas", "Fantásticas"] as const).map((group) => (
        <Section key={group} title={group}>
          <Chips<RaceId> value={config.race}
            options={Object.entries(RACES).filter(([, r]) => r.group === group).map(([id, r]) => [id as RaceId, r.label])}
            onChange={(race) => update({ race, skin: { ...config.skin, tint: null } })} />
        </Section>
      ))}
      <Section title="Intensidade">
        <Slider label="Força dos traços raciais" value={config.raceStrength} onChange={(raceStrength) => update({ raceStrength })} />
        <p className="text-[11px] text-slate-500">A cor da pelagem, pele ou escamas pode ser trocada em Estilo → Tonalidade.</p>
      </Section>
    </>
  );
}

const TEXTURES: [Garment["texture"], string][] = [["original", "Original"], ["flat", "Lisa"], ["linen", "Linho"], ["leather", "Couro"], ["metal", "Metal"]];

export function WardrobePanel({ config, update, catalog }: PanelProps & { catalog: Catalog | null }) {
  const [tab, setTab] = useState<"outfit" | "shoes" | "hat" | "extra" | "hair">("outfit");
  const hair = (patch: Partial<CharacterConfig["hair"]>) => update((c) => ({ ...c, hair: { ...c.hair, ...patch } }));
  const items = (category: CatalogItem["category"]) => catalog?.items.filter((i) => i.category === category) ?? [];
  const slot = tab === "outfit" || tab === "shoes" || tab === "hat" ? tab : null;
  const current = slot ? config[slot] : null;
  const grid = (list: CatalogItem[], selected: string | undefined, pick: (id: string) => void) => (
    <div className="grid grid-cols-3 gap-1.5">
      {list.map((i) => (
        <button key={i.id} type="button" onClick={() => pick(i.id)} aria-pressed={selected === i.id}
          className={`overflow-hidden rounded-lg border text-[11px] ${selected === i.id ? "border-violet-400 bg-violet-500/25" : "border-white/10 bg-white/5 hover:border-white/30"}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {i.textures.map && <img src={`/assets/textures/${i.textures.map}`} alt="" loading="lazy" className="h-12 w-full bg-slate-700 object-cover" />}
          <span className="block px-1 py-1 leading-tight">{i.label}</span>
        </button>
      ))}
    </div>
  );
  return (
    <>
      <div className="py-2">
        <Chips columns={5} value={tab} onChange={setTab} options={[["outfit", "Roupa"], ["shoes", "Calçado"], ["hat", "Chapéu"], ["hair", "Cabelo"], ["extra", "Extras"]]} />
      </div>
      {slot && (
        <>
          {grid(items(slot), current?.id, (id) => update({ [slot]: current?.id === id ? null : { id, color: current?.color ?? "#ffffff", texture: current?.texture ?? "original" } }))}
          <p className="py-2 text-[11px] text-slate-500">Clique para vestir; clique de novo para remover.</p>
          {current && (
            <>
              <ColorPick label="Cor" value={current.color} swatches={["#ffffff", "#8b2e3a", "#2f5d8c", "#3f6b45", "#2b2b30"]} onChange={(color) => update({ [slot]: { ...current, color } })} />
              <Chips columns={5} value={current.texture} options={TEXTURES} onChange={(texture) => update({ [slot]: { ...current, texture } })} />
            </>
          )}
        </>
      )}
      {tab === "hair" && (
        <>
          <Chips value={config.hair.mode} options={[["asset", "Modelos"], ["cards", "Procedural"], ["none", "Careca"]]} onChange={(mode) => hair({ mode })} />
          <ColorPick label="Cor" value={config.hair.color} swatches={["#171210", "#4a2e1f", "#a5672f", "#d9b46a", "#c9c6c0", "#7b2a8c"]} onChange={(color) => hair({ color })} />
          {config.hair.mode === "asset" && grid(items("hair"), config.hair.asset, (asset) => hair({ asset }))}
          {config.hair.mode === "cards" && (
            <>
              <Slider label="Densidade das guias" value={config.hair.density} onChange={(density) => hair({ density })} />
              <Slider label="Comprimento" value={config.hair.length} onChange={(length) => hair({ length })} />
              <Slider label="Curvatura" value={config.hair.curl} onChange={(curl) => hair({ curl })} />
              <Slider label="Largura da mecha" value={config.hair.width} onChange={(width) => hair({ width })} />
              <p className="text-[11px] text-slate-500">Hair cards gerados por guias, com molas amortecidas.</p>
            </>
          )}
          <Slider label="Barba (hair cards)" value={config.beard} onChange={(beard) => update({ beard })} />
        </>
      )}
      {tab === "extra" && (
        <>
          <Section title="Armadura conformada">
            {([["chest", "Peitoral"], ["pauldrons", "Ombreiras"], ["bracers", "Braçadeiras"], ["greaves", "Grevas"]] as const).map(([k, label]) => (
              <Toggle key={k} label={label} value={config.armor[k]} onChange={(v) => update((c) => ({ ...c, armor: { ...c.armor, [k]: v } }))} />
            ))}
            <ColorPick label="Metal / couro" value={config.armor.color} swatches={["#8d949c", "#b08d3e", "#3a3d45", "#6b4a2b"]} onChange={(color) => update((c) => ({ ...c, armor: { ...c.armor, color } }))} />
          </Section>
          <Section title="Capa (simulação de tecido)">
            <Toggle label="Vestir capa" value={config.cape.on} onChange={(on) => update((c) => ({ ...c, cape: { ...c.cape, on } }))} />
            <ColorPick label="Cor" value={config.cape.color} onChange={(color) => update((c) => ({ ...c, cape: { ...c.cape, color } }))} />
          </Section>
          <Section title="Saia / túnica (simulação)">
            <Toggle label="Vestir saia" value={config.skirt.on} onChange={(on) => update((c) => ({ ...c, skirt: { ...c.skirt, on } }))} />
            <Slider label="Comprimento" value={config.skirt.length} onChange={(length) => update((c) => ({ ...c, skirt: { ...c.skirt, length } }))} />
            <ColorPick label="Cor" value={config.skirt.color} onChange={(color) => update((c) => ({ ...c, skirt: { ...c.skirt, color } }))} />
          </Section>
        </>
      )}
    </>
  );
}

export function AnimationPanel({ playback, setPlayback, status, live }: {
  playback: Playback; setPlayback: (p: Partial<Playback>) => void; status: MotionStatus; live: boolean;
}) {
  const [text, setText] = useState("");
  const [feedback, setFeedback] = useState("");
  const run = () => {
    const command = parseCommand(text);
    if (!command) return setFeedback("Não entendi. Tente “personagem acenando” ou “correr rápido”.");
    setPlayback({ action: command.action, wave: command.wave, speed: command.speed });
    setFeedback(`→ ${ACTIONS[command.action].label}${command.wave ? " + acenar" : ""}${command.speed !== 1 ? ` · ${command.speed}×` : ""}`);
  };
  const procedural = !!ACTIONS[playback.action].procedural;
  return (
    <>
      <Section title="Comando por texto">
        <form onSubmit={(e) => { e.preventDefault(); run(); }} className="flex gap-1.5">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="personagem acenando" aria-label="Comando de animação"
            className="min-w-0 flex-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 text-xs outline-none focus:border-violet-400" />
          <button className="rounded-lg bg-violet-500 px-3 text-xs font-semibold text-white">Animar</button>
        </form>
        {feedback && <p className="pt-1 text-[11px] text-slate-400">{feedback}</p>}
      </Section>
      <Section title="Animações">
        <Chips value={playback.action} options={Object.entries(ACTIONS).map(([id, a]) => [id, a.label])} onChange={(action) => setPlayback({ action, wave: false })} />
        <Toggle label="Acenar junto" value={playback.wave} onChange={(wave) => setPlayback({ wave })} />
      </Section>
      <Section title="Parâmetros">
        <Slider label="Velocidade de reprodução" min={0.25} max={2} step={0.05} value={playback.speed} format={(v) => `${v.toFixed(2)}×`} onChange={(speed) => setPlayback({ speed })} />
        <Toggle label="Deslocamento pela cena (root motion)" value={playback.rootMotion} onChange={(rootMotion) => setPlayback({ rootMotion })} />
      </Section>
      <Section title="motion-bricks.cpp">
        <Toggle label={`Inferência ao vivo ${live ? "" : "(indisponível)"}`} value={playback.live && live} onChange={(v) => setPlayback({ live: v })} />
        {playback.live && live && !procedural && (
          <>
            <Slider label="Velocidade-alvo (0 = do estilo)" min={0} max={3.5} step={0.1} value={playback.targetSpeed} format={(v) => (v ? `${v.toFixed(1)} m/s` : "auto")} onChange={(targetSpeed) => setPlayback({ targetSpeed })} />
            <button type="button" onClick={() => setPlayback({ seed: playback.seed + 1 })} className="w-full rounded-lg bg-white/10 py-1.5 text-xs hover:bg-white/15">Gerar nova variação (semente {playback.seed})</button>
          </>
        )}
        <p className={`pt-2 text-[11px] ${status.source === "error" ? "text-red-300" : "text-slate-400"}`} role="status">{status.detail}</p>
      </Section>
    </>
  );
}
