"""
Blender 4.0 procedural modeling script for the playable Dreamer character
with articulated limbs, normal sneakers, unzipped/zippable navy windbreaker jacket,
metallic zipper track & slider, and high-resolution subdivided left/right jacket flaps
designed for real-time vertex cloth wing billowing in Three.js.

Coordinate convention in Blender: Z-up, character faces -Y (or +Y -> we build facing +Y,
wait: glTF exporter converts Blender +Z -> Three +Y, Blender -Y -> Three +Z, Blender +Y -> Three -Z!
So facing +Y in Blender means facing -Z (forward) in Three.js! Let's build character facing +Y in Blender
so in Three.js forward is -Z (standard camera look direction) and right is +X!).
"""

import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

TEX_DIR = "/home/antigravity/dream-flight/public/textures"
OUT_GLB = "/home/antigravity/dream-flight/public/models/character_dreamer.glb"
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_material(
    name: str,
    base_color=(0.5, 0.5, 0.5, 1.0),
    roughness=0.6,
    metallic=0.0,
    albedo_tex=None,
    normal_tex=None,
    rough_tex=None,
    uv_scale=1.0,
    double_sided=False,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat.use_backface_culling = not double_sided
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (uv_scale, uv_scale, uv_scale)
    nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    if albedo_tex and os.path.exists(albedo_tex):
        img = bpy.data.images.load(albedo_tex, check_existing=True)
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        nt.links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    if rough_tex and os.path.exists(rough_tex):
        img_r = bpy.data.images.load(rough_tex, check_existing=True)
        img_r.colorspace_settings.name = "Non-Color"
        tex_r = nt.nodes.new("ShaderNodeTexImage")
        tex_r.image = img_r
        nt.links.new(mapping.outputs["Vector"], tex_r.inputs["Vector"])
        nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

    if normal_tex and os.path.exists(normal_tex):
        img_n = bpy.data.images.load(normal_tex, check_existing=True)
        img_n.colorspace_settings.name = "Non-Color"
        tex_n = nt.nodes.new("ShaderNodeTexImage")
        tex_n.image = img_n
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = 0.85
        nt.links.new(mapping.outputs["Vector"], tex_n.inputs["Vector"])
        nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def set_smooth(obj):
    if obj.type != "MESH":
        return
    for poly in obj.data.polygons:
        poly.use_smooth = True


def add_empty(name: str, location=(0, 0, 0), parent=None):
    empty = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(empty)
    empty.location = location
    if parent:
        empty.parent = parent
    return empty


def create_tapered_limb(
    name: str,
    length: float,
    r_top_x: float,
    r_top_y: float,
    r_bot_x: float,
    r_bot_y: float,
    segments: int = 16,
    rings: int = 10,
    cap_top: bool = True,
    cap_bot: bool = True,
    bulge: float = 0.08,
    material=None,
    parent=None,
    location=(0, 0, 0),
):
    """Creates a smooth organic tapered limb extending downward from Z=0 to Z=-length."""
    mesh = bpy.data.meshes.new(name + "_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    if parent:
        obj.parent = parent

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    ring_verts = []
    for i in range(rings + 1):
        t = i / rings
        z = -t * length
        # Smooth organic muscle taper + subtle rounded caps
        bulge_factor = 1.0 + bulge * math.sin(t * math.pi)
        rx = (r_top_x * (1.0 - t) + r_bot_x * t) * bulge_factor
        ry = (r_top_y * (1.0 - t) + r_bot_y * t) * bulge_factor
        verts = []
        for j in range(segments):
            ang = (j / segments) * 2.0 * math.pi
            vx = math.cos(ang) * rx
            vy = math.sin(ang) * ry
            verts.append(bm.verts.new((vx, vy, z)))
        ring_verts.append(verts)

    for i in range(rings):
        for j in range(segments):
            jn = (j + 1) % segments
            v1 = ring_verts[i][j]
            v2 = ring_verts[i][jn]
            v3 = ring_verts[i + 1][jn]
            v4 = ring_verts[i + 1][j]
            f = bm.faces.new((v1, v2, v3, v4))
            u0 = j / segments
            u1 = (j + 1) / segments
            v0 = i / rings
            v1_uv = (i + 1) / rings
            for loop, uv in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1_uv), (u0, v1_uv)]):
                loop[uv_layer].uv = uv

    if cap_top:
        top_center = bm.verts.new((0, 0, 0.015))
        for j in range(segments):
            jn = (j + 1) % segments
            bm.faces.new((ring_verts[0][jn], ring_verts[0][j], top_center))
    if cap_bot:
        bot_center = bm.verts.new((0, 0, -length - 0.012))
        for j in range(segments):
            jn = (j + 1) % segments
            bm.faces.new((ring_verts[-1][j], ring_verts[-1][jn], bot_center))

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    if material:
        obj.data.materials.append(material)
    set_smooth(obj)
    return obj


