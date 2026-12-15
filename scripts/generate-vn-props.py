#!/usr/bin/env python3
"""Generate low-poly GLB assets for Vietnamese scene props.
Style: Kenney-compatible flat-shaded low-poly.
Scale: meters, Y-up, +Z front, bottom-center pivot.
Run from project root: python3 scripts/generate-vn-props.py
"""
import struct, json, math, os

OUT_DIR = "assets/raw/manual.vn-props"

# Palette from art-direction.md
WHITE  = [0.95, 0.94, 0.90, 1.0]
CREAM  = [0.949, 0.894, 0.804, 1.0]
WOOD   = [0.741, 0.573, 0.424, 1.0]
RED    = [0.820, 0.424, 0.408, 1.0]
BLUE   = [0.368, 0.506, 0.835, 1.0]
METAL  = [0.730, 0.750, 0.780, 1.0]
GREY   = [0.580, 0.590, 0.600, 1.0]
AMBER  = [0.957, 0.769, 0.467, 1.0]
SAGE   = [0.471, 0.588, 0.522, 1.0]
DARK   = [0.182, 0.238, 0.286, 1.0]
BROWN  = [0.420, 0.270, 0.180, 1.0]
ORANGE = [0.900, 0.500, 0.200, 1.0]
DKBLUE = [0.200, 0.300, 0.550, 1.0]

def norm3(v):
    l = math.sqrt(v[0]*v[0]+v[1]*v[1]+v[2]*v[2])
    return [v[0]/l, v[1]/l, v[2]/l] if l > 1e-9 else [0,1,0]

def cross3(a, b):
    return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]

def sub3(a, b):
    return [a[0]-b[0], a[1]-b[1], a[2]-b[2]]

def face_normal(p0, p1, p2):
    return norm3(cross3(sub3(p1,p0), sub3(p2,p0)))

