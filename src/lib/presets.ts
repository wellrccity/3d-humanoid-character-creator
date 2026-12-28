/** Art styles, race presets, visual-story presets and UI slider groups. */
import type { CharacterConfig, RaceId, StyleId } from "./character";

export interface Deform {
  head?: number; eyes?: number; hands?: number; feet?: number;
  legs?: number; broad?: number; earTip?: number; muzzle?: number; limbs?: number;
}

export interface StylePreset {
  label: string;
  details: Record<string, number>;
  deform: Deform;
  outline: number;
  squash: number;
  description: string;
}

export const STYLES: Record<StyleId, StylePreset> = {
  realistic: { label: "Realista", details: {}, deform: {}, outline: 0, squash: 0, description: "Anatomia precisa, pele PBR em camadas" },
  anime: {
    label: "Anime",
    description: "Cabeça e olhos grandes, cel-shading e contorno",
    details: {
      "eye-size": 1, "eye-open": 0.6, "nose-scale-horiz": -0.7, "nose-scale-vert": -0.5, "nose-width1": -0.5,
      "mouth-scale-horiz": -0.35, "mouth-upperlip-volume": -0.4, "mouth-lowerlip-volume": -0.3, "chin-width": -0.55,
      "chin-height": -0.35, "head-invertedtriangular": 0.45, "waist": -0.3, "shin-length": 0.35, "thigh-length": 0.2,
    },
    deform: { head: 1.17, eyes: 1.62, hands: 0.93, feet: 0.92 },
    outline: 0.0022,
    squash: 0,
  },
  cartoon: {
    label: "Cartoon",
    description: "Silhuetas exageradas e squash & stretch",
    details: {
      "eye-size": 0.8, "nose-volume": 0.8, "nose-scale-horiz": 0.3, "head-round": 0.7, "mouth-scale-horiz": 0.5,
      "torso-vshape": 0.5, "waist": -0.2, "finger-length": -0.5, "ear-size": 0.5,
    },
    deform: { head: 1.34, eyes: 1.38, hands: 1.35, feet: 1.4, legs: 0.82 },
    outline: 0.004,
    squash: 1,
  },
};

export type PartId =
  | "horns" | "tusks" | "fangs" | "catEars" | "dogEars" | "rabbitEars" | "bearEars"
  | "catTail" | "dogTail" | "puffTail" | "bearTail" | "dragonTail" | "wings" | "claws" | "horse" | "snake";

export interface RacePreset {
  label: string;
  group: "Clássicas" | "Antropomórficas" | "Fantásticas";
  details: Record<string, number>;
  deform: Deform;
  scale: number;
  skinTint: string | null;
  surface: "skin" | "fur" | "scales";
  furColor?: string;
  furPattern?: "stripes" | "spots" | "plain";
  eyeGlow?: string;
  parts: PartId[];
  hideHumanEars?: boolean;
}

const race = (p: Partial<RacePreset> & Pick<RacePreset, "label" | "group">): RacePreset => ({
  details: {}, deform: {}, scale: 1, skinTint: null, surface: "skin", parts: [], ...p,
});