def create_sneaker(name: str, side: int, parent, mat_upper, mat_sole, mat_accent):
    """Creates a realistic everyday casual sneaker (normal street shoe, NOT skates!).
    Faces +Y in Blender (= -Z forward in Three.js).
    side: -1 for Left, +1 for Right.
    """
    shoe_root = add_empty(name + "_Group", location=(0, 0, 0), parent=parent)

    # Sole base (curved sneaker profile extending from heel y=-0.07 to toe y=+0.18)
    def build_shoe_part(part_name, z_bot, z_top, scale_xy, mat):
        mesh = bpy.data.meshes.new(part_name + "_Mesh")
        obj = bpy.data.objects.new(part_name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.parent = shoe_root
        bm = bmesh.new()
        profile_pts = [
            (-0.036, -0.070),
            (0.036, -0.070),
            (0.044, -0.020),
            (0.047, 0.065),
            (0.043, 0.145),
            (0.024, 0.182),
            (0.000, 0.190),
            (-0.024, 0.182),
            (-0.043, 0.145),
            (-0.047, 0.065),
            (-0.044, -0.020),
        ]
        bot_v = []
        top_v = []
        for px, py in profile_pts:
            # slight medial/lateral curve
            x_off = px * scale_xy
            y_off = py * scale_xy
            toe_lift = 0.010 if py > 0.13 else 0.0
            bot_v.append(bm.verts.new((x_off, y_off, z_bot + toe_lift)))
            top_v.append(bm.verts.new((x_off * 0.94, y_off * 0.97, z_top + toe_lift)))

        n = len(profile_pts)
        for i in range(n):
            ni = (i + 1) % n
            bm.faces.new((bot_v[i], bot_v[ni], top_v[ni], top_v[i]))
        bm.faces.new(list(reversed(bot_v)))
        bm.faces.new(top_v)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        obj.data.materials.append(mat)
        set_smooth(obj)
        return obj

    # Outsole + white midsole
    build_shoe_part(name + "_Outsole", -0.088, -0.072, 1.04, mat_accent)
    build_shoe_part(name + "_Midsole", -0.072, -0.048, 1.02, mat_sole)

    # Upper canvas/leather sneaker body
    mesh = bpy.data.meshes.new(name + "_UpperMesh")
    upper = bpy.data.objects.new(name + "_Upper", mesh)
    bpy.context.collection.objects.link(upper)
    upper.parent = shoe_root

    bm = bmesh.new()
    rings = [
        # (z, scale_x, y_back, y_front)
        (-0.048, 0.046, -0.068, 0.180),
        (-0.024, 0.045, -0.066, 0.165),
        (0.002, 0.042, -0.062, 0.115),
        (0.024, 0.039, -0.056, 0.068),
        (0.042, 0.036, -0.048, 0.038),
    ]
    segs = 14
    rv = []
    for z, sx, yb, yf in rings:
        ymid = 0.5 * (yb + yf)
        sy = 0.5 * (yf - yb)
        row = []
        for j in range(segs):
            ang = (j / segs) * 2.0 * math.pi
            vx = math.cos(ang) * sx
            vy = ymid + math.sin(ang) * sy
            row.append(bm.verts.new((vx, vy, z)))
        rv.append(row)

    for i in range(len(rv) - 1):
        for j in range(segs):
            jn = (j + 1) % segs
            bm.faces.new((rv[i][j], rv[i][jn], rv[i + 1][jn], rv[i + 1][j]))
    bm.faces.new(rv[-1])
    bm.faces.new(list(reversed(rv[0])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    upper.data.materials.append(mat_upper)
    set_smooth(upper)

    # Laces detail stripes on top of vamp
    for idx in range(3):
        bpy.ops.mesh.primitive_cube_add(size=1.0)
        lace = bpy.context.active_object
        lace.name = f"{name}_Lace_{idx}"
        lace.scale = (0.046 - idx * 0.004, 0.008, 0.006)
        lace.location = (0.0, 0.055 + idx * 0.024, 0.014 - idx * 0.012)
        lace.rotation_euler = (0.35, 0, 0)
        lace.parent = shoe_root
        lace.data.materials.append(mat_sole)

    return shoe_root


def create_jacket_back_and_collar(parent, mat_jacket, mat_lining):
    """Creates the snug back shell & shoulders of the windbreaker jacket + folded collar."""
    mesh = bpy.data.meshes.new("JacketBack_Mesh")
    obj = bpy.data.objects.new("JacketBack", mesh)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    # Back shell wraps around the back & sides of torso (from angle -20deg to 200deg in XY,
    # where -Y is back, +Y is front, +X is right, -X is left).
    # Wait: in Blender, +Y is front (+90 deg), -Y is back (-90 deg = 270 deg).
    # So the back & side shell spans angles from -192 deg (front-left chest seam) through -90 deg (back) to +12 deg (front-right chest seam).
    u_steps = 18
    v_steps = 12
    z_bottom = -0.09  # jacket hem just below hips/waist
    z_top = 0.44      # shoulder top

    grid = []
    for iv in range(v_steps + 1):
        tv = iv / v_steps
        z = z_bottom + tv * (z_top - z_bottom)
        # Torso silhouette width & depth
        rx = 0.175 + 0.048 * math.sin(tv * math.pi * 0.82) + (0.018 if tv > 0.78 else 0.0)
        ry = 0.122 + 0.026 * math.sin(tv * math.pi * 0.85)
        if tv > 0.9:
            # slight inward curve toward neck/shoulder yoke
            t_neck = (tv - 0.9) / 0.1
            rx *= (1.0 - 0.18 * t_neck)
            ry *= (1.0 - 0.22 * t_neck)
        row = []
        for iu in range(u_steps + 1):
            tu = iu / u_steps
            # Angle from front-left side (165 deg) around back (-90 deg) to front-right side (15 deg)
            # In radians: 165 deg -> 270 deg -> 375 deg (15 deg)
            ang = math.radians(155.0 + tu * 230.0)
            x = math.cos(ang) * rx
            y = math.sin(ang) * ry
            row.append(bm.verts.new((x, y, z)))
        grid.append(row)

    for iv in range(v_steps):
        for iu in range(u_steps):
            v1 = grid[iv][iu]
            v2 = grid[iv][iu + 1]
            v3 = grid[iv + 1][iu + 1]
            v4 = grid[iv + 1][iu]
            f = bm.faces.new((v1, v2, v3, v4))
            for loop, uv in zip(
                f.loops,
                [
                    (iu / u_steps * 2.0, iv / v_steps * 2.0),
                    ((iu + 1) / u_steps * 2.0, iv / v_steps * 2.0),
                    ((iu + 1) / u_steps * 2.0, (iv + 1) / v_steps * 2.0),
                    (iu / u_steps * 2.0, (iv + 1) / v_steps * 2.0),
                ],
            ):
                loop[uv_layer].uv = uv

    # Solidify slightly for real jacket thickness
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    solid = obj.modifiers.new("Solidify", "SOLIDIFY")
    solid.thickness = 0.012
    solid.offset = 0.5
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=solid.name)

    obj.data.materials.append(mat_jacket)
    set_smooth(obj)

    # Stand-up windbreaker collar around neck
    mesh_c = bpy.data.meshes.new("JacketCollar_Mesh")
    collar = bpy.data.objects.new("JacketCollar", mesh_c)
    bpy.context.collection.objects.link(collar)
    collar.parent = parent
    bm = bmesh.new()
    uv_c = bm.loops.layers.uv.new("UVMap")
    c_steps = 18
    r_bot = 0.092
    r_top = 0.104
    z0, z1 = 0.425, 0.495
    c_bot, c_top = [], []
    for i in range(c_steps + 1):
        t = i / c_steps
        ang = math.radians(118.0 + t * 304.0)  # open slightly at front throat
        c_bot.append(bm.verts.new((math.cos(ang) * r_bot, math.sin(ang) * r_bot * 0.92, z0)))
        c_top.append(bm.verts.new((math.cos(ang) * r_top, math.sin(ang) * r_top * 0.96, z1)))
    for i in range(c_steps):
        f = bm.faces.new((c_bot[i], c_bot[i + 1], c_top[i + 1], c_top[i]))
        for loop, uv in zip(f.loops, [(i / c_steps, 0), ((i + 1) / c_steps, 0), ((i + 1) / c_steps, 1), (i / c_steps, 1)]):
            loop[uv_c].uv = uv
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh_c)
    bm.free()
    solid_c = collar.modifiers.new("Solidify", "SOLIDIFY")
    solid_c.thickness = 0.011
    bpy.context.view_layer.objects.active = collar
    bpy.ops.object.modifier_apply(modifier=solid_c.name)
    collar.data.materials.append(mat_jacket)
    set_smooth(collar)

    return obj, collar


def create_jacket_flap(name: str, side: int, parent, mat_jacket):
    """Creates a clean high-resolution cloth mesh for Left (side=-1) or Right (side=+1) front jacket panel.
    In rest pose (zipped): wraps smoothly from the side seam (u=0) across the chest to the front zipper center (u=1),
    and from the bottom hem (v=0, z=-0.09) up to the shoulder/collar (v=1, z=0.43).
    Vertex coordinates are ordered deterministically AND we store exact UVs so Three.js can deform
    each vertex smoothly using UV (u: 0=attached side seam -> 1=free zipper edge, v: 0=bottom hem -> 1=top shoulder)!
    """
    mesh = bpy.data.meshes.new(name + "_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    u_segs = 14  # side seam (0) -> zipper center (1)
    v_segs = 14  # bottom hem (0) -> shoulder top (1)
    z_bottom = -0.09
    z_top = 0.435

    grid = []
    for iv in range(v_segs + 1):
        tv = iv / v_segs
        z = z_bottom + tv * (z_top - z_bottom)
        rx = 0.178 + 0.048 * math.sin(tv * math.pi * 0.82) + (0.015 if tv > 0.78 else 0.0)
        ry = 0.128 + 0.026 * math.sin(tv * math.pi * 0.85)
        if tv > 0.9:
            t_neck = (tv - 0.9) / 0.1
            rx *= (1.0 - 0.18 * t_neck)
            ry *= (1.0 - 0.22 * t_neck)

        row = []
        for iu in range(u_segs + 1):
            tu = iu / u_segs
            # Side=-1 (Left): side seam at 158 deg -> front center at 91 deg
            # Side=+1 (Right): side seam at 22 deg -> front center at 89 deg
            if side == -1:
                ang = math.radians(158.0 - tu * 67.0)
            else:
                ang = math.radians(22.0 + tu * 67.0)
            x = math.cos(ang) * rx
            y = math.sin(ang) * ry
            row.append(bm.verts.new((x, y, z)))
        grid.append(row)

    for iv in range(v_segs):
        for iu in range(u_segs):
            v1 = grid[iv][iu]
            v2 = grid[iv][iu + 1]
            v3 = grid[iv + 1][iu + 1]
            v4 = grid[iv + 1][iu]
            # Keep consistent front-facing normal outward
            if side == -1:
                verts = (v1, v4, v3, v2)
                uvs = [
                    (iu / u_segs, iv / v_segs),
                    (iu / u_segs, (iv + 1) / v_segs),
                    ((iu + 1) / u_segs, (iv + 1) / v_segs),
                    ((iu + 1) / u_segs, iv / v_segs),
                ]
            else:
                verts = (v1, v2, v3, v4)
                uvs = [
                    (iu / u_segs, iv / v_segs),
                    ((iu + 1) / u_segs, iv / v_segs),
                    ((iu + 1) / u_segs, (iv + 1) / v_segs),
                    (iu / u_segs, (iv + 1) / v_segs),
                ]
            f = bm.faces.new(verts)
            for loop, uv in zip(f.loops, uvs):
                loop[uv_layer].uv = uv

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat_jacket)
    set_smooth(obj)
    return obj


def create_head_and_hair(parent, mat_skin, mat_hair):
    """Creates a realistic stylized young head with tousled dark hair and neck."""
    # Neck
    create_tapered_limb(
        "NeckMesh",
        length=0.10,
        r_top_x=0.056,
        r_top_y=0.058,
        r_bot_x=0.064,
        r_bot_y=0.064,
        segments=14,
        rings=4,
        material=mat_skin,
        parent=parent,
        location=(0, 0.0, 0.08),
    )

    # Head cranium + jaw
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=0.112)
    head = bpy.context.active_object
    head.name = "HeadMesh"
    head.parent = parent
    head.location = (0, 0.012, 0.185)
    head.scale = (0.88, 0.98, 1.12)
    bpy.ops.object.transform_apply(scale=True)
    # Sculpt subtle chin & nose bridge
    for v in head.data.vertices:
        if v.co.z < -0.02:
            # narrow jaw toward chin
            t = min(1.0, abs(v.co.z + 0.02) / 0.11)
            v.co.x *= (1.0 - 0.28 * t)
            if v.co.y > 0.02:
                v.co.y += 0.012 * t
    head.data.materials.append(mat_skin)
    set_smooth(head)

    # Ears
    for s, tag in [(-1, "L"), (1, "R")]:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.022)
        ear = bpy.context.active_object
        ear.name = f"Ear_{tag}"
        ear.parent = parent
        ear.location = (s * 0.098, 0.002, 0.175)
        ear.scale = (0.42, 0.82, 1.18)
        bpy.ops.object.transform_apply(scale=True)
        ear.data.materials.append(mat_skin)
        set_smooth(ear)

    # Tousled layered dark hair cap (matching concept art's boyish wind-swept hair!)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=0.120)
    hair = bpy.context.active_object
    hair.name = "HairCap"
    hair.parent = parent
    hair.location = (0, -0.004, 0.205)
    hair.scale = (0.93, 1.04, 1.06)
    bpy.ops.object.transform_apply(scale=True)

    bm = bmesh.new()
    bm.from_mesh(hair.data)
    # Remove front face area so face/forehead stays visible
    to_del = []
    for v in bm.verts:
        # keep top, back, sides, and slight front bangs
        if v.co.y > 0.055 and v.co.z < 0.035:
            to_del.append(v)
        elif v.co.z < -0.075:
            to_del.append(v)
        else:
            # Add organic tousled hair volume wave
            wave = 0.006 * math.sin(v.co.x * 48.0 + v.co.z * 32.0) + 0.005 * math.cos(v.co.y * 42.0)
            v.co += v.normal * wave
    bmesh.ops.delete(bm, geom=to_del, context="VERTS")
    bm.normal_update()
    bm.to_mesh(hair.data)
    bm.free()

    solid_h = hair.modifiers.new("Solidify", "SOLIDIFY")
    solid_h.thickness = 0.012
    bpy.context.view_layer.objects.active = hair
    bpy.ops.object.modifier_apply(modifier=solid_h.name)
    hair.data.materials.append(mat_hair)
    set_smooth(hair)

    # Swept hair locks at crown & nape for dynamic wind silhouette
    locks = [
        (0.0, 0.075, 0.285, (0.4, 0.0, 0.0), (0.075, 0.048, 0.035)),
        (-0.055, 0.055, 0.275, (0.25, -0.3, 0.2), (0.052, 0.044, 0.032)),
        (0.058, 0.050, 0.275, (0.25, 0.3, -0.2), (0.052, 0.044, 0.032)),
        (0.0, -0.095, 0.165, (-0.3, 0.0, 0.0), (0.072, 0.035, 0.048)),
    ]
    for idx, (lx, ly, lz, rot, scl) in enumerate(locks):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=1.0)
        lk = bpy.context.active_object
        lk.name = f"HairLock_{idx}"
        lk.parent = parent
        lk.location = (lx, ly, lz)
        lk.rotation_euler = rot
        lk.scale = scl
        bpy.ops.object.transform_apply(scale=True)
        lk.data.materials.append(mat_hair)
        set_smooth(lk)