class MeshBuilder:
    """Accumulates triangles for one color/material."""
    def __init__(self, color):
        self.color = color
        self.positions = []  # flat list of floats (x,y,z per vertex)
        self.normals = []    # flat list of floats (nx,ny,nz per vertex)

    def add_tri(self, p0, p1, p2):
        n = face_normal(p0, p1, p2)
        for p in [p0, p1, p2]:
            self.positions += list(p)
            self.normals += n

    def add_quad(self, p0, p1, p2, p3):
        self.add_tri(p0, p1, p2)
        self.add_tri(p0, p2, p3)

    def add_box(self, x, y, z, w, h, d):
        """x,y,z = bottom-center. w=width(X), h=height(Y), d=depth(Z)."""
        hx, hz = w/2, d/2
        # Bottom
        self.add_quad(
            [x-hx, y,   z-hz], [x+hx, y,   z-hz],
            [x+hx, y,   z+hz], [x-hx, y,   z+hz])
        # Top
        self.add_quad(
            [x-hx, y+h, z+hz], [x+hx, y+h, z+hz],
            [x+hx, y+h, z-hz], [x-hx, y+h, z-hz])
        # Front (+z)
        self.add_quad(
            [x-hx, y,   z+hz], [x+hx, y,   z+hz],
            [x+hx, y+h, z+hz], [x-hx, y+h, z+hz])
        # Back (-z)
        self.add_quad(
            [x+hx, y,   z-hz], [x-hx, y,   z-hz],
            [x-hx, y+h, z-hz], [x+hx, y+h, z-hz])
        # Right (+x)
        self.add_quad(
            [x+hx, y,   z+hz], [x+hx, y,   z-hz],
            [x+hx, y+h, z-hz], [x+hx, y+h, z+hz])
        # Left (-x)
        self.add_quad(
            [x-hx, y,   z-hz], [x-hx, y,   z+hz],
            [x-hx, y+h, z+hz], [x-hx, y+h, z-hz])

    def add_cylinder(self, x, y, z, r, h, segs=8, top_cap=True, bot_cap=True):
        """x,y,z = bottom-center."""
        pts_bot = [[x + r*math.cos(2*math.pi*i/segs), y,   z + r*math.sin(2*math.pi*i/segs)] for i in range(segs)]
        pts_top = [[x + r*math.cos(2*math.pi*i/segs), y+h, z + r*math.sin(2*math.pi*i/segs)] for i in range(segs)]
        for i in range(segs):
            ni = (i+1) % segs
            self.add_quad(pts_bot[i], pts_bot[ni], pts_top[ni], pts_top[i])
        if bot_cap:
            ctr = [x, y, z]
            for i in range(segs):
                ni = (i+1) % segs
                self.add_tri(ctr, pts_bot[ni], pts_bot[i])
        if top_cap:
            ctr = [x, y+h, z]
            for i in range(segs):
                ni = (i+1) % segs
                self.add_tri(ctr, pts_top[i], pts_top[ni])

    def add_frustum(self, x, y, z, r_bot, r_top, h, segs=8, top_cap=True, bot_cap=True):
        """Truncated cone. x,y,z = bottom-center."""
        pts_bot = [[x + r_bot*math.cos(2*math.pi*i/segs), y,   z + r_bot*math.sin(2*math.pi*i/segs)] for i in range(segs)]
        pts_top = [[x + r_top*math.cos(2*math.pi*i/segs), y+h, z + r_top*math.sin(2*math.pi*i/segs)] for i in range(segs)]
        for i in range(segs):
            ni = (i+1) % segs
            self.add_quad(pts_bot[i], pts_bot[ni], pts_top[ni], pts_top[i])
        if bot_cap and r_bot > 0:
            ctr = [x, y, z]
            for i in range(segs):
                ni = (i+1) % segs
                self.add_tri(ctr, pts_bot[ni], pts_bot[i])
        if top_cap and r_top > 0:
            ctr = [x, y+h, z]
            for i in range(segs):
                ni = (i+1) % segs
                self.add_tri(ctr, pts_top[i], pts_top[ni])

    def add_disk_x(self, x, y, z, r, h, segs=8):
        """Cylinder with axis along X (wheels). x,y,z = left-face center, h = thickness."""
        pts_l = [[x,   y + r*math.cos(2*math.pi*i/segs), z + r*math.sin(2*math.pi*i/segs)] for i in range(segs)]
        pts_r = [[x+h, y + r*math.cos(2*math.pi*i/segs), z + r*math.sin(2*math.pi*i/segs)] for i in range(segs)]
        for i in range(segs):
            ni = (i+1) % segs
            self.add_quad(pts_l[ni], pts_l[i], pts_r[i], pts_r[ni])
        ctr_l = [x, y, z]
        ctr_r = [x+h, y, z]
        for i in range(segs):
            ni = (i+1) % segs
            self.add_tri(ctr_l, pts_l[i], pts_l[ni])
            self.add_tri(ctr_r, pts_r[ni], pts_r[i])


def build_glb(builders):
    """Build GLB binary from list of MeshBuilder objects."""
    builders = [b for b in builders if len(b.positions) > 0]
    if not builders:
        raise ValueError("No geometry")

    all_bin = b""
    accessors = []
    buffer_views = []
    primitives = []
    materials = []
    byte_offset = 0

    for mb in builders:
        n = len(mb.positions) // 3
        pos_bytes = struct.pack(f"{len(mb.positions)}f", *mb.positions)
        nor_bytes = struct.pack(f"{len(mb.normals)}f", *mb.normals)

        xs = mb.positions[0::3]; ys = mb.positions[1::3]; zs = mb.positions[2::3]
        pos_min = [min(xs), min(ys), min(zs)]
        pos_max = [max(xs), max(ys), max(zs)]

        buffer_views.append({"buffer": 0, "byteOffset": byte_offset, "byteLength": len(pos_bytes), "target": 34962})
        pos_bv = len(buffer_views) - 1
        all_bin += pos_bytes
        byte_offset += len(pos_bytes)

        buffer_views.append({"buffer": 0, "byteOffset": byte_offset, "byteLength": len(nor_bytes), "target": 34962})
        nor_bv = len(buffer_views) - 1
        all_bin += nor_bytes
        byte_offset += len(nor_bytes)

        pos_acc = len(accessors)
        accessors.append({"bufferView": pos_bv, "componentType": 5126, "count": n, "type": "VEC3",
                          "min": [round(v, 6) for v in pos_min], "max": [round(v, 6) for v in pos_max]})
        nor_acc = len(accessors)
        accessors.append({"bufferView": nor_bv, "componentType": 5126, "count": n, "type": "VEC3"})

        mat_idx = len(materials)
        materials.append({
            "pbrMetallicRoughness": {
                "baseColorFactor": mb.color,
                "metallicFactor": 0.0,
                "roughnessFactor": 0.85
            },
            "doubleSided": False
        })
        primitives.append({"attributes": {"POSITION": pos_acc, "NORMAL": nor_acc}, "material": mat_idx, "mode": 4})

    while len(all_bin) % 4:
        all_bin += b"\x00"

    gltf = {
        "asset": {"version": "2.0", "generator": "vn-props-gen-1.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": primitives}],
        "materials": materials,
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(all_bin)}]
    }

    json_bytes = json.dumps(gltf, separators=(',', ':')).encode("utf-8")
    while len(json_bytes) % 4:
        json_bytes += b" "

    total = 12 + 8 + len(json_bytes) + 8 + len(all_bin)
    return (
        struct.pack("<III", 0x46546C67, 2, total) +
        struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes +
        struct.pack("<II", len(all_bin), 0x004E4942) + all_bin
    )


