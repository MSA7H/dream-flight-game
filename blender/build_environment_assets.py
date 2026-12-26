"""
Blender 4.0 procedural environment asset generator for the Iraqi nighttime neighborhood:
- iraqi_house_a.glb (Yellow Baghdadi brick two-story courtyard house + flat rooftop + water tank + dish)
- iraqi_house_b.glb (Warm cream stucco two-story Iraqi home + balcony + arches + rooftop details)
- iraqi_house_c.glb (Sand-ochre two-story neighborhood home with shuttered shopfront + balcony)
- streetlight_iraqi.glb (8.6m streetlamp with curved gooseneck amber sodium luminaire + utility crossarm)
- date_palm.glb (Authentic curved Iraqi date palm with textured trunk rings & arching pinnate fronds)
- parked_car.glb (Detailed neighborhood sedan parked along the curb)
"""

import math
import os
import random
import bpy
import bmesh
from mathutils import Vector, Euler

TEX_DIR = "/home/antigravity/dream-flight/public/textures"
OUT_DIR = "/home/antigravity/dream-flight/public/models"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(
    name,
    color=(0.5, 0.5, 0.5, 1.0),
    roughness=0.75,
    metallic=0.0,
    emission=None,
    emission_strength=0.0,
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
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    if albedo_tex or normal_tex or rough_tex:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (uv_scale, uv_scale, uv_scale)
        nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])

        if albedo_tex and os.path.exists(albedo_tex):
            img = bpy.data.images.load(albedo_tex, check_existing=True)
            t = nt.nodes.new("ShaderNodeTexImage")
            t.image = img
            nt.links.new(mp.outputs["Vector"], t.inputs["Vector"])
            # Optionally tint via color if not neutral white
            if color[:3] != (1.0, 1.0, 1.0):
                mix = nt.nodes.new("ShaderNodeMix")
                mix.data_type = "RGBA"
                mix.blend_type = "MULTIPLY"
                mix.inputs["Factor"].default_value = 0.85
                mix.inputs[7].default_value = color
                nt.links.new(t.outputs["Color"], mix.inputs[6])
                nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
            else:
                nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
            if emission is not None and emission_strength > 0:
                nt.links.new(t.outputs["Color"], bsdf.inputs["Emission Color"])

        if rough_tex and os.path.exists(rough_tex):
            img_r = bpy.data.images.load(rough_tex, check_existing=True)
            img_r.colorspace_settings.name = "Non-Color"
            tr = nt.nodes.new("ShaderNodeTexImage")
            tr.image = img_r
            nt.links.new(mp.outputs["Vector"], tr.inputs["Vector"])
            nt.links.new(tr.outputs["Color"], bsdf.inputs["Roughness"])

        if normal_tex and os.path.exists(normal_tex):
            img_n = bpy.data.images.load(normal_tex, check_existing=True)
            img_n.colorspace_settings.name = "Non-Color"
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = img_n
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nm.inputs["Strength"].default_value = 0.9
            nt.links.new(mp.outputs["Vector"], tn.inputs["Vector"])
            nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
            nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def add_box(name, cx, cy, cz, sx, sy, sz, mat, uv_tile_meters=2.6, rot=(0, 0, 0)):
    """Creates a clean UV-mapped box centered at (cx, cy, cz) with dimensions (sx, sy, sz) in meters."""
    mesh = bpy.data.meshes.new(name + "_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    uv_layer = bm.loops.layers.uv.new("UVMap")

    # Scale vertices directly so UVs match real world meters!
    for v in bm.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz

    bm.faces.ensure_lookup_table()
    for f in bm.faces:
        n = f.normal
        for loop in f.loops:
            co = loop.vert.co
            if abs(n.z) > 0.7:
                u, v = co.x / uv_tile_meters, co.y / uv_tile_meters
            elif abs(n.x) > 0.7:
                u, v = co.y / uv_tile_meters, co.z / uv_tile_meters
            else:
                u, v = co.x / uv_tile_meters, co.z / uv_tile_meters
            loop[uv_layer].uv = (u, v)

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    obj.location = (cx, cy, cz)
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    return obj


def add_window_plane(name, cx, cy, cz, width, height, facing_y_sign, mat_win, mat_frame):
    """Adds a recessed framed window with warm glowing curtain/grille texture facing +Y or -Y."""
    # Frame border
    depth = 0.14
    add_box(f"{name}_FrameTop", cx, cy, cz + height * 0.5 + 0.04, width + 0.14, depth, 0.08, mat_frame)
    add_box(f"{name}_FrameBot", cx, cy + facing_y_sign * 0.04, cz - height * 0.5 - 0.05, width + 0.22, depth + 0.08, 0.10, mat_frame)
    add_box(f"{name}_FrameL", cx - width * 0.5 - 0.04, cy, cz, 0.08, depth, height, mat_frame)
    add_box(f"{name}_FrameR", cx + width * 0.5 + 0.04, cy, cz, 0.08, depth, height, mat_frame)

    # Lit glass plane with 0..1 exact UV
    mesh = bpy.data.meshes.new(name + "_GlassMesh")
    obj = bpy.data.objects.new(name + "_Glass", mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    hw, hh = width * 0.5, height * 0.5
    v1 = bm.verts.new((-hw, 0, -hh))
    v2 = bm.verts.new((hw, 0, -hh))
    v3 = bm.verts.new((hw, 0, hh))
    v4 = bm.verts.new((-hw, 0, hh))
    verts = (v1, v2, v3, v4) if facing_y_sign < 0 else (v2, v1, v4, v3)
    f = bm.faces.new(verts)
    for loop, uv in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        loop[uv_layer].uv = uv
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj.location = (cx, cy + facing_y_sign * 0.02, cz)
    obj.data.materials.append(mat_win)
    return obj


def add_cylinder(name, cx, cy, cz, radius, height, segments, mat, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=segments, radius=radius, depth=height, location=(cx, cy, cz), rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def add_rooftop_props(roof_z, x_offset, y_offset, mat_tank, mat_iron, mat_dish, mat_ac):
    """Adds iconic Iraqi rooftop details: water tank on iron stand, satellite dish, AC condenser."""
    # Cylindrical Polyethylene Water Tank (تانكي ماء) on iron stand
    tx, ty = x_offset, y_offset
    stand_h = 0.55
    for dx in (-0.42, 0.42):
        for dy in (-0.42, 0.42):
            add_box(f"TankLeg_{dx}_{dy}", tx + dx, ty + dy, roof_z + stand_h * 0.5, 0.06, 0.06, stand_h, mat_iron)
    add_box("TankPlatform", tx, ty, roof_z + stand_h, 1.05, 1.05, 0.06, mat_iron)
    add_cylinder("WaterTankBody", tx, ty, roof_z + stand_h + 0.72, 0.56, 1.38, 18, mat_tank)
    add_cylinder("WaterTankLid", tx, ty, roof_z + stand_h + 1.44, 0.24, 0.12, 12, mat_iron)

    # Parabolic Satellite Dish (صحن ستلايت)
    sx, sy = -x_offset * 0.85, y_offset * 0.65
    add_cylinder("DishMast", sx, sy, roof_z + 0.45, 0.035, 0.9, 10, mat_iron)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=0.58)
    dish = bpy.context.active_object
    dish.name = "SatelliteDish"
    bm = bmesh.new()
    bm.from_mesh(dish.data)
    del_v = [v for v in bm.verts if v.co.z > -0.22]
    bmesh.ops.delete(bm, geom=del_v, context="VERTS")
    bm.to_mesh(dish.data)
    bm.free()
    dish.location = (sx, sy, roof_z + 0.95)
    dish.rotation_euler = (math.radians(-52), 0, math.radians(28))
    dish.data.materials.append(mat_dish)
    for p in dish.data.polygons:
        p.use_smooth = True

    # Split-AC Outdoor Condenser Unit (سبلت)
    ax, ay = x_offset * 0.2, -y_offset * 0.7
    add_box("AC_Unit", ax, ay, roof_z + 0.34, 0.86, 0.34, 0.62, mat_ac)
    add_cylinder("AC_FanGrill", ax - 0.14, ay + 0.175, roof_z + 0.34, 0.22, 0.03, 14, mat_iron, rot=(math.radians(90), 0, 0))


def add_railing(name, x0, x1, y, z_bot, height, mat_iron):
    """Adds an iron balcony railing spanning x0..x1 at y."""
    length = abs(x1 - x0)
    mx = 0.5 * (x0 + x1)
    add_box(f"{name}_TopBar", mx, y, z_bot + height, length, 0.05, 0.05, mat_iron)
    add_box(f"{name}_BotBar", mx, y, z_bot + 0.08, length, 0.04, 0.04, mat_iron)
    count = max(3, int(length / 0.28))
    for i in range(count + 1):
        px = x0 + (x1 - x0) * (i / count)
        add_box(f"{name}_Post_{i}", px, y, z_bot + height * 0.5, 0.035, 0.035, height, mat_iron)


def common_house_materials():
    m_brick = make_mat(
        "Mat_IraqiBrick",
        color=(1.0, 0.96, 0.90, 1.0),
        roughness=0.88,
        albedo_tex=os.path.join(TEX_DIR, "iraqi_brick_albedo.jpg"),
        normal_tex=os.path.join(TEX_DIR, "iraqi_brick_normal.png"),
        rough_tex=os.path.join(TEX_DIR, "iraqi_brick_roughness.jpg"),
    )
    m_stucco = make_mat(
        "Mat_IraqiStucco",
        color=(1.0, 0.97, 0.92, 1.0),
        roughness=0.86,
        albedo_tex=os.path.join(TEX_DIR, "iraqi_stucco_albedo.jpg"),
        normal_tex=os.path.join(TEX_DIR, "iraqi_stucco_normal.png"),
        rough_tex=os.path.join(TEX_DIR, "iraqi_stucco_roughness.jpg"),
    )
    m_stucco_warm = make_mat(
        "Mat_IraqiStuccoWarm",
        color=(0.90, 0.77, 0.62, 1.0),
        roughness=0.85,
        albedo_tex=os.path.join(TEX_DIR, "iraqi_stucco_albedo.jpg"),
        normal_tex=os.path.join(TEX_DIR, "iraqi_stucco_normal.png"),
        rough_tex=os.path.join(TEX_DIR, "iraqi_stucco_roughness.jpg"),
    )
    m_concrete = make_mat(
        "Mat_ConcreteRoof",
        color=(0.64, 0.60, 0.54, 1.0),
        roughness=0.92,
        albedo_tex=os.path.join(TEX_DIR, "sidewalk_tiles_albedo.jpg"),
        normal_tex=os.path.join(TEX_DIR, "sidewalk_tiles_normal.png"),
    )
    m_iron = make_mat("Mat_DarkIron", color=(0.11, 0.10, 0.10, 1.0), roughness=0.48, metallic=0.72)
    m_gate = make_mat("Mat_GarageGate", color=(0.19, 0.16, 0.14, 1.0), roughness=0.52, metallic=0.65)
    m_trim = make_mat("Mat_LimestoneTrim", color=(0.82, 0.75, 0.65, 1.0), roughness=0.82)
    m_tank = make_mat("Mat_WaterTank", color=(0.74, 0.77, 0.78, 1.0), roughness=0.45, metallic=0.12)
    m_dish = make_mat("Mat_SatDish", color=(0.78, 0.78, 0.76, 1.0), roughness=0.55, metallic=0.25)
    m_ac = make_mat("Mat_ACUnit", color=(0.82, 0.80, 0.76, 1.0), roughness=0.60)
    m_win_lit = make_mat(
        "Mat_WindowLit",
        color=(1.0, 1.0, 1.0, 1.0),
        roughness=0.25,
        emission=(1.0, 0.76, 0.42, 1.0),
        emission_strength=1.9,
        albedo_tex=os.path.join(TEX_DIR, "window_lit.jpg"),
    )
    m_win_dim = make_mat(
        "Mat_WindowDim",
        color=(0.14, 0.15, 0.19, 1.0),
        roughness=0.18,
        metallic=0.1,
    )
    m_lantern = make_mat(
        "Mat_PorchLantern",
        color=(1.0, 0.86, 0.52, 1.0),
        roughness=0.2,
        emission=(1.0, 0.74, 0.30, 1.0),
        emission_strength=3.6,
    )
    return {
        "brick": m_brick,
        "stucco": m_stucco,
        "stucco_warm": m_stucco_warm,
        "concrete": m_concrete,
        "iron": m_iron,
        "gate": m_gate,
        "trim": m_trim,
        "tank": m_tank,
        "dish": m_dish,
        "ac": m_ac,
        "win_lit": m_win_lit,
        "win_dim": m_win_dim,
        "lantern": m_lantern,
    }


def export_glb(filename):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_yup=True,
    )
    print("Exported", path)


def build_house_a():
    """House A: Authentic Baghdadi Yellow-Brick Two-Story Iraqi Courtyard House.
    Footprint: X in [-5.4, +5.4] (10.8m wide), Y in [-6.0, +5.6] (front yard wall faces +Y = street).
    Roof surface at Z = 7.4m, parapet top at Z = 8.45m.
    """
    clear_scene()
    m = common_house_materials()

    # Main 2-story structure (X: -5.2..5.2, Y: -5.8..1.8, Z: 0..7.4)
    add_box("MainBody", 0.0, -2.0, 3.7, 10.4, 7.6, 7.4, m["brick"], uv_tile_meters=2.2)

    # Upper floor concrete cornice slab & projecting balcony over porch
    add_box("MidSlab", 0.0, 2.05, 3.68, 10.65, 0.7, 0.28, m["trim"])
    add_box("BalconySlab", 1.8, 2.55, 3.68, 5.4, 1.65, 0.24, m["concrete"])
    add_box("BalconyRoof", 1.8, 2.35, 7.36, 5.5, 1.35, 0.22, m["trim"])
    add_box("BalconyCol", 4.3, 3.22, 5.52, 0.28, 0.28, 3.5, m["stucco"])
    add_railing("BalconyRailFront", -0.8, 4.4, 3.32, 3.80, 0.96, m["iron"])
    add_railing("BalconyRailSideL", -0.8, -0.8, 2.55, 3.80, 0.96, m["iron"])

    # Porch overhang / carport canopy on ground left
    add_box("CarportCanopy", -2.6, 3.45, 3.05, 4.8, 3.4, 0.14, m["iron"])
    add_box("CarportPostL", -4.8, 4.95, 1.52, 0.14, 0.14, 3.05, m["iron"])
    add_box("CarportPostR", -0.4, 4.95, 1.52, 0.14, 0.14, 3.05, m["iron"])

    # Courtyard floor slab
    add_box("YardFloor", 0.0, 3.65, 0.08, 10.8, 3.8, 0.16, m["concrete"])

    # Perimeter yard wall (سياج الحوش) at Y = +5.45 facing street
    add_box("YardWallLeft", -4.7, 5.45, 1.15, 1.4, 0.34, 2.3, m["brick"])
    add_box("YardWallRight", 2.95, 5.45, 1.15, 4.9, 0.34, 2.3, m["brick"])
    add_box("YardWallCopingL", -4.7, 5.45, 2.34, 1.5, 0.42, 0.10, m["trim"])
    add_box("YardWallCopingR", 2.95, 5.45, 2.34, 5.0, 0.42, 0.10, m["trim"])
    # Side yard walls
    add_box("YardSideL", -5.28, 3.6, 1.15, 0.26, 3.7, 2.3, m["brick"])
    add_box("YardSideR", 5.28, 3.6, 1.15, 0.26, 3.7, 2.3, m["brick"])

    # Garage Iron Gate (باب كراج) between X = -4.0 and X = -0.5
    add_box("GarageGate", -2.25, 5.42, 1.08, 3.42, 0.10, 2.14, m["gate"])
    for gx in [-3.5, -2.25, -1.0]:
        add_box(f"GateRib_{gx}", gx, 5.49, 1.08, 0.08, 0.04, 2.1, m["iron"])
    # Pedestrian yard door at X = 0.25
    add_box("SmallGate", 0.18, 5.42, 1.06, 1.1, 0.10, 2.1, m["gate"])

    # Gate pillars with glowing warm amber porch lanterns!
    for px, tag in [(-4.05, "L"), (-0.45, "M"), (0.80, "R")]:
        add_box(f"GatePillar_{tag}", px, 5.48, 1.28, 0.42, 0.46, 2.56, m["trim"])
        if tag in ("L", "R"):
            bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.14, location=(px, 5.48, 2.72))
            lamp = bpy.context.active_object
            lamp.name = f"PorchLantern_{tag}"
            lamp.data.materials.append(m["lantern"])

    # Ground & Upper Floor Warm Windows facing street (+Y = 1.80)
    add_window_plane("Win_G_R", 2.6, 1.82, 1.95, 2.1, 1.45, 1, m["win_lit"], m["iron"])
    add_window_plane("Win_G_L", -2.2, 1.82, 1.95, 1.7, 1.35, 1, m["win_dim"], m["iron"])
    add_window_plane("Win_U_L", -2.7, 1.82, 5.55, 2.2, 1.45, 1, m["win_lit"], m["iron"])
    add_window_plane("Win_U_R", 2.0, 1.82, 5.45, 2.3, 1.85, 1, m["win_lit"], m["iron"])
    # Side windows
    add_window_plane("Win_Back", 0.0, -5.82, 5.5, 2.0, 1.35, -1, m["win_lit"], m["iron"])

    # Flat Rooftop Floor + Parapet Wall (ستارة السطح) at Z = 7.4..8.45
    add_box("RoofFloor", 0.0, -2.0, 7.42, 10.2, 7.4, 0.08, m["concrete"], uv_tile_meters=2.0)
    pw = 0.28
    ph = 1.05
    pz = 7.4 + ph * 0.5
    add_box("ParapetFront", 0.0, 1.66, pz, 10.4, pw, ph, m["brick"])
    add_box("ParapetBack", 0.0, -5.66, pz, 10.4, pw, ph, m["brick"])
    add_box("ParapetLeft", -5.06, -2.0, pz, pw, 7.6, ph, m["brick"])
    add_box("ParapetRight", 5.06, -2.0, pz, pw, 7.6, ph, m["brick"])
    # Coping cap
    add_box("CopingF", 0.0, 1.66, 8.48, 10.52, 0.36, 0.08, m["trim"])
    add_box("CopingB", 0.0, -5.66, 8.48, 10.52, 0.36, 0.08, m["trim"])

    # Rooftop Stairwell Kiosk (بيتونة الدرج)
    add_box("StairKiosk", -2.9, -3.5, 8.85, 3.2, 3.2, 2.9, m["stucco"])
    add_box("StairKioskRoof", -2.9, -3.5, 10.38, 3.48, 3.48, 0.18, m["trim"])
    add_box("StairDoor", -1.28, -3.5, 8.45, 0.10, 0.95, 2.0, m["iron"])

    # Rooftop water tank, satellite dish & AC condenser
    add_rooftop_props(7.46, 2.8, -3.8, m["tank"], m["iron"], m["dish"], m["ac"])

    export_glb("iraqi_house_a.glb")