def create_hand(name: str, side: int, parent, mat_skin):
    """Creates a clean articulated hand with thumb and gently curled fingers ready to pinch the jacket hem."""
    hand_root = add_empty(name + "_MeshGroup", location=(0, 0, 0), parent=parent)
    bpy.ops.mesh.primitive_cube_add(size=1.0)
    palm = bpy.context.active_object
    palm.name = name + "_Palm"
    palm.parent = hand_root
    palm.scale = (0.072, 0.032, 0.088)
    palm.location = (0, 0, -0.044)
    bpy.ops.object.transform_apply(scale=True)
    bev = palm.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.011
    bev.segments = 3
    bpy.context.view_layer.objects.active = palm
    bpy.ops.object.modifier_apply(modifier=bev.name)
    palm.data.materials.append(mat_skin)
    set_smooth(palm)

    # 4 curled fingers
    for f_idx in range(4):
        fx = (-0.025 + f_idx * 0.0165) * side
        f_len = 0.068 - abs(f_idx - 1.5) * 0.009
        finger = create_tapered_limb(
            f"{name}_Finger_{f_idx}",
            length=f_len,
            r_top_x=0.0085,
            r_top_y=0.0085,
            r_bot_x=0.0062,
            r_bot_y=0.0062,
            segments=8,
            rings=3,
            material=mat_skin,
            parent=hand_root,
            location=(fx, 0.004, -0.082),
        )
        finger.rotation_euler = (0.42, 0, 0)

    # Thumb
    thumb = create_tapered_limb(
        f"{name}_Thumb",
        length=0.052,
        r_top_x=0.010,
        r_top_y=0.010,
        r_bot_x=0.0075,
        r_bot_y=0.0075,
        segments=8,
        rings=3,
        material=mat_skin,
        parent=hand_root,
        location=(-0.034 * side, 0.014, -0.036),
    )
    thumb.rotation_euler = (0.45, -0.55 * side, 0)
    return hand_root