def write_prop(filename, builders):
    path = os.path.join(OUT_DIR, filename)
    data = build_glb(builders)
    with open(path, "wb") as f:
        f.write(data)
    tris = sum(len(b.positions) // 9 for b in builders if b.positions)
    print(f"  {filename}: {len(data)} bytes, {tris} triangles")


def make_vn_plastic_stool():
    """Low round plastic stool (ghế nhựa thấp)."""
    b = MeshBuilder(RED)
    b.add_cylinder(0, 0.37, 0, 0.16, 0.05, segs=8)
    b.add_frustum(0, 0.08, 0, 0.13, 0.15, 0.29, segs=8, top_cap=False, bot_cap=False)
    b.add_cylinder(0, 0.00, 0, 0.14, 0.08, segs=8)
    return [b]


def make_vn_plastic_chair():
    """Stackable plastic chair (ghế nhựa có tựa lưng)."""
    b = MeshBuilder(BLUE)
    b.add_box(0, 0.42, 0, 0.44, 0.04, 0.42)
    b.add_box(0, 0.46, -0.19, 0.42, 0.36, 0.05)
    b.add_box(0, 0.80, -0.19, 0.42, 0.04, 0.05)
    for lx in [-0.18, 0.18]:
        for lz in [-0.17, 0.17]:
            b.add_box(lx, 0, lz, 0.04, 0.42, 0.04)
    for lx in [-0.21, 0.21]:
        b.add_box(lx, 0.42, -0.08, 0.03, 0.08, 0.26)
    return [b]


def make_vn_plastic_table_round():
    """Round plastic table (bàn nhựa tròn)."""
    b = MeshBuilder(WHITE)
    b.add_cylinder(0, 0.70, 0, 0.33, 0.04, segs=10)
    b.add_cylinder(0, 0.00, 0, 0.065, 0.70, segs=6)
    b.add_box(0, 0.0, 0, 0.42, 0.04, 0.07)
    b.add_box(0, 0.0, 0, 0.07, 0.04, 0.42)
    return [b]


def make_vn_plastic_table_square():
    """Square plastic table (bàn nhựa vuông)."""
    b = MeshBuilder(WHITE)
    b.add_box(0, 0.70, 0, 0.72, 0.04, 0.72)
    for lx in [-0.31, 0.31]:
        for lz in [-0.31, 0.31]:
            b.add_box(lx, 0, lz, 0.05, 0.70, 0.05)
    b.add_box(0, 0.30, 0, 0.60, 0.03, 0.05)
    b.add_box(0, 0.30, 0, 0.05, 0.03, 0.60)
    return [b]


def make_vn_motorbike():
    """Generic motorbike (xe máy). Box-based low-poly."""
    body = MeshBuilder(GREY)
    dark = MeshBuilder(DARK)
    metal = MeshBuilder(METAL)

    body.add_box(0, 0.42, 0, 0.32, 0.46, 1.10)
    body.add_frustum(0, 0.60, 0.72, 0.16, 0.10, 0.36, segs=4, top_cap=True, bot_cap=False)
    body.add_box(0, 0.76, 0.86, 0.14, 0.14, 0.06)
    body.add_box(0, 0.88, -0.10, 0.20, 0.07, 0.56)
    body.add_box(0, 0.76, -0.56, 0.22, 0.08, 0.28)
    metal.add_cylinder(0.19, 0.30, -0.42, 0.028, 0.56, segs=5)

    dark.add_disk_x(-0.055, 0.28, 0.72, 0.28, 0.11, segs=10)
    dark.add_disk_x(-0.055, 0.28, -0.72, 0.28, 0.11, segs=10)

    metal.add_box(0, 0.95, 0.70, 0.52, 0.04, 0.06)
    metal.add_cylinder(0, 0.52, 0.72, 0.025, 0.46, segs=5)

    dark.add_box(-0.08, 0, -0.30, 0.04, 0.26, 0.04)
    return [body, dark, metal]


def make_vn_pho_bowl():
    """Bowl of pho (bát phở)."""
    bowl = MeshBuilder(WHITE)
    broth = MeshBuilder(BROWN)

    bowl.add_frustum(0, 0, 0, 0.078, 0.095, 0.075, segs=10, bot_cap=True, top_cap=False)
    bowl.add_cylinder(0, 0.070, 0, 0.095, 0.010, segs=10, top_cap=True, bot_cap=False)
    broth.add_cylinder(0, 0.073, 0, 0.088, 0.003, segs=10)
    broth.add_frustum(0, 0.076, 0, 0.040, 0.010, 0.012, segs=8)
    return [bowl, broth]


def make_vn_market_stall():
    """Street market stall (sạp hàng). Awning + table."""
    canopy = MeshBuilder(BLUE)
    structure = MeshBuilder(METAL)
    table = MeshBuilder(WOOD)

    canopy.add_box(0, 2.10, 0, 2.40, 0.07, 1.60)
    canopy.add_box(0, 1.90, 0.78, 2.40, 0.22, 0.06)

    for px in [-1.10, 1.10]:
        for pz in [-0.70, 0.70]:
            structure.add_cylinder(px, 0, pz, 0.03, 2.10, segs=4)

    table.add_box(0, 0.82, 0, 2.10, 0.05, 0.90)
    for tx in [-0.95, 0.95]:
        for tz in [-0.38, 0.38]:
            table.add_box(tx, 0, tz, 0.05, 0.82, 0.05)
    return [canopy, structure, table]


def make_vn_parasol():
    """Street food umbrella (ô che nắng vỉa hè)."""
    canopy = MeshBuilder(ORANGE)
    pole = MeshBuilder(GREY)
    tip = MeshBuilder(AMBER)

    pole.add_cylinder(0, 0, 0, 0.025, 2.10, segs=6)
    canopy.add_frustum(0, 1.76, 0, 0.78, 0.04, 0.34, segs=10, top_cap=True, bot_cap=False)
    canopy.add_frustum(0, 1.68, 0, 0.84, 0.70, 0.08, segs=10, top_cap=False, bot_cap=False)
    tip.add_frustum(0, 2.10, 0, 0.025, 0.00, 0.10, segs=6)
    return [canopy, pole, tip]


def make_vn_water_tank():
    """Rooftop water tank (bồn nước inox trên mái)."""
    tank = MeshBuilder(DKBLUE)
    support = MeshBuilder(METAL)
    lid = MeshBuilder(METAL)

    tank.add_cylinder(0, 0.36, 0, 0.30, 0.52, segs=10)
    lid.add_frustum(0, 0.88, 0, 0.30, 0.04, 0.10, segs=10)
    lid.add_cylinder(0, 0.88, 0, 0.30, 0.03, segs=10, top_cap=False)
    lid.add_cylinder(0, 0.98, 0, 0.055, 0.06, segs=6)

    for ang in [0, math.pi/2, math.pi, 3*math.pi/2]:
        lx = 0.22 * math.cos(ang)
        lz = 0.22 * math.sin(ang)
        support.add_cylinder(lx, 0, lz, 0.025, 0.36, segs=4)
    support.add_cylinder(0, 0.00, 0, 0.26, 0.04, segs=10, top_cap=True, bot_cap=True)
    return [tank, support, lid]


def make_vn_ac_unit():
    """Air conditioner outdoor unit (điều hòa ngoài trời)."""
    body = MeshBuilder(WHITE)
    grill = MeshBuilder(GREY)
    fan = MeshBuilder(METAL)

    body.add_box(0, 0, 0, 0.72, 0.52, 0.22)
    body.add_box( 0.32, 0.04, 0, 0.08, 0.44, 0.22)
    body.add_box(-0.32, 0.04, 0, 0.08, 0.44, 0.22)
    grill.add_box(0, 0.05, 0.11, 0.56, 0.42, 0.02)
    for si in range(5):
        gy = 0.08 + si * 0.08
        grill.add_box(0, gy, 0.12, 0.54, 0.02, 0.025)
    fan.add_cylinder(0, 0.22, 0.12, 0.18, 0.015, segs=8)
    fan.add_cylinder( 0.26, 0.38, -0.11, 0.028, 0.08, segs=5)
    fan.add_cylinder(-0.26, 0.38, -0.11, 0.028, 0.08, segs=5)
    return [body, grill, fan]


def make_vn_utility_pole():
    """Electricity / utility pole (cột điện)."""
    pole = MeshBuilder(GREY)
    arm = MeshBuilder(DARK)
    insul = MeshBuilder(WHITE)

    pole.add_frustum(0, 0, 0, 0.09, 0.055, 5.50, segs=6)
    arm.add_box(0, 5.00, 0, 1.80, 0.08, 0.08)
    for ix in [-0.72, 0.72]:
        insul.add_cylinder(ix, 5.08, 0, 0.038, 0.09, segs=6)
        insul.add_cylinder(ix, 5.17, 0, 0.028, 0.06, segs=6)
    for ix in [-0.70, 0.70]:
        arm.add_box(ix*0.35, 4.60, 0, 0.04, 0.44, 0.04)
    return [pole, arm, insul]


def make_vn_rice_cooker():
    """Electric rice cooker (nồi cơm điện)."""
    body = MeshBuilder(WHITE)
    lid = MeshBuilder(METAL)
    detail = MeshBuilder(GREY)

    body.add_cylinder(0, 0, 0, 0.12, 0.17, segs=10)
    body.add_cylinder(0, 0.15, 0, 0.125, 0.025, segs=10, bot_cap=False)
    lid.add_frustum(0, 0.175, 0, 0.123, 0.065, 0.055, segs=10, bot_cap=False)
    lid.add_cylinder(0, 0.230, 0, 0.065, 0.025, segs=10, bot_cap=False)
    lid.add_box(0, 0.252, 0, 0.065, 0.028, 0.035)
    lid.add_cylinder(0.03, 0.258, 0, 0.012, 0.015, segs=4)
    detail.add_box(0, 0.06, 0.12, 0.08, 0.06, 0.02)
    detail.add_box(0.03, 0.08, 0.125, 0.015, 0.015, 0.01)
    return [body, lid, detail]


PROPS = [
    ("vn-plastic-stool.glb",        make_vn_plastic_stool),
    ("vn-plastic-chair.glb",        make_vn_plastic_chair),
    ("vn-plastic-table-round.glb",  make_vn_plastic_table_round),
    ("vn-plastic-table-square.glb", make_vn_plastic_table_square),
    ("vn-motorbike.glb",            make_vn_motorbike),
    ("vn-pho-bowl.glb",             make_vn_pho_bowl),
    ("vn-market-stall.glb",         make_vn_market_stall),
    ("vn-parasol.glb",              make_vn_parasol),
    ("vn-water-tank.glb",           make_vn_water_tank),
    ("vn-ac-unit.glb",              make_vn_ac_unit),
    ("vn-utility-pole.glb",         make_vn_utility_pole),
    ("vn-rice-cooker.glb",          make_vn_rice_cooker),
]

if __name__ == "__main__":
    os.makedirs(OUT_DIR, exist_ok=True)
    print(f"Writing {len(PROPS)} Vietnamese props to {OUT_DIR}/")
    for filename, maker in PROPS:
        try:
            builders = maker()
            write_prop(filename, builders)
        except Exception as e:
            print(f"  ERROR {filename}: {e}")
    print("Done.")