def build_house_b():
    """House B: Cream Stucco Modern-Classic Two-Story Iraqi Home with Upper Recessed Terrace."""
    clear_scene()
    m = common_house_materials()

    # Main 2-story structure (Roof at Z = 7.8m, parapet at 8.9m)
    add_box("MainBody", 0.0, -1.9, 3.9, 10.6, 7.8, 7.8, m["stucco"], uv_tile_meters=2.8)
    # Warm stone architectural band & projecting frame around upper facade
    add_box("AccentFrameTop", 0.0, 2.15, 7.75, 10.85, 0.65, 0.38, m["stucco_warm"])
    add_box("AccentFrameMid", 0.0, 2.10, 3.88, 10.85, 0.52, 0.32, m["stucco_warm"])
    add_box("AccentPilasterL", -5.25, 2.10, 5.8, 0.55, 0.55, 3.85, m["stucco_warm"])
    add_box("AccentPilasterR", 5.25, 2.10, 5.8, 0.55, 0.55, 3.85, m["stucco_warm"])

    # Recessed upper balcony on left side with vertical architectural screen louvers
    add_box("UpperBalconyDeck", -2.3, 2.60, 3.88, 4.9, 1.35, 0.24, m["concrete"])
    add_railing("BalconyRail", -4.65, 0.05, 3.22, 4.0, 0.96, m["iron"])
    for lx in [0.6, 0.95, 1.3]:
        add_box(f"Louver_{lx}", lx, 2.45, 5.82, 0.12, 0.35, 3.8, m["stucco_warm"])

    # Yard floor & perimeter stucco courtyard wall
    add_box("YardFloor", 0.0, 3.7, 0.08, 10.8, 3.8, 0.16, m["concrete"])
    add_box("YardWallL", -3.4, 5.45, 1.18, 4.0, 0.34, 2.36, m["stucco"])
    add_box("YardWallR", 4.5, 5.45, 1.18, 1.8, 0.34, 2.36, m["stucco"])
    add_box("YardCapL", -3.4, 5.45, 2.40, 4.1, 0.42, 0.12, m["stucco_warm"])
    add_box("YardCapR", 4.5, 5.45, 2.40, 1.9, 0.42, 0.12, m["stucco_warm"])
    add_box("YardSideL", -5.28, 3.7, 1.18, 0.26, 3.6, 2.36, m["stucco"])
    add_box("YardSideR", 5.28, 3.7, 1.18, 0.26, 3.6, 2.36, m["stucco"])

    # Wide garage gate on right side
    add_box("GarageGate", 1.15, 5.42, 1.10, 3.55, 0.10, 2.18, m["gate"])
    add_box("SmallGate", -1.05, 5.42, 1.08, 1.05, 0.10, 2.12, m["gate"])
    for px, tag in [(-1.62, "L"), (3.02, "R")]:
        add_box(f"GatePillar_{tag}", px, 5.48, 1.34, 0.44, 0.46, 2.68, m["stucco_warm"])
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.14, location=(px, 5.48, 2.84))
        lamp = bpy.context.active_object
        lamp.name = f"Lantern_{tag}"
        lamp.data.materials.append(m["lantern"])

    # Warm windows
    add_window_plane("Win_G_L", -2.8, 2.02, 2.05, 2.4, 1.5, 1, m["win_lit"], m["iron"])
    add_window_plane("Win_G_R", 2.4, 2.02, 2.05, 1.9, 1.4, 1, m["win_lit"], m["iron"])
    add_window_plane("Win_U_L", -2.4, 2.02, 5.75, 2.5, 1.85, 1, m["win_lit"], m["iron"])
    add_window_plane("Win_U_R", 3.1, 2.02, 5.80, 2.0, 1.45, 1, m["win_dim"], m["iron"])

    # Rooftop & parapet (Z = 7.8..8.9)
    add_box("RoofFloor", 0.0, -1.9, 7.82, 10.4, 7.6, 0.08, m["concrete"])
    pz = 7.8 + 0.55
    add_box("ParapetF", 0.0, 1.86, pz, 10.6, 0.28, 1.1, m["stucco"])
    add_box("ParapetB", 0.0, -5.66, pz, 10.6, 0.28, 1.1, m["stucco"])
    add_box("ParapetL", -5.16, -1.9, pz, 0.28, 7.8, 1.1, m["stucco"])
    add_box("ParapetR", 5.16, -1.9, pz, 0.28, 7.8, 1.1, m["stucco"])

    # Stairwell tower on right-back
    add_box("StairKiosk", 2.9, -3.6, 9.3, 3.1, 3.1, 3.0, m["stucco_warm"])
    add_box("StairRoof", 2.9, -3.6, 10.88, 3.4, 3.4, 0.18, m["trim"])
    add_rooftop_props(7.86, -2.8, -3.7, m["tank"], m["iron"], m["dish"], m["ac"])

    export_glb("iraqi_house_b.glb")