def build_character():
    clear_scene()

    # Materials
    mat_jacket = make_pbr_material(
        "Mat_Jacket",
        base_color=(0.08, 0.12, 0.20, 1.0),
        roughness=0.58,
        metallic=0.04,
        albedo_tex=os.path.join(TEX_DIR, "jacket_fabric_albedo.jpg"),
        normal_tex=os.path.join(TEX_DIR, "jacket_fabric_normal.png"),
        rough_tex=os.path.join(TEX_DIR, "jacket_fabric_roughness.jpg"),
        uv_scale=2.4,
        double_sided=True,
    )
    mat_tshirt = make_pbr_material(
        "Mat_TShirt",
        base_color=(0.76, 0.72, 0.66, 1.0),
        roughness=0.88,
        metallic=0.0,
    )
    mat_jeans = make_pbr_material(
        "Mat_Jeans",
        base_color=(0.13, 0.21, 0.34, 1.0),
        roughness=0.84,
        metallic=0.0,
        normal_tex=os.path.join(TEX_DIR, "jacket_fabric_normal.png"),
        uv_scale=3.2,
    )
    mat_skin = make_pbr_material(
        "Mat_Skin",
        base_color=(0.68, 0.49, 0.36, 1.0),
        roughness=0.58,
        metallic=0.0,
    )
    mat_hair = make_pbr_material(
        "Mat_Hair",
        base_color=(0.045, 0.036, 0.032, 1.0),
        roughness=0.62,
        metallic=0.02,
    )
    mat_shoe_upper = make_pbr_material(
        "Mat_ShoeUpper",
        base_color=(0.46, 0.43, 0.40, 1.0),
        roughness=0.72,
    )
    mat_shoe_sole = make_pbr_material(
        "Mat_ShoeSole",
        base_color=(0.86, 0.84, 0.80, 1.0),
        roughness=0.55,
    )
    mat_shoe_accent = make_pbr_material(
        "Mat_ShoeAccent",
        base_color=(0.16, 0.14, 0.13, 1.0),
        roughness=0.80,
    )
    mat_zipper = make_pbr_material(
        "Mat_ZipperMetal",
        base_color=(0.76, 0.78, 0.82, 1.0),
        roughness=0.26,
        metallic=0.92,
    )

    # Hierarchical Rig Pivots (Standing height ~1.72m, feet rest at Z=0.0)
    # Hips at Z = 0.94m
    root = add_empty("CharacterRoot", (0, 0, 0))
    hips = add_empty("Hips", (0, 0, 0.94), parent=root)

    # Pelvis / Jeans upper block
    create_tapered_limb(
        "PelvisMesh",
        length=0.20,
        r_top_x=0.162,
        r_top_y=0.114,
        r_bot_x=0.172,
        r_bot_y=0.120,
        segments=16,
        rings=6,
        bulge=0.05,
        material=mat_jeans,
        parent=hips,
        location=(0, 0, 0.10),
    )

    # Torso pivot at waist (hips + 0.08)
    torso = add_empty("Torso", (0, 0, 0.08), parent=hips)

    # Inner T-Shirt torso (revealed when zipper opens!)
    create_tapered_limb(
        "InnerTorsoShirt",
        length=0.50,
        r_top_x=0.192,
        r_top_y=0.126,
        r_bot_x=0.156,
        r_bot_y=0.108,
        segments=18,
        rings=10,
        bulge=0.08,
        material=mat_tshirt,
        parent=torso,
        location=(0, 0, 0.43),
    )

    # Jacket back shell & collar attached to torso
    create_jacket_back_and_collar(torso, mat_jacket, mat_tshirt)

    # Articulated Cloth Flaps (Left & Right) attached to torso
    create_jacket_flap("JacketFlapLeft", -1, torso, mat_jacket)
    create_jacket_flap("JacketFlapRight", 1, torso, mat_jacket)

    # Metallic Zipper Slider (animates smoothly from z=0.39 down to z=-0.06 when unzipping!)
    bpy.ops.mesh.primitive_cube_add(size=1.0)
    zip_slider = bpy.context.active_object
    zip_slider.name = "ZipperSlider"
    zip_slider.parent = torso
    zip_slider.scale = (0.016, 0.014, 0.032)
    zip_slider.location = (0.0, 0.145, 0.36)
    bpy.ops.object.transform_apply(scale=True)
    zip_slider.data.materials.append(mat_zipper)

    # Head pivot at top of torso (z=0.45 -> world z=1.47, head top ~1.73m)
    head_pivot = add_empty("Head", (0, 0, 0.45), parent=torso)
    create_head_and_hair(head_pivot, mat_skin, mat_hair)

    # Left & Right Arms (jacket sleeves + cuffs + hands)
    for side, tag in [(-1, "L"), (1, "R")]:
        shoulder = add_empty(f"Shoulder{tag}", (side * 0.215, -0.005, 0.395), parent=torso)
        # Shoulder cap sphere for clean crease
        bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.068)
        scap = bpy.context.active_object
        scap.name = f"ShoulderCap_{tag}"
        scap.parent = shoulder
        scap.location = (0, 0, -0.01)
        scap.data.materials.append(mat_jacket)
        set_smooth(scap)

        # Upper sleeve (length 0.29m)
        create_tapered_limb(
            f"UpperArmMesh_{tag}",
            length=0.29,
            r_top_x=0.064,
            r_top_y=0.066,
            r_bot_x=0.056,
            r_bot_y=0.058,
            segments=14,
            rings=8,
            bulge=0.06,
            material=mat_jacket,
            parent=shoulder,
        )

        # Elbow / Forearm sleeve (length 0.27m)
        elbow = add_empty(f"Elbow{tag}", (0, 0, -0.29), parent=shoulder)
        create_tapered_limb(
            f"ForearmMesh_{tag}",
            length=0.26,
            r_top_x=0.056,
            r_top_y=0.058,
            r_bot_x=0.044,
            r_bot_y=0.046,
            segments=14,
            rings=8,
            bulge=0.04,
            material=mat_jacket,
            parent=elbow,
        )
        # Ribbed elastic jacket cuff
        create_tapered_limb(
            f"CuffMesh_{tag}",
            length=0.036,
            r_top_x=0.046,
            r_top_y=0.048,
            r_bot_x=0.040,
            r_bot_y=0.042,
            segments=14,
            rings=3,
            bulge=0.0,
            material=mat_shoe_accent,
            parent=elbow,
            location=(0, 0, -0.24),
        )

        # Hand pivot at wrist (z=-0.275)
        hand = add_empty(f"Hand{tag}", (0, 0, -0.275), parent=elbow)
        create_hand(f"Hand{tag}", side, hand, mat_skin)

    # Left & Right Legs (denim jeans + everyday sneakers!)
    for side, tag in [(-1, "L"), (1, "R")]:
        hip_j = add_empty(f"Hip{tag}", (side * 0.098, 0.0, -0.04), parent=hips)
        # Thigh (length 0.42m)
        create_tapered_limb(
            f"ThighMesh_{tag}",
            length=0.42,
            r_top_x=0.088,
            r_top_y=0.094,
            r_bot_x=0.068,
            r_bot_y=0.072,
            segments=16,
            rings=10,
            bulge=0.06,
            material=mat_jeans,
            parent=hip_j,
        )
        # Knee / Shin (length 0.40m -> ankle at Z = 0.94 - 0.04 - 0.42 - 0.40 = 0.08m!)
        knee = add_empty(f"Knee{tag}", (0, 0, -0.42), parent=hip_j)
        create_tapered_limb(
            f"ShinMesh_{tag}",
            length=0.40,
            r_top_x=0.068,
            r_top_y=0.072,
            r_bot_x=0.056,
            r_bot_y=0.060,
            segments=16,
            rings=10,
            bulge=0.05,
            material=mat_jeans,
            parent=knee,
        )
        # Foot / Normal Sneaker (sole bottom at local z=-0.088 -> world z≈0.0)
        foot = add_empty(f"Foot{tag}", (0, 0.01, -0.392), parent=knee)
        create_sneaker(f"Sneaker{tag}", side, foot, mat_shoe_upper, mat_shoe_sole, mat_shoe_accent)

    # Export clean GLB with textures embedded
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_yup=True,
    )
    print(f"Exported Dreamer character to {OUT_GLB}")


if __name__ == "__main__":
    build_character()
