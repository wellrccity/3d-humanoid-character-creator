#!/usr/bin/env python3
"""Convert CC0 MakeHuman / MPFB2 sources into the compact runtime format in public/assets.

Usage: build_assets.py <mpfb2/src/mpfb/data> <extracted makehuman_system_assets> <out dir>
Container format (.bin): u32 header length, JSON header, padding to 4, raw typed arrays.
"""
import gzip, json, os, struct, sys, glob
from array import array
from PIL import Image, ImageChops, ImageFilter

DATA, ASSETS, OUT = sys.argv[1:4]
os.makedirs(OUT + "/items", exist_ok=True)
os.makedirs(OUT + "/textures", exist_ok=True)


def pack(path, meta, arrays):
    header = dict(meta)
    header["arrays"] = {}
    blob = bytearray()
    for name, (code, values) in arrays.items():
        data = array(code, values).tobytes()
        header["arrays"][name] = {"type": code, "offset": len(blob), "length": len(values)}
        blob += data
        blob += b"\0" * (-len(blob) % 4)
    head = json.dumps(header, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<I", len(head)) + head + blob)


def read_obj(path):
    verts, uvs, faces, group = [], [], [], "body"
    for line in open(path):
        p = line.split()
        if not p:
            continue
        if p[0] == "v":
            verts.append(tuple(float(x) for x in p[1:4]))
        elif p[0] == "vt":
            uvs.append((float(p[1]), float(p[2])))
        elif p[0] == "g":
            group = p[1]
        elif p[0] == "f":
            corners = []
            for c in p[1:]:
                s = c.split("/")
                corners.append((int(s[0]) - 1, int(s[1]) - 1 if len(s) > 1 and s[1] else -1))
            faces.append((group, corners))
    return verts, uvs, faces


def render_mesh(uvs, faces):
    """Split vertices on UV seams; returns (source map, uv, triangle index)."""
    lookup, vmap, uv, index = {}, [], [], []
    for _, corners in faces:
        ids = []
        for v, t in corners:
            key = (v, t)
            if key not in lookup:
                lookup[key] = len(vmap)
                vmap.append(v)
                uv.extend(uvs[t] if t >= 0 else (0.0, 0.0))
            ids.append(lookup[key])
        for i in range(1, len(ids) - 1):
            index.extend((ids[0], ids[i], ids[i + 1]))
    return vmap, uv, index


# ---------------------------------------------------------------- base mesh + rig
verts, uvs, faces = read_obj(DATA + "/3dobjs/base.obj")
N = len(verts)
positions = [c * 0.1 for v in verts for c in v]  # decimetres -> metres

group_faces = {}
for g, c in faces:
    group_faces.setdefault(g, []).append((g, c))

arrays = {"positions": ("f", positions)}
keep = ["body", "helper-skirt", "helper-tights", "helper-upper-teeth", "helper-lower-teeth", "helper-tongue"]
for g in keep:
    vmap, uv, index = render_mesh(uvs, group_faces[g])
    arrays[g + ".map"] = ("H", vmap)
    arrays[g + ".uv"] = ("f", uv)
    arrays[g + ".index"] = ("H", index)

rig = json.load(open(DATA + "/rigs/standard/rig.mixamo.json"))
rig = rig.get("bones", rig)
cubes = {}
for g, c in faces:
    if g.startswith("joint"):
        cubes.setdefault(g, set()).update(v for v, _ in c)


def joint_indices(spec):
    s = spec["strategy"]
    if s == "CUBE":
        return sorted(cubes[spec["cube_name"]])
    if s == "VERTEX":
        return [spec["vertex_index"]]
    if s == "MEAN":
        return list(spec["vertex_indices"])
    raise ValueError(s)


order = []
def visit(name):
    if name in order:
        return
    parent = rig[name]["parent"]
    if parent:
        visit(parent)
    order.append(name)
for name in rig:
    visit(name)

bones = [{"name": n.replace("mixamorig:", ""),
          "parent": order.index(rig[n]["parent"]) if rig[n]["parent"] else -1,
          "head": joint_indices(rig[n]["head"]),
          "tail": joint_indices(rig[n]["tail"])} for n in order]

weights = json.load(open(DATA + "/rigs/standard/weights.mixamo.json"))["weights"]
per_vertex = [[] for _ in range(N)]
for bone, pairs in weights.items():
    if bone not in order:
        continue
    bi = order.index(bone)
    for v, w in pairs:
        if v < N and w > 0:
            per_vertex[v].append((w, bi))
skin_index, skin_weight = [], []
for infl in per_vertex:
    infl = sorted(infl, reverse=True)[:4] or [(1.0, 0)]
    total = sum(w for w, _ in infl)
    infl += [(0.0, 0)] * (4 - len(infl))
    skin_index.extend(b for _, b in infl)
    skin_weight.extend(w / total for w, _ in infl)
arrays["skinIndex"] = ("B", skin_index)
arrays["skinWeight"] = ("f", skin_weight)

ground = sorted(cubes["joint-ground"]) if "joint-ground" in cubes else []
eyes = {side: sorted({v for g, c in faces if g == f"helper-{side}-eye" for v, _ in c}) for side in ("l", "r")}
pack(OUT + "/body.bin", {"vertexCount": N, "bones": bones, "ground": ground, "eyes": eyes}, arrays)

# ---------------------------------------------------------------- morph targets
T = DATA + "/targets"
morphs = {}


def read_target(path):
    out = {}
    with gzip.open(path, "rt") as f:
        for line in f:
            p = line.split()
            if len(p) == 4 and p[0][0].isdigit():
                i = int(p[0])
                if i < N:
                    out[i] = (float(p[1]) * 0.1, float(p[2]) * 0.1, float(p[3]) * 0.1)
    return out


def add(name, paths):
    merged = {}
    for path in paths:
        if not os.path.exists(path):
            return False
        for i, d in read_target(path).items():
            a = merged.get(i, (0, 0, 0))
            merged[i] = (a[0] + d[0], a[1] + d[1], a[2] + d[2])
    morphs[name] = merged
    return True


M = T + "/macrodetails"
for gender in ("female", "male"):
    for age in ("child", "young", "old"):
        for race in ("african", "asian", "caucasian"):
            add(f"race/{race}-{gender}-{age}", [f"{M}/{race}-{gender}-{age}.target.gz"])
        for mu in ("minmuscle", "averagemuscle", "maxmuscle"):
            for we in ("minweight", "averageweight", "maxweight"):
                add(f"uni/{gender}-{age}-{mu}-{we}", [f"{M}/universal-{gender}-{age}-{mu}-{we}.target.gz"])
        for h in ("minheight", "maxheight"):
            add(f"height/{gender}-{age}-{h}", [f"{M}/height/{gender}-{age}-averagemuscle-averageweight-{h}.target.gz"])
        for p in ("idealproportions", "uncommonproportions"):
            add(f"prop/{gender}-{age}-{p}", [f"{M}/proportions/{gender}-{age}-averagemuscle-averageweight-{p}.target.gz"])
    for cup in ("mincup", "maxcup"):
        if gender == "female":
            add(f"cup/{cup}", [f"{T}/breast/female-young-averagemuscle-averageweight-{cup}-averagefirmness.target.gz"])

# Detail sliders: id -> (folder, negative suffix, positive suffix, mirrored l/r)
DETAIL = []


def detail(sid, folder, stem, neg="decr", pos="incr", mirrored=False):
    def paths(sfx):
        stems = [f"l-{stem}", f"r-{stem}"] if mirrored else [stem]
        return [f"{T}/{folder}/{s}{'-' if sfx else ''}{sfx}.target.gz" for s in stems]
    ok_pos = add(f"d/{sid}+", paths(pos))
    ok_neg = add(f"d/{sid}-", paths(neg)) if neg is not None else False
    if ok_pos:
        DETAIL.append(sid)
    else:
        print("missing target", sid, paths(pos)[0])


for shape in ("oval", "round", "square", "triangular", "invertedtriangular", "diamond", "rectangular"):
    detail(f"head-{shape}", "head", f"head-{shape}", None, "")
for stem in ("head-scale-horiz", "head-scale-vert", "head-scale-depth", "head-age", "head-fat"):
    detail(stem, "head", stem)
detail("forehead-height", "forehead", "forehead-scale-vert")
detail("forehead-slope", "forehead", "forehead-trans", "backward", "forward")
detail("forehead-temple", "forehead", "forehead-temple")
detail("brow-height", "eyebrows", "eyebrows-trans", "down", "up")
detail("brow-ridge", "eyebrows", "eyebrows-trans", "backward", "forward")
detail("brow-angle", "eyebrows", "eyebrows-angle", "down", "up")
detail("eye-size", "eyes", "eye-scale", mirrored=True)
detail("eye-spacing", "eyes", "eye-trans", "in", "out", True)
detail("eye-height", "eyes", "eye-trans", "down", "up", True)
detail("eye-depth", "eyes", "eye-push1", "out", "in", True)
detail("eye-open", "eyes", "eye-height2", mirrored=True)
detail("eye-epicanthus", "eyes", "eye-epicanthus", "out", "in", True)
detail("eye-eyefold", "eyes", "eye-eyefold", "concave", "convex", True)
detail("eye-bag", "eyes", "eye-bag", mirrored=True)
for stem in ("nose-width1", "nose-width2", "nose-width3", "nose-scale-horiz", "nose-scale-vert", "nose-scale-depth",
             "nose-hump", "nose-volume", "nose-flaring", "nose-point-width", "nose-nostrils-width"):
    detail(stem, "nose", stem)
detail("nose-curve", "nose", "nose-curve", "concave", "convex")
detail("nose-point", "nose", "nose-point", "down", "up")
detail("nose-height", "nose", "nose-trans", "down", "up")
for stem in ("mouth-scale-horiz", "mouth-scale-vert", "mouth-scale-depth", "mouth-upperlip-volume",
             "mouth-lowerlip-volume", "mouth-cupidsbow", "mouth-philtrum-volume"):
    detail(stem, "mouth", stem)
detail("mouth-height", "mouth", "mouth-trans", "down", "up")
detail("mouth-corners", "mouth", "mouth-angles", "down", "up")
for stem in ("chin-height", "chin-width", "chin-prominent", "chin-jaw-drop", "chin-bones", "chin-prognathism", "chin-cleft"):
    detail(stem, "chin", stem)
detail("cheek-bones", "cheek", "cheek-bones", mirrored=True)
detail("cheek-volume", "cheek", "cheek-volume", mirrored=True)
detail("ear-size", "ears", "ear-scale", mirrored=True)
detail("ear-height", "ears", "ear-trans", "down", "up", True)
detail("ear-pointed", "ears", "ear-shape-pointed", None, "", True)
detail("ear-wing", "ears", "ear-wing", mirrored=True)
detail("ear-lobe", "ears", "ear-lobe", mirrored=True)
for stem in ("neck-scale-horiz", "neck-scale-vert", "neck-scale-depth"):
    detail(stem, "neck", stem)
detail("torso-vshape", "torso", "torso-vshape")
detail("torso-width", "torso", "torso-scale-horiz")
detail("torso-depth", "torso", "torso-scale-depth")
detail("torso-height", "torso", "torso-scale-vert")
detail("pectoral", "torso", "torso-muscle-pectoral")
detail("dorsi", "torso", "torso-muscle-dorsi")
detail("shoulders", "torso", "measure-shoulder-dist")
detail("waist", "torso", "measure-waist-circ")
detail("hips-width", "hip", "hip-scale-horiz")
detail("hips-depth", "hip", "hip-scale-depth")
detail("belly", "stomach", "stomach-pregnant")
detail("abs-tone", "stomach", "stomach-tone")
detail("buttocks", "buttocks", "buttocks-volume")
detail("upperarm-muscle", "arms", "upperarm-muscle", mirrored=True)
detail("forearm-muscle", "arms", "lowerarm-muscle", mirrored=True)
detail("upperarm-length", "arms", "measure-upperarm-length")
detail("forearm-length", "arms", "measure-lowerarm-length")
detail("thigh-muscle", "legs", "upperleg-muscle", mirrored=True)
detail("calf-muscle", "legs", "lowerleg-muscle", mirrored=True)
detail("thigh-length", "legs", "upperlegs-height")
detail("shin-length", "legs", "lowerlegs-height")
detail("hand-size", "hands", "hand-scale", mirrored=True)
detail("finger-length", "hands", "hand-fingers-length", mirrored=True)
detail("foot-size", "feet", "foot-scale", mirrored=True)

E = T + "/expression/units/caucasian"
EXPR = {
    "blink": ["eye-left-closure", "eye-right-closure"],
    "eyesWide": ["eye-left-opened-up", "eye-right-opened-up"],
    "browUp": ["eyebrows-left-up", "eyebrows-right-up"],
    "browDown": ["eyebrows-left-down", "eyebrows-right-down"],
    "browSad": ["eyebrows-left-inner-up", "eyebrows-right-inner-up"],
    "smile": ["mouth-corner-puller"],
    "frown": ["mouth-depression"],
    "mouthOpen": ["mouth-open"],
    "pucker": ["mouth-pursing"],
    "sneer": ["nose-left-elevation", "nose-right-elevation"],
}
for name, stems in EXPR.items():
    if not add(f"x/{name}", [f"{E}/{s}.target.gz" for s in stems]):
        print("missing expression", name)

index, idx, delta = {}, [], []
for name, target in morphs.items():
    items = [(i, d) for i, d in sorted(target.items()) if max(map(abs, d)) > 2e-5]
    index[name] = [len(idx), len(items)]
    for i, d in items:
        idx.append(i)
        delta.extend(max(-32767, min(32767, round(c * 20000))) for c in d)
pack(OUT + "/morphs.bin", {"targets": index, "scale": 1 / 20000, "details": DETAIL}, {"index": ("H", idx), "delta": ("h", delta)})


# ---------------------------------------------------------------- attachable items (.mhclo)
def mhmat(path):
    props = {}
    for line in open(path, errors="ignore"):
        p = line.split()
        if len(p) >= 2 and not line.startswith("#"):
            props[p[0]] = p[1]
    return props


def pad_islands(img, passes=200):
    """Grow UV islands into the flat atlas background so seams never sample it."""
    bg = img.getpixel((2, 2))
    diff = ImageChops.difference(img, Image.new("RGB", img.size, bg)).convert("L")
    empty = diff.point(lambda v: 255 if v < 6 else 0)
    if empty.histogram()[255] < img.size[0] * img.size[1] * 0.02:
        return img
    empty = empty.filter(ImageFilter.MaxFilter(7))  # also drop the anti-aliased fringe
    for i in range(passes):
        dx, dy = ((0, -2), (2, 0), (0, 2), (-2, 0))[i % 4]
        take = ImageChops.subtract(empty, ImageChops.offset(empty, dx, dy))
        img.paste(ImageChops.offset(img, dx, dy), (0, 0), take)
        empty = ImageChops.subtract(empty, take)
    return img


def texture(src, name, size=1024, alpha=False, pad=False):
    img = Image.open(src)
    img = img.convert("RGBA" if alpha else "RGB")
    if max(img.size) > size:
        img.thumbnail((size, size), Image.LANCZOS)
    if pad and not alpha:
        img = pad_islands(img)
    out = name + (".png" if alpha else ".jpg")
    if alpha:
        img.save(f"{OUT}/textures/{out}", optimize=True)
    else:
        img.save(f"{OUT}/textures/{out}", quality=84)
    return out


def item(item_id, folder, category, alpha=False, label=None, size=1024):
    clo = glob.glob(f"{folder}/*.mhclo")[0]
    scales, rows, delete, section, obj_file, material, zdepth = {}, [], [], None, None, None, 50
    for line in open(clo, errors="ignore"):
        p = line.split()
        if not p or p[0] == "#":
            continue
        if p[0] in ("x_scale", "y_scale", "z_scale"):
            scales[p[0][0]] = (int(p[1]), int(p[2]), float(p[3]) * 0.1)
        elif p[0] == "obj_file":
            obj_file = p[1]
        elif p[0] == "material":
            material = p[1]
        elif p[0] == "z_depth":
            zdepth = int(p[1])
        elif p[0] == "verts":
            section = "verts"
        elif p[0] == "delete_verts":
            section = "delete"
        elif section == "verts" and p[0].lstrip("-").isdigit():
            rows.append(p)
        elif section == "delete":
            i = 0
            while i < len(p):
                if p[i].isdigit():
                    if i + 2 < len(p) and p[i + 1] == "-":
                        delete.extend(range(int(p[i]), int(p[i + 2]) + 1))
                        i += 3
                        continue
                    delete.append(int(p[i]))
                i += 1
        elif section == "verts" and not p[0].isdigit():
            section = None
    refs, w, off = [], [], []
    for r in rows:
        if len(r) == 1:
            refs.extend((int(r[0]),) * 3)
            w.extend((1.0, 0.0, 0.0))
            off.extend((0.0, 0.0, 0.0))
        else:
            refs.extend(int(x) for x in r[:3])
            w.extend(float(x) for x in r[3:6])
            off.extend(float(x) * 0.1 for x in r[6:9])
    _, iuv, ifaces = read_obj(f"{folder}/{obj_file}")
    vmap, uv, tri = render_mesh(iuv, ifaces)
    textures = {}
    if material:
        mpath = os.path.normpath(f"{folder}/{material}")
        if os.path.exists(mpath):
            props = mhmat(mpath)
            base = os.path.dirname(mpath)
            for key, out, a in (("diffuseTexture", "map", alpha), ("normalmapTexture", "normal", False), ("aomapTexture", "ao", False)):
                if key in props and os.path.exists(f"{base}/{props[key]}"):
                    textures[out] = texture(f"{base}/{props[key]}", f"{item_id}_{out}", size, a, pad=out == "map" and category in ("outfit", "shoes", "hat"))
    scale_meta = [scales.get(a) for a in "xyz"]
    pack(f"{OUT}/items/{item_id}.bin", {"scale": scale_meta, "textures": textures}, {
        "refs": ("H", refs), "weights": ("f", w), "offsets": ("f", off),
        "map": ("H", vmap), "uv": ("f", uv), "index": ("H", tri), "delete": ("H", [d for d in delete if d < N])})
    return {"id": item_id, "category": category, "label": label or item_id, "zDepth": zdepth, "textures": textures}


catalog = []
CLOTHES = {
    "female_casualsuit01": ("outfit", "Casual feminino A"), "female_casualsuit02": ("outfit", "Casual feminino B"),
    "female_elegantsuit01": ("outfit", "Elegante feminino"), "female_sportsuit01": ("outfit", "Esportivo feminino"),
    "male_casualsuit01": ("outfit", "Casual A"), "male_casualsuit02": ("outfit", "Casual B"),
    "male_casualsuit03": ("outfit", "Casual C"), "male_casualsuit04": ("outfit", "Casual D"),
    "male_casualsuit05": ("outfit", "Casual E"), "male_casualsuit06": ("outfit", "Casual F"),
    "male_elegantsuit01": ("outfit", "Terno"), "male_worksuit01": ("outfit", "Macacão de trabalho"),
    "shoes01": ("shoes", "Sapato 1"), "shoes02": ("shoes", "Sapato 2"), "shoes03": ("shoes", "Sapato 3"),
    "shoes04": ("shoes", "Sapato 4"), "shoes05": ("shoes", "Sapato 5"), "shoes06": ("shoes", "Sapato 6"),
    "fedora01": ("hat", "Chapéu fedora"), "fedora_cocked": ("hat", "Fedora inclinado"),
}
for cid, (cat, label) in CLOTHES.items():
    catalog.append(item(cid, f"{ASSETS}/clothes/{cid}", cat, alpha=cid.startswith("fedora") is False and False, label=label))
HAIR = {"short01": "Curto 1", "short02": "Curto 2", "short03": "Curto 3", "short04": "Curto 4", "bob01": "Chanel 1",
        "bob02": "Chanel 2", "long01": "Longo", "ponytail01": "Rabo de cavalo", "braid01": "Trança", "afro01": "Afro"}
for hid, label in HAIR.items():
    catalog.append(item(hid, f"{ASSETS}/hair/{hid}", "hair", alpha=True, label=label))
for i in (1, 3, 6, 9):
    catalog.append(item(f"eyebrow00{i}", f"{ASSETS}/eyebrows/eyebrow00{i}", "eyebrows", alpha=True, label=f"Sobrancelha {i}", size=512))
catalog.append(item("eyelashes02", f"{ASSETS}/eyelashes/eyelashes02", "eyelashes", alpha=True, label="Cílios", size=512))
catalog.append(item("eyes", f"{ASSETS}/eyes/low-poly", "eyes", label="Olhos"))
catalog.append(item("teeth", f"{ASSETS}/teeth/teeth_base", "teeth", label="Dentes", size=512))

eye_colors = []
for f in sorted(glob.glob(f"{ASSETS}/eyes/materials/*_eye.png")):
    cid = os.path.basename(f)[:-8]
    texture(f, f"eye_{cid}", 512, True)
    eye_colors.append(cid)

skins = []
for folder in sorted(glob.glob(f"{ASSETS}/skins/*")):
    sid = os.path.basename(folder)
    if "special" in sid or sid.endswith("2"):
        continue
    png = glob.glob(f"{folder}/*.png")
    if png:
        texture(png[0], f"skin_{sid}", 1024)
        skins.append(sid)

json.dump({"license": "CC0 1.0 (MakeHuman system assets / MPFB2 data)", "items": catalog, "eyeColors": eye_colors, "skins": skins},
          open(f"{OUT}/catalog.json", "w"), ensure_ascii=False)
print(len(morphs), "morph targets,", len(DETAIL), "detail sliders,", len(catalog), "items")