def build_house_c():
    """House C: Neighborhood Two-Story Home with Ground Shuttered Corner Shop & Upper Balcony."""
    clear_scene()
    m = common_house_materials()

    # Main 2-story block closer to street front (typical Iraqi neighborhood shop-below / home-above)
    add_box("MainBody", 0.0, -0.4, 4.1, 10.6, 9.6, 8.2, m["stucco_warm"], uv_tile_meters=2.6)
    # Brick lower wainscoting
    add_box("LowerBrickFace", 0.0, 4.44, 1.85, 10.64, 0.14, 3.7, m["brick"], uv_tile_meters=2.2)

    # Shuttered neighborhood mini-market (محل مغلق بشتر معدني) on ground left
    add_box("ShopShutter", -2.2, 4.48, 1.45, 3.6, 0.16, 2.8, m["gate"])
    for sz in [0.4, 0.8, 1.2, 1.6, 2.0, 2.4]:
        add_box(f"ShutterSlat_{sz}", -2.2, 4.58, sz, 3.55, 0.04, 0.06, m["iron"])
    # Warm glowing shop sign awning above shutter
    add_box("ShopAwning", -2.2, 4.85, 3.18, 4.1, 0.9, 0.22, m["iron"])
    add_box("ShopLightBox", -2.2, 5.26, 3.42, 3.6, 0.18, 0.42, m["lantern"])

    # Residential wooden/iron side entrance on ground right
    add_box("HomeDoor", 3.1, 4.48, 1.2, 1.4, 0.16, 2.4, m["gate"])
    add_window_plane("Win_G_Mid", 0.9, 4.52, 1.95, 1.5, 1.25, 1, m["win_lit"], m["iron"])

    # Long second-floor cantilevered balcony across front
    add_box("BalconySlab", 0.0, 5.05, 3.92, 10.8, 1.45, 0.26, m["concrete"])
    add_railing("BalconyRail", -5.2, 5.2, 5.72, 4.05, 0.98, m["iron"])
    add_box("RoofOverhang", 0.0, 4.85, 8.15, 10.9, 1.05, 0.26, m["trim"])

    # Upper floor glowing windows
    add_window_plane("Win_U_1", -3.1, 4.42, 5.95, 2.2, 1.65, 1, m["win_lit"], m["iron"])
    add_window_plane("Win_U_2", 0.2, 4.42, 5.95, 2.1, 1.65, 1, m["win_lit"], m["iron"])
    add_window_plane("Win_U_3", 3.4, 4.42, 5.95, 1.9, 1.50, 1, m["win_dim"], m["iron"])

    # Flat rooftop + parapet (Z = 8.2..9.3)
    add_box("RoofFloor", 0.0, -0.4, 8.22, 10.4, 9.4, 0.08, m["concrete"])
    pz = 8.2 + 0.55
    add_box("ParapetF", 0.0, 4.26, pz, 10.6, 0.28, 1.1, m["brick"])
    add_box("ParapetB", 0.0, -5.06, pz, 10.6, 0.28, 1.1, m["brick"])
    add_box("ParapetL", -5.16, -0.4, pz, 0.28, 9.6, 1.1, m["brick"])
    add_box("ParapetR", 5.16, -0.4, pz, 0.28, 9.6, 1.1, m["brick"])

    add_box("StairKiosk", -3.0, -2.8, 9.75, 3.2, 3.4, 3.1, m["stucco"])
    add_box("StairRoof", -3.0, -2.8, 11.38, 3.5, 3.7, 0.18, m["trim"])
    add_rooftop_props(8.26, 2.6, -2.8, m["tank"], m["iron"], m["dish"], m["ac"])

    export_glb("iraqi_house_c.glb")