export const RACES: Record<RaceId, RacePreset> = {
  human: race({ label: "Humano", group: "Clássicas" }),
  elf: race({ label: "Elfo", group: "Clássicas", scale: 1.03, deform: { earTip: 1 }, details: { "ear-pointed": 1, "cheek-bones": 0.6, "chin-width": -0.3, "eye-epicanthus": 0.3, "brow-angle": 0.5, "waist": -0.3, "nose-width1": -0.3 } }),
  dwarf: race({ label: "Anão", group: "Clássicas", scale: 0.86, deform: { legs: 0.68, broad: 1.22, head: 1.08, hands: 1.15, feet: 1.12 }, details: { "nose-volume": 0.7, "brow-ridge": 0.6, "belly": 0.2, "upperarm-muscle": 0.6, "forearm-muscle": 0.6, "neck-scale-horiz": 0.6 } }),
  orc: race({ label: "Orc", group: "Clássicas", scale: 1.1, skinTint: "#6f8f45", deform: { broad: 1.14, earTip: 0.5, hands: 1.12 }, parts: ["tusks"], details: { "chin-prognathism": 0.9, "chin-width": 0.9, "brow-ridge": 1, "nose-width2": 0.9, "nose-flaring": 0.8, "forehead-slope": -0.7, "dorsi": 0.8, "pectoral": 0.8, "neck-scale-horiz": 0.9, "ear-pointed": 0.7 } }),
  goblin: race({ label: "Goblin", group: "Clássicas", scale: 0.68, skinTint: "#85a83f", deform: { head: 1.2, earTip: 2.2, legs: 0.85, hands: 1.25, feet: 1.25 }, parts: ["fangs"], details: { "ear-size": 1, "ear-pointed": 1, "ear-wing": 1, "nose-scale-depth": 1, "nose-point": -0.6, "chin-width": -0.5, "eye-size": 0.6, "mouth-scale-horiz": 0.9 } }),
  feline: race({ label: "Felino", group: "Antropomórficas", surface: "fur", furColor: "#c98a45", furPattern: "stripes", deform: { muzzle: 0.55 }, parts: ["catEars", "catTail", "claws"], hideHumanEars: true, details: { "eye-size": 0.5, "nose-width1": 0.5, "nose-scale-vert": -0.5, "mouth-upperlip-volume": -0.6, "eye-eyefold": 0.4 } }),
  canine: race({ label: "Canino", group: "Antropomórficas", surface: "fur", furColor: "#8f6a48", furPattern: "plain", deform: { muzzle: 1.25 }, parts: ["dogEars", "dogTail", "claws"], hideHumanEars: true, details: { "nose-width2": 0.6, "brow-ridge": 0.3 } }),
  rabbit: race({ label: "Coelho", group: "Antropomórficas", surface: "fur", furColor: "#d9d3c8", furPattern: "plain", deform: { muzzle: 0.45, feet: 1.3 }, parts: ["rabbitEars", "puffTail"], hideHumanEars: true, details: { "eye-size": 0.8, "nose-scale-horiz": -0.4, "cheek-volume": 0.8 } }),
  bear: race({ label: "Urso", group: "Antropomórficas", scale: 1.08, surface: "fur", furColor: "#5b3c28", furPattern: "plain", deform: { muzzle: 0.8, broad: 1.18, hands: 1.2, feet: 1.2 }, parts: ["bearEars", "bearTail", "claws"], hideHumanEars: true, details: { "belly": 0.35, "neck-scale-horiz": 1, "nose-width3": 0.8 } }),
  dragon: race({ label: "Dragão", group: "Fantásticas", scale: 1.08, skinTint: "#9c3b30", surface: "scales", eyeGlow: "#ffb000", deform: { muzzle: 0.9 }, parts: ["horns", "wings", "dragonTail", "claws"], hideHumanEars: true, details: { "brow-ridge": 1, "nose-flaring": 1, "chin-prominent": 0.6, "pectoral": 0.6 } }),
  centaur: race({ label: "Centauro", group: "Fantásticas", parts: ["horse"], details: { "torso-vshape": 0.3, "dorsi": 0.4, "ear-pointed": 0.4 } }),
  naga: race({ label: "Naga", group: "Fantásticas", skinTint: "#86b59a", surface: "scales", eyeGlow: "#d8ff3a", deform: { earTip: 0.6 }, parts: ["snake", "fangs"], details: { "eye-eyefold": -0.3, "nose-scale-depth": -0.6, "ear-pointed": 0.6, "waist": -0.4 } }),
  undead: race({ label: "Morto-vivo", group: "Fantásticas", skinTint: "#8f9a86", eyeGlow: "#7fffd4", details: { "cheek-volume": -1, "cheek-bones": 1, "eye-depth": -0.8, "eye-bag": 0.8, "nose-volume": -0.6, "head-fat": -1, "abs-tone": -0.4, "upperarm-muscle": -1, "forearm-muscle": -1, "thigh-muscle": -0.8 } }),
  vampire: race({ label: "Vampiro", group: "Fantásticas", skinTint: "#d9d2d8", eyeGlow: "#ff1f3d", deform: { earTip: 0.35 }, parts: ["fangs"], details: { "cheek-bones": 0.7, "brow-angle": 0.6, "chin-width": -0.25, "cheek-volume": -0.4 } }),
  lycan: race({ label: "Licantropo", group: "Fantásticas", scale: 1.12, surface: "fur", furColor: "#4b4642", furPattern: "plain", eyeGlow: "#ffcc22", deform: { muzzle: 1.35, broad: 1.15, hands: 1.35, feet: 1.3, limbs: 1.08 }, parts: ["dogEars", "dogTail", "claws", "fangs"], hideHumanEars: true, details: { "brow-ridge": 1, "dorsi": 1, "pectoral": 1, "upperarm-muscle": 1, "waist": -0.3 } }),
};

export const RACE_SURFACE_DEFAULTS = (id: RaceId) => RACES[id];

export interface StoryPreset {
  label: string;
  description: string;
  apply: (c: CharacterConfig) => CharacterConfig;
}

export const STORIES: Record<string, StoryPreset> = {
  veteran: {
    label: "Guerreiro veterano",
    description: "Cicatrizes, armadura amassada e postura rígida",
    apply: (c) => ({
      ...c, story: "veteran", age: 48, muscle: 0.85, weight: 0.55, posture: 0.8,
      skin: { ...c.skin, scars: 1, wrinkles: 0.7, dryness: 0.3 },
      details: { ...c.details, "brow-ridge": 0.5, "chin-width": 0.3, "cheek-volume": -0.3 },
      armor: { chest: true, pauldrons: true, bracers: true, greaves: true, color: "#777d84" },
      outfit: { id: c.sex > 0.5 ? "male_casualsuit04" : "female_casualsuit02", color: "#8a7b6a", texture: "linen" },
      cape: { on: true, color: "#5d1a1f" },
      detailing: { enabled: true, dirt: 0.6, wear: 0.85, grunge: 0.7, scale: 0.5 },
    }),
  },
  nomad: {
    label: "Nômade do deserto",
    description: "Tecidos gastos, pele ressecada pelo sol",
    apply: (c) => ({
      ...c, story: "nomad", age: 34, muscle: 0.45, weight: 0.3, posture: -0.15,
      ethnicity: { african: 0.45, asian: 0.1, caucasian: 0.45 },
      skin: { ...c.skin, dryness: 1, wrinkles: 0.5, oil: 0.1, scars: 0.15, tint: null },
      armor: { ...c.armor, chest: false, pauldrons: false, greaves: false, bracers: true, color: "#6b4a2b" },
      outfit: { id: c.sex > 0.5 ? "male_casualsuit05" : "female_casualsuit01", color: "#c9a873", texture: "linen" },
      cape: { on: true, color: "#b08a55" },
      skirt: { on: true, color: "#9a7446", length: 0.55 },
      detailing: { enabled: true, dirt: 0.75, wear: 0.6, grunge: 0.8, scale: 0.6 },
    }),
  },
  noble: {
    label: "Nobre da corte",
    description: "Tecidos impecáveis, pele cuidada, porte ereto",
    apply: (c) => ({
      ...c, story: "noble", posture: 0.6, age: 29,
      skin: { ...c.skin, scars: 0, wrinkles: 0.05, dryness: 0, oil: 0.3, pores: 0.25 },
      armor: { ...c.armor, chest: false, pauldrons: false, bracers: false, greaves: false },
      outfit: { id: c.sex > 0.5 ? "male_elegantsuit01" : "female_elegantsuit01", color: "#ffffff", texture: "original" },
      cape: { on: true, color: "#2a2660" },
      skirt: { ...c.skirt, on: false },
      detailing: { enabled: false, dirt: 0, wear: 0, grunge: 0, scale: 0.5 },
    }),
  },
  ranger: {
    label: "Batedor da floresta",
    description: "Couro marcado, capa verde, musculatura seca",
    apply: (c) => ({
      ...c, story: "ranger", muscle: 0.65, weight: 0.4, posture: -0.25,
      skin: { ...c.skin, scars: 0.35, dryness: 0.4 },
      armor: { chest: true, pauldrons: false, bracers: true, greaves: true, color: "#5a3b22" },
      outfit: { id: "male_casualsuit03", color: "#6d7b52", texture: "linen" },
      cape: { on: true, color: "#2f4a2c" },
      detailing: { enabled: true, dirt: 0.45, wear: 0.45, grunge: 0.5, scale: 0.5 },
    }),
  },
  scholar: {
    label: "Erudito idoso",
    description: "Rugas, costas curvadas, vestes longas",
    apply: (c) => ({
      ...c, story: "scholar", age: 72, muscle: 0.25, weight: 0.4, posture: -0.85, beard: c.sex > 0.5 ? 0.9 : 0,
      skin: { ...c.skin, wrinkles: 1, dryness: 0.5, scars: 0 },
      hair: { ...c.hair, color: "#c9c6c0" },
      armor: { ...c.armor, chest: false, pauldrons: false, bracers: false, greaves: false },
      skirt: { on: true, color: "#3d2f4f", length: 0.9 },
      cape: { on: false, color: c.cape.color },
      detailing: { enabled: true, dirt: 0.25, wear: 0.4, grunge: 0.4, scale: 0.5 },
    }),
  },
};