def build_streetlight():
    """Iconic 8.6m Iraqi neighborhood streetlight pole with curved gooseneck amber sodium luminaire
    and power-line crossarm with ceramic insulators.
    Arm extends toward +Y (into the street when placed on curb!).
    """
    clear_scene()
    mat_pole = make_mat("Mat_ConcretePole", color=(0.42, 0.40, 0.38, 1.0), roughness=0.82, metallic=0.18)
    mat_metal = make_mat("Mat_GalvSteel", color=(0.24, 0.25, 0.27, 1.0), roughness=0.45, metallic=0.78)
    mat_insulator = make_mat("Mat_CeramicInsulator", color=(0.76, 0.72, 0.66, 1.0), roughness=0.25)
    mat_bulb = make_mat(
        "Mat_SodiumLamp",
        color=(1.0, 0.85, 0.48, 1.0),
        roughness=0.15,
        emission=(1.0, 0.72, 0.24, 1.0),
        emission_strength=8.0,
    )

    # Concrete plinth base
    add_cylinder("PoleBase", 0, 0, 0.35, 0.19, 0.70, 12, mat_pole)

    # Tapered 8.5m pole shaft
    mesh = bpy.data.meshes.new("PoleShaft_Mesh")
    shaft = bpy.data.objects.new("PoleShaft", mesh)
    bpy.context.collection.objects.link(shaft)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=14, radius1=0.145, radius2=0.075, depth=8.2)
    for v in bm.verts:
        v.co.z += 4.45
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    shaft.data.materials.append(mat_pole)
    for p in shaft.data.polygons:
        p.use_smooth = True

    # Curved gooseneck arm extending toward +Y (out over the road!) from Z=7.9 to Z=8.65, Y=2.15
    arm_mesh = bpy.data.meshes.new("GooseneckArm_Mesh")
    arm = bpy.data.objects.new("GooseneckArm", arm_mesh)
    bpy.context.collection.objects.link(arm)
    bm = bmesh.new()
    segs = 10
    steps = 12
    r_pipe = 0.036
    rings = []
    for i in range(steps + 1):
        t = i / steps
        # Graceful parabolic arc up and out over the street
        y = t * 2.15
        z = 7.75 + 1.05 * math.sin(t * math.pi * 0.68)
        # tangent
        dy = 2.15
        dz = 1.05 * math.pi * 0.68 * math.cos(t * math.pi * 0.68)
        tang = Vector((0, dy, dz)).normalized()
        up = Vector((0, -tang.z, tang.y)).normalized()
        right = Vector((1, 0, 0))
        ring = []
        for j in range(segs):
            ang = (j / segs) * 2.0 * math.pi
            pt = Vector((0, y, z)) + (right * math.cos(ang) + up * math.sin(ang)) * r_pipe
            ring.append(bm.verts.new(pt))
        rings.append(ring)
    for i in range(steps):
        for j in range(segs):
            jn = (j + 1) % segs
            bm.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]))
    bm.normal_update()
    bm.to_mesh(arm_mesh)
    bm.free()
    arm.data.materials.append(mat_metal)
    for p in arm.data.polygons:
        p.use_smooth = True

    # Cobra-head sodium streetlamp housing at end of arm (Y=2.25, Z=8.62)
    add_box("LampHood", 0.0, 2.32, 8.66, 0.34, 0.72, 0.14, mat_metal, rot=(math.radians(-6), 0, 0))
    # Glowing amber sodium diffuser lens underneath
    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=1.0, location=(0.0, 2.34, 8.58))
    lens = bpy.context.active_object
    lens.name = "LampGlass"
    lens.scale = (0.14, 0.31, 0.07)
    bpy.ops.object.transform_apply(scale=True)
    lens.data.materials.append(mat_bulb)
    for p in lens.data.polygons:
        p.use_smooth = True

    # Utility crossarm at Z=6.7m with 3 ceramic insulators for overhead neighborhood wires!
    add_box("CrossArm", 0.0, -0.05, 6.72, 1.55, 0.09, 0.10, mat_metal)
    add_box("CrossBraceL", -0.35, -0.05, 6.45, 0.05, 0.04, 0.65, mat_metal, rot=(0, math.radians(38), 0))
    add_box("CrossBraceR", 0.35, -0.05, 6.45, 0.05, 0.04, 0.65, mat_metal, rot=(0, math.radians(-38), 0))
    for idx, ix in enumerate([-0.68, 0.0, 0.68]):
        add_cylinder(f"Insulator_{idx}", ix, -0.05, 6.84, 0.045, 0.14, 10, mat_insulator)

    export_glb("streetlight_iraqi.glb")


def build_date_palm():
    """Authentic Iraqi Date Palm (نخلة عراقية) with organically curved ringed trunk and arching pinnate fronds."""
    clear_scene()
    mat_trunk = make_mat("Mat_PalmTrunk", color=(0.24, 0.17, 0.11, 1.0), roughness=0.95)
    mat_frond = make_mat("Mat_PalmFrond", color=(0.11, 0.22, 0.10, 1.0), roughness=0.72, double_sided=True)
    mat_dates = make_mat("Mat_Dates", color=(0.56, 0.36, 0.11, 1.0), roughness=0.55)

    # Curved trunk with alternating bark rings (كرب النخل)
    mesh = bpy.data.meshes.new("PalmTrunk_Mesh")
    trunk = bpy.data.objects.new("PalmTrunk", mesh)
    bpy.context.collection.objects.link(trunk)
    bm = bmesh.new()
    segs = 12
    rings_n = 28
    height = 9.6
    rings = []
    for i in range(rings_n + 1):
        t = i / rings_n
        z = t * height
        # Gentle iconic curve
        cx = 0.55 * math.sin(t * math.pi * 0.85) * t
        cy = 0.22 * math.sin(t * math.pi * 0.65) * t
        # Sawtooth bark ridge radius (diamond leaf bases)
        base_r = 0.34 * (1.0 - 0.38 * t) + (0.14 if t < 0.08 else 0.0)
        ridge = 0.045 * (1.0 if (i % 2 == 0) else -0.4)
        r = base_r + ridge
        ring = []
        for j in range(segs):
            ang = (j / segs) * 2.0 * math.pi + (0.15 if i % 2 else 0.0)
            ring.append(bm.verts.new((cx + math.cos(ang) * r, cy + math.sin(ang) * r, z)))
        rings.append(ring)

    for i in range(rings_n):
        for j in range(segs):
            jn = (j + 1) % segs
            bm.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]))
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    trunk.data.materials.append(mat_trunk)

    # Crown top center
    crown_x = 0.55 * math.sin(math.pi * 0.85)
    crown_y = 0.22 * math.sin(math.pi * 0.65)
    crown_z = height

    # Crown heart & date clusters
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.40, location=(crown_x, crown_y, crown_z))
    heart = bpy.context.active_object
    heart.name = "PalmCrownHeart"
    heart.data.materials.append(mat_trunk)

    for k in range(5):
        ang = k * (2.0 * math.pi / 5.0)
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=8,
            ring_count=6,
            radius=0.22,
            location=(crown_x + math.cos(ang) * 0.42, crown_y + math.sin(ang) * 0.42, crown_z - 0.35),
        )
        dc = bpy.context.active_object
        dc.scale = (0.7, 0.7, 1.35)
        bpy.ops.object.transform_apply(scale=True)
        dc.data.materials.append(mat_dates)

    # 22 Arching Pinnate Palm Fronds (سعف النخل) in 3 tiers — single combined mesh for blazing draw performance!
    f_mesh = bpy.data.meshes.new("PalmFronds_Mesh")
    fronds_obj = bpy.data.objects.new("PalmFronds", f_mesh)
    bpy.context.collection.objects.link(fronds_obj)
    bm = bmesh.new()

    tiers = [
        (7, 3.6, 0.32, -0.35),   # Lower drooping fronds
        (9, 3.9, 0.68, 0.20),    # Mid sweeping fronds
        (6, 3.1, 1.05, 0.52),    # Upper young arching fronds
    ]
    rng = random.Random(42)
    for count, length, lift, z_off in tiers:
        for idx in range(count):
            az = (idx / count) * 2.0 * math.pi + rng.uniform(-0.18, 0.18)
            f_len = length * rng.uniform(0.9, 1.12)
            dir_v = Vector((math.cos(az), math.sin(az), 0.0))
            side_v = Vector((-math.sin(az), math.cos(az), 0.0))
            origin = Vector((crown_x, crown_y, crown_z + z_off))

            # Build curved central spine + paired V-angled leaflet ribbons along spine
            spine_pts = []
            n_seg = 11
            for s in range(n_seg + 1):
                t = s / n_seg
                r_dist = t * f_len
                # Graceful upward then drooping parabolic arch
                z_curve = r_dist * lift - (t * t) * (1.85 if lift < 0.8 else 1.25)
                spine_pts.append(origin + dir_v * r_dist + Vector((0, 0, z_curve)))

            # Create segmented broad frond ribbon + feathered leaflets
            for s in range(1, n_seg):
                t = s / n_seg
                p0 = spine_pts[s - 1]
                p1 = spine_pts[s]
                p2 = spine_pts[s + 1]
                leaf_w = 0.78 * math.sin(t * math.pi) * (1.0 - 0.15 * t)
                droop = 0.24 * leaf_w
                # Left leaflet blade
                v_base0 = bm.verts.new(p0)
                v_base1 = bm.verts.new(p1)
                v_tipL = bm.verts.new(0.5 * (p1 + p2) + side_v * leaf_w + Vector((0, 0, -droop)))
                v_tipR = bm.verts.new(0.5 * (p1 + p2) - side_v * leaf_w + Vector((0, 0, -droop)))
                bm.faces.new((v_base0, v_base1, v_tipL))
                bm.faces.new((v_base1, v_base0, v_tipR))
                # Extra denser feather blade slightly offset
                v_mid = bm.verts.new(0.5 * (p0 + p1))
                v_tipL2 = bm.verts.new(p1 + side_v * (leaf_w * 0.88) + Vector((0, 0, -droop * 0.6)))
                v_tipR2 = bm.verts.new(p1 - side_v * (leaf_w * 0.88) + Vector((0, 0, -droop * 0.6)))
                bm.faces.new((v_mid, v_base1, v_tipL2))
                bm.faces.new((v_base1, v_mid, v_tipR2))

    bm.normal_update()
    bm.to_mesh(f_mesh)
    bm.free()
    fronds_obj.data.materials.append(mat_frond)

    export_glb("date_palm.glb")