/** UI slider groups ordered by the sculpting hierarchy: big forms → medium forms → fine detail. */
export const BODY_GROUPS: { level: string; title: string; sliders: [string, string][] }[] = [
  { level: "2", title: "Tronco", sliders: [["shoulders", "Largura dos ombros"], ["torso-vshape", "Torso em V"], ["torso-width", "Largura do torso"], ["torso-depth", "Profundidade"], ["torso-height", "Altura do torso"], ["waist", "Cintura"], ["hips-width", "Quadril"], ["hips-depth", "Profundidade do quadril"], ["buttocks", "Glúteos"], ["belly", "Barriga"]] },
  { level: "2", title: "Membros", sliders: [["upperarm-length", "Braço (comprimento)"], ["forearm-length", "Antebraço (comprimento)"], ["thigh-length", "Coxa (comprimento)"], ["shin-length", "Canela (comprimento)"], ["upperarm-muscle", "Bíceps"], ["forearm-muscle", "Músculo do antebraço"], ["thigh-muscle", "Músculo da coxa"], ["calf-muscle", "Panturrilha"], ["hand-size", "Mãos"], ["foot-size", "Pés"]] },
  { level: "3", title: "Definição", sliders: [["pectoral", "Peitoral"], ["dorsi", "Dorsais"], ["abs-tone", "Tônus abdominal"], ["finger-length", "Dedos"], ["neck-scale-horiz", "Espessura do pescoço"], ["neck-scale-vert", "Comprimento do pescoço"]] },
];

export const FACE_GROUPS: { level: string; title: string; sliders: [string, string][] }[] = [
  { level: "1", title: "Formato da cabeça", sliders: [["head-oval", "Oval"], ["head-round", "Redonda"], ["head-square", "Quadrada"], ["head-triangular", "Triangular"], ["head-invertedtriangular", "Coração"], ["head-diamond", "Diamante"], ["head-scale-horiz", "Largura"], ["head-scale-vert", "Altura"], ["head-scale-depth", "Profundidade"], ["head-fat", "Gordura facial"]] },
  { level: "2", title: "Testa e sobrancelhas", sliders: [["forehead-height", "Altura da testa"], ["forehead-slope", "Inclinação"], ["forehead-temple", "Têmporas"], ["brow-ridge", "Crista superciliar"], ["brow-height", "Altura da sobrancelha"], ["brow-angle", "Ângulo"]] },
  { level: "2", title: "Olhos", sliders: [["eye-size", "Tamanho"], ["eye-spacing", "Distância entre olhos"], ["eye-height", "Altura"], ["eye-depth", "Recesso da órbita"], ["eye-open", "Abertura"], ["eye-epicanthus", "Epicanto"], ["eye-eyefold", "Dobra da pálpebra"], ["eye-bag", "Bolsas"]] },
  { level: "2", title: "Nariz", sliders: [["nose-scale-horiz", "Largura"], ["nose-scale-vert", "Altura"], ["nose-scale-depth", "Projeção"], ["nose-width1", "Ponte nasal"], ["nose-width3", "Base"], ["nose-hump", "Giba"], ["nose-curve", "Curvatura"], ["nose-point", "Ponta"], ["nose-flaring", "Narinas"], ["nose-height", "Posição vertical"]] },
  { level: "2", title: "Boca e queixo", sliders: [["mouth-scale-horiz", "Largura da boca"], ["mouth-height", "Posição"], ["mouth-upperlip-volume", "Lábio superior"], ["mouth-lowerlip-volume", "Lábio inferior"], ["mouth-corners", "Cantos"], ["mouth-cupidsbow", "Arco do cupido"], ["chin-width", "Largura do queixo"], ["chin-height", "Altura do queixo"], ["chin-prominent", "Proeminência"], ["chin-bones", "Ângulo da mandíbula"], ["chin-cleft", "Covinha"]] },
  { level: "3", title: "Bochechas e orelhas", sliders: [["cheek-bones", "Maçãs do rosto"], ["cheek-volume", "Volume das bochechas"], ["ear-size", "Tamanho da orelha"], ["ear-height", "Altura da orelha"], ["ear-pointed", "Ponta élfica"], ["ear-wing", "Orelha de abano"], ["ear-lobe", "Lóbulo"]] },
];

export const EXPRESSION_LABELS: [string, string][] = [
  ["smile", "Sorriso"], ["frown", "Tristeza"], ["mouthOpen", "Boca aberta"], ["pucker", "Bico"], ["blink", "Olhos fechados"],
  ["eyesWide", "Olhos arregalados"], ["browUp", "Sobrancelhas erguidas"], ["browDown", "Sobrancelhas franzidas"], ["browSad", "Preocupação"], ["sneer", "Desdém"],
];