def build_parked_car():
    """Realistic classic neighborhood sedan (~4.35m long along Y, 1.76m wide along X)."""
    clear_scene()
    mat_paint = make_mat("Mat_CarPaint", color=(0.52, 0.47, 0.40, 1.0), roughness=0.28, metallic=0.42)
    mat_glass = make_mat("Mat_CarGlass", color=(0.06, 0.08, 0.11, 1.0), roughness=0.08, metallic=0.15)
    mat_trim = make_mat("Mat_CarTrim", color=(0.09, 0.09, 0.10, 1.0), roughness=0.62)
    mat_tire = make_mat("Mat_CarTire", color=(0.06, 0.06, 0.06, 1.0), roughness=0.88)
    mat_rim = make_mat("Mat_CarRim", color=(0.72, 0.73, 0.75, 1.0), roughness=0.30, metallic=0.85)
    mat_head = make_mat("Mat_Headlight", color=(0.95, 0.92, 0.82, 1.0), roughness=0.15, emission=(0.9, 0.82, 0.65, 1.0), emission_strength=0.3)
    mat_tail = make_mat("Mat_Taillight", color=(0.72, 0.08, 0.06, 1.0), roughness=0.20, emission=(0.8, 0.08, 0.05, 1.0), emission_strength=0.45)

    # Lower body chassis with beveled silhouette
    body = add_box("CarBodyLower", 0.0, 0.0, 0.58, 1.74, 4.30, 0.56, mat_paint)
    bev = body.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.08
    bev.segments = 2
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.modifier_apply(modifier=bev.name)
    for p in body.data.polygons:
        p.use_smooth = True

    # Tapered cabin greenhouse
    mesh = bpy.data.meshes.new("CarCabin_Mesh")
    cabin = bpy.data.objects.new("CarCabin", mesh)
    bpy.context.collection.objects.link(cabin)
    bm = bmesh.new()
    # Bottom ring at z=0.84, top roof at z=1.38
    b_pts = [(-0.78, -1.12, 0.84), (0.78, -1.12, 0.84), (0.78, 0.92, 0.84), (-0.78, 0.92, 0.84)]
    t_pts = [(-0.62, -0.72, 1.38), (0.62, -0.72, 1.38), (0.62, 0.42, 1.38), (-0.62, 0.42, 1.38)]
    bv = [bm.verts.new(p) for p in b_pts]
    tv = [bm.verts.new(p) for p in t_pts]
    for i in range(4):
        ni = (i + 1) % 4
        bm.faces.new((bv[i], bv[ni], tv[ni], tv[i]))
    bm.faces.new(tv)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    cabin.data.materials.append(mat_paint)

    # Recessed dark windshield & side glass bands
    add_box("WindshieldF", 0.0, 0.69, 1.12, 1.32, 0.52, 0.06, mat_glass, rot=(math.radians(46), 0, 0))
    add_box("WindshieldR", 0.0, -0.94, 1.12, 1.32, 0.46, 0.06, mat_glass, rot=(math.radians(-52), 0, 0))
    add_box("SideGlassL", -0.71, -0.14, 1.11, 0.05, 1.48, 0.42, mat_glass, rot=(0, math.radians(-14), 0))
    add_box("SideGlassR", 0.71, -0.14, 1.11, 0.05, 1.48, 0.42, mat_glass, rot=(0, math.radians(14), 0))

    # Front & rear bumpers + grille + lights
    add_box("BumperF", 0.0, 2.18, 0.38, 1.78, 0.16, 0.18, mat_trim)
    add_box("BumperR", 0.0, -2.18, 0.38, 1.78, 0.16, 0.18, mat_trim)
    add_box("FrontGrille", 0.0, 2.16, 0.62, 0.96, 0.06, 0.20, mat_trim)
    for sx in (-0.64, 0.64):
        add_box(f"Headlight_{sx}", sx, 2.15, 0.64, 0.34, 0.08, 0.18, mat_head)
        add_box(f"Taillight_{sx}", sx, -2.15, 0.64, 0.36, 0.08, 0.18, mat_tail)

    # 4 Wheels
    for wx in (-0.82, 0.82):
        for wy in (-1.34, 1.34):
            add_cylinder(f"Tire_{wx}_{wy}", wx, wy, 0.32, 0.32, 0.22, 18, mat_tire, rot=(0, math.radians(90), 0))
            add_cylinder(f"Rim_{wx}_{wy}", wx + (0.04 if wx > 0 else -0.04), wy, 0.32, 0.20, 0.18, 14, mat_rim, rot=(0, math.radians(90), 0))

    export_glb("parked_car.glb")


if __name__ == "__main__":
    build_house_a()
    build_house_b()
    build_house_c()
    build_streetlight()
    build_date_palm()
    build_parked_car()
    print("All environment GLB assets generated successfully!")
