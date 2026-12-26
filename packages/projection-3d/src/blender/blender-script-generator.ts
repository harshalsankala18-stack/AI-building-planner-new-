import type { BuildingScene } from "../building-scene-projector";
import { MEP_MATERIALS } from '@ai-floor-planner/core';

export interface BlenderScriptOptions {
  readonly furnitureAssetDir?: string;
  readonly furnitureAssets?: Readonly<Record<string, string>>;
  readonly renderPreviewPath?: string;
  readonly renderPreviews?: boolean;
}

/** No executable input interpolation: canonical scene and paths are JSON string literals. */
export function generateBlenderScript(
  scene: BuildingScene,
  outputDirectory: string,
  options: BlenderScriptOptions = {},
): string {
  return (
    "SCENE_JSON = " +
    JSON.stringify(JSON.stringify(scene)) +
    "\nOUTPUT_DIRECTORY = " +
    JSON.stringify(outputDirectory) +
    "\nFURNITURE_ASSET_DIR = " +
    JSON.stringify(options.furnitureAssetDir ?? "") +
    "\nFURNITURE_ASSET_MAP = " +
    JSON.stringify(JSON.stringify(options.furnitureAssets ?? {})) +
    "\nRENDER_PREVIEW_PATH = " +
    JSON.stringify(options.renderPreviewPath ?? "") +
    "\nRENDER_PREVIEWS = " +
    (options.renderPreviews ? "True" : "False") +
    "\nMEP_MATERIAL_JSON = " +
    JSON.stringify(JSON.stringify(MEP_MATERIALS)) +
    "\n" +
    BLENDER_PROGRAM
  );
}

const BLENDER_PROGRAM = String.raw`
import bpy
import bmesh
import json
import math
import os
from mathutils import Matrix, Vector

data = json.loads(SCENE_JSON)
furniture_asset_map = json.loads(FURNITURE_ASSET_MAP)
os.makedirs(OUTPUT_DIRECTORY, exist_ok=True)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.length_unit = 'MILLIMETERS'
scene.unit_settings.scale_length = 0.001
for engine in ('CYCLES', 'BLENDER_EEVEE_NEXT', 'BLENDER_EEVEE'):
    try:
        scene.render.engine = engine
        break
    except (TypeError, ValueError, RuntimeError):
        continue
else:
    raise RuntimeError('No supported Cycles/EEVEE render engine')
if scene.render.engine == 'CYCLES':
    scene.cycles.samples = 32
scene.render.resolution_x = 1600
scene.render.resolution_y = 1200
scene.render.resolution_percentage = 100
scene.world.use_nodes = True
world_nodes = scene.world.node_tree.nodes
sky = world_nodes.new('ShaderNodeTexSky')
sky_types = {item.identifier for item in sky.bl_rna.properties['sky_type'].enum_items}
sky.sky_type = 'MULTIPLE_SCATTERING' if 'MULTIPLE_SCATTERING' in sky_types else 'NISHITA'
sky.sun_elevation = math.radians(38)
scene.world.node_tree.links.new(sky.outputs['Color'], world_nodes.get('Background').inputs['Color'])
world_nodes.get('Background').inputs['Strength'].default_value = 0.25
sun_data = bpy.data.lights.new('Architectural Sun', 'SUN')
sun_data.energy = 3.0
sun_data.angle = math.radians(3)
sun = bpy.data.objects.new('Architectural Sun', sun_data)
scene.collection.objects.link(sun)
sun.rotation_euler = (math.radians(25), math.radians(-30), math.radians(-25))

def material(name, color, roughness=0.7, metallic=0.0, transmission=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    p = mat.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color, 1.0)
    if 'Roughness' in p.inputs:
        p.inputs['Roughness'].default_value = roughness
    if 'Metallic' in p.inputs:
        p.inputs['Metallic'].default_value = metallic
    if 'Transmission Weight' in p.inputs:
        p.inputs['Transmission Weight'].default_value = transmission
    elif 'Transmission' in p.inputs:
        p.inputs['Transmission'].default_value = transmission
    if 'IOR' in p.inputs:
        p.inputs['IOR'].default_value = 1.52
    return mat

materials = {
    'MAT_Wall_Exterior': material('MAT_Wall_Exterior', (0.83, 0.76, 0.66), 0.82),
    'MAT_Wall_Interior': material('MAT_Wall_Interior', (0.88, 0.87, 0.82), 0.85),
    'MAT_Concrete_Structural': material('MAT_Concrete_Structural', (0.38, 0.39, 0.40), 0.9),
    'MAT_Glass_Aperture': material('MAT_Glass_Aperture', (0.90, 0.96, 1.0), 0.05, transmission=1.0),
    'MAT_Metal_Railing': material('MAT_Metal_Railing', (0.055, 0.065, 0.075), 0.26, metallic=0.82),
    'MAT_Floor_Tile': material('MAT_Floor_Tile', (0.72, 0.68, 0.59), 0.38),
    'MAT_Floor_Wet': material('MAT_Floor_Wet', (0.36, 0.47, 0.49), 0.52),
    'MAT_Door': material('MAT_Door', (0.22, 0.105, 0.045), 0.6),
    'MAT_Furniture_Unavailable': material('MAT_Furniture_Unavailable', (0.85, 0.08, 0.04), 0.55),
}
def srgb_to_linear(value):
    return value/12.92 if value<=0.04045 else ((value+0.055)/1.055)**2.4
for name, spec in json.loads(MEP_MATERIAL_JSON).items():
    color = tuple(srgb_to_linear(int(spec['color'][i:i+2],16)/255.0) for i in (1,3,5))
    materials[name] = material(name, color, spec['roughness'], spec['metalness'])
# Real packed image textures survive glTF export; unsupported procedural-only nodes do not.
for key in ('MAT_Wall_Exterior', 'MAT_Concrete_Structural', 'MAT_Floor_Tile', 'MAT_Floor_Wet'):
    mat = materials[key]
    p = mat.node_tree.nodes.get('Principled BSDF')
    color = tuple(p.inputs['Base Color'].default_value)[:3]
    image = bpy.data.images.new(key + '_Albedo', width=64, height=64, alpha=True)
    pixels = []
    for y in range(64):
        for x in range(64):
            grout = key.startswith('MAT_Floor') and (x < 2 or y < 2)
            grain = 0.96 + 0.08 * (((x*17+y*31) % 97)/96.0)
            pixels.extend([v * (0.55 if grout else grain) for v in color] + [1.0])
    image.pixels.foreach_set(pixels)
    image.pack()
    texture = mat.node_tree.nodes.new('ShaderNodeTexImage')
    texture.image = image
    mat.node_tree.links.new(texture.outputs['Color'], p.inputs['Base Color'])

root = bpy.data.objects.new('Canonical Building (mm)', None)
root['buildingId'] = data['buildingId']
root['canonicalRevision'] = data['canonicalRevision']
scene.collection.objects.link(root)
floor_objects = {f['id']: [] for f in data['floors']}
collections = {}
for f in data['floors']:
    collection = bpy.data.collections.new(f['name'])
    # Defer linking floor collections into scene.collection until mesh/boolean construction completes (avoids O(N^2) depsgraph updates).
    collections[f['id']] = collection

bool_work_col = bpy.data.collections.new('_BoolWork')
scene.collection.children.link(bool_work_col)

def mesh_object(name, geometry, collection):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(geometry['vertices'], [], geometry['faces'])
    mesh.validate(verbose=False)
    mesh.update()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.0001)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    return obj

boolean_count = 0
max_boolean_relative_volume_error = 0.0
mesh_object_count = 0
for node in data['meshes']:
    has_bool = bool(node.get('boolean'))
    target_col = collections[node['floorId']]
    obj = mesh_object(node['id'], node.get('boolean', {}).get('base', node['geometry']), bool_work_col if has_bool else target_col)
    obj.parent = root
    for key in ('sourceEntityId', 'floorId', 'buildingId', 'canonicalRevision', 'kind', 'provenance'):
        obj[key] = node[key]
    obj.data.materials.append(materials[node['material']])
    if has_bool:
        bpy.context.view_layer.objects.active = obj
        for index, cutter_data in enumerate(node.get('boolean', {}).get('cutters', [])):
            cutter = mesh_object('temporary_cut', cutter_data, bool_work_col)
            modifier = obj.modifiers.new('Canonical opening or vertical void', 'BOOLEAN')
            modifier.operation = 'DIFFERENCE'
            modifier.solver = 'EXACT'
            modifier.object = cutter
            bpy.ops.object.modifier_apply(modifier=modifier.name)
            bpy.data.objects.remove(cutter, do_unlink=True)
            boolean_count += 1
        bool_work_col.objects.unlink(obj)
        target_col.objects.link(obj)
    if node.get('boolean'):
        # Verify actual Blender Boolean output against the independently tessellated derived mesh.
        vertices = node['geometry']['vertices']
        origin = vertices[0]
        terms = []
        for face in node['geometry']['faces']:
            a, b, c = ([vertices[i][j]-origin[j] for j in range(3)] for i in face)
            terms.append((a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6.0)
        expected = abs(math.fsum(terms))
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        actual = abs(bm.calc_volume(signed=True))
        manifold = all(e.is_manifold for e in bm.edges)
        bm.free()
        error = abs(actual-expected)/max(expected,1.0)
        max_boolean_relative_volume_error = max(error,max_boolean_relative_volume_error)
        if not manifold or error > 0.00002:
            raise RuntimeError('Boolean mesh validation failed: '+node['id']+' relative error '+str(error))
    # World-aligned box UVs in mm: one tile per 600 mm, wet tiles per 300 mm.
    uv = obj.data.uv_layers.new(name='Canonical_mm_UV')
    tile = 300 if node['material'] == 'MAT_Floor_Wet' else 600
    for poly in obj.data.polygons:
        axis = max(range(3), key=lambda a: abs(poly.normal[a]))
        axes = [a for a in range(3) if a != axis]
        for li in poly.loop_indices:
            co = obj.data.vertices[obj.data.loops[li].vertex_index].co
            uv.data[li].uv = (co[axes[0]]/tile, co[axes[1]]/tile)
    floor_objects[node['floorId']].append(obj)
    mesh_object_count += 1

def create_unavailable_furniture_proxy(item, target_collection, reason):
    sf = float(item.get('scaleFactor', 1.0) or 1.0)
    tw = max(float(item['dimensionsMm']['width']) * sf, 10.0)
    td = max(float(item['dimensionsMm']['depth']) * sf, 10.0)
    th = max(float(item['dimensionsMm']['height']) * sf, 10.0)
    mesh = bpy.data.meshes.new(item['id'])
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= tw
        v.co.y *= td
        v.co.z = (v.co.z + 0.5) * th
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(item['id'], mesh)
    target_collection.objects.link(obj)
    obj.data.materials.append(materials['MAT_Furniture_Unavailable'])
    obj['unavailableReason'] = reason
    return obj

swatch_mat_cache = {}
def apply_furniture_swatch(obj, item):
    mat_spec = item.get('material')
    if not mat_spec:
        return
    asset_id = str(item.get('assetId') or '').lower()
    sanitary_or_appliance = any(tok in asset_id for tok in ('toilet', 'wc', 'basin', 'shower', 'refrigerator', 'light', 'fan', 'sconce'))
    if sanitary_or_appliance and not mat_spec.get('isCustomColor'):
        return
    hex_str = str(mat_spec.get('hex') or '#C29B6C').lstrip('#')
    if len(hex_str) != 6:
        return
    rgb = tuple(srgb_to_linear(int(hex_str[i:i+2], 16) / 255.0) for i in (0, 2, 4))
    rough = float(mat_spec.get('roughness', 0.65))
    metal = float(mat_spec.get('metalness', 0.05))
    finish_tag = str(mat_spec.get('finishId') or hex_str)
    for slot_idx, slot in enumerate(obj.data.materials):
        if slot is None or not slot.use_nodes:
            continue
        p = slot.node_tree.nodes.get('Principled BSDF')
        if p is None:
            continue
        metallic_val = p.inputs['Metallic'].default_value if 'Metallic' in p.inputs else 0.0
        alpha_val = p.inputs['Alpha'].default_value if 'Alpha' in p.inputs else 1.0
        emissive_strength = p.inputs['Emission Strength'].default_value if 'Emission Strength' in p.inputs else 0.0
        if metallic_val >= 0.45 or alpha_val < 0.9 or emissive_strength > 0.05:
            continue
        cache_key = (slot.name, finish_tag, hex_str, round(rough, 4), round(metal, 4))
        cloned = swatch_mat_cache.get(cache_key)
        if cloned is None:
            cloned = slot.copy()
            cloned.name = f"MAT_Furn_{finish_tag}_{slot_idx}"
            cp = cloned.node_tree.nodes.get('Principled BSDF')
            cp.inputs['Base Color'].default_value = (*rgb, 1.0)
            if 'Roughness' in cp.inputs:
                cp.inputs['Roughness'].default_value = rough
            if 'Metallic' in cp.inputs:
                cp.inputs['Metallic'].default_value = metal
            swatch_mat_cache[cache_key] = cloned
        obj.data.materials[slot_idx] = cloned

unit_mesh_cache = {}
def load_normalized_unit_mesh(glb_path):
    if glb_path in unit_mesh_cache:
        return unit_mesh_cache[glb_path]
    before_names = set(bpy.data.objects.keys())
    bpy.ops.import_scene.gltf(filepath=glb_path)
    bpy.context.view_layer.update()
    imported_objs = [o for o in bpy.data.objects if o.name not in before_names]
    imported_meshes = [o for o in imported_objs if o.type == 'MESH' and o.data and len(o.data.vertices) > 0]
    if not imported_meshes:
        for eo in imported_objs:
            bpy.data.objects.remove(eo, do_unlink=True)
        unit_mesh_cache[glb_path] = None
        return None
    for mo in imported_meshes:
        m_world = mo.matrix_world.copy()
        mo.parent = None
        mo.matrix_world = Matrix.Identity(4)
        mo.data = mo.data.copy()
        mo.data.transform(m_world)
        for col in list(mo.users_collection):
            col.objects.unlink(mo)
        scene.collection.objects.link(mo)
    for eo in imported_objs:
        if eo not in imported_meshes:
            bpy.data.objects.remove(eo, do_unlink=True)
    bpy.ops.object.select_all(action='DESELECT')
    for mo in imported_meshes:
        mo.select_set(True)
    bpy.context.view_layer.objects.active = imported_meshes[0]
    if len(imported_meshes) > 1:
        bpy.ops.object.join()
    proto = bpy.context.view_layer.objects.active
    verts = proto.data.vertices
    min_x = min(v.co.x for v in verts)
    max_x = max(v.co.x for v in verts)
    min_y = min(v.co.y for v in verts)
    max_y = max(v.co.y for v in verts)
    min_z = min(v.co.z for v in verts)
    max_z = max(v.co.z for v in verts)
    span_x = max_x - min_x
    span_y = max_y - min_y
    span_z = max_z - min_z
    cx = (min_x + max_x) * 0.5
    cy = (min_y + max_y) * 0.5
    inv_sx = (1.0 / span_x) if span_x > 1e-6 else 1.0
    inv_sy = (1.0 / span_y) if span_y > 1e-6 else 1.0
    inv_sz = (1.0 / span_z) if span_z > 1e-6 else 1.0
    for v in verts:
        v.co.x = (v.co.x - cx) * inv_sx
        v.co.y = (v.co.y - cy) * inv_sy
        v.co.z = (v.co.z - min_z) * inv_sz
    proto.data.update()
    unit_mesh = proto.data
    unit_mesh.use_fake_user = True
    bpy.data.objects.remove(proto, do_unlink=True)
    unit_mesh_cache[glb_path] = unit_mesh
    return unit_mesh

furniture_receipt_items = []
unavailable_furniture_assets = []
for item in data.get('furniture', []):
    target_collection = collections[item['floorId']]
    asset_id = item.get('assetId')
    glb_path = furniture_asset_map.get(asset_id) if asset_id else None
    if not glb_path and asset_id and FURNITURE_ASSET_DIR:
        candidate = os.path.join(FURNITURE_ASSET_DIR, asset_id + '.glb')
        if os.path.isfile(candidate):
            glb_path = candidate
    sf = float(item.get('scaleFactor', 1.0) or 1.0)
    tw = max(float(item['dimensionsMm']['width']) * sf, 10.0)
    td = max(float(item['dimensionsMm']['depth']) * sf, 10.0)
    th = max(float(item['dimensionsMm']['height']) * sf, 10.0)
    obj = None
    asset_status = 'UNAVAILABLE'
    unavailable_reason = None
    if asset_id and glb_path and os.path.isfile(glb_path):
        unit_mesh = load_normalized_unit_mesh(glb_path)
        if unit_mesh is not None:
            mesh_copy = unit_mesh.copy()
            mesh_copy.name = item['id']
            mesh_copy.transform(Matrix.Diagonal((tw, td, th, 1.0)))
            mesh_copy.update()
            obj = bpy.data.objects.new(item['id'], mesh_copy)
            target_collection.objects.link(obj)
            apply_furniture_swatch(obj, item)
            asset_status = 'AVAILABLE'
        else:
            unavailable_reason = 'GLB_CONTAINED_NO_MESHES'
    else:
        unavailable_reason = 'ASSET_ID_NOT_IN_CATALOG' if not asset_id else 'GLB_FILE_NOT_FOUND'

    if obj is None:
        obj = create_unavailable_furniture_proxy(item, target_collection, unavailable_reason or 'UNAVAILABLE')
        unavailable_furniture_assets.append({
            'sourceEntityId': item['sourceEntityId'],
            'floorId': item['floorId'],
            'requestedAsset': item['requestedAsset'],
            'assetId': asset_id,
            'reason': unavailable_reason or 'UNAVAILABLE',
        })

    obj.parent = root
    obj.rotation_mode = 'XYZ'
    obj.location = (float(item['centerMm']['x']), float(item['centerMm']['y']), float(item['centerMm']['z']))
    obj.rotation_euler = (0.0, 0.0, math.radians(180.0 - float(item.get('rotationDeg', 0.0))))
    obj['sourceEntityId'] = item['sourceEntityId']
    obj['floorId'] = item['floorId']
    obj['roomId'] = item.get('roomId', '')
    obj['buildingId'] = item['buildingId']
    obj['canonicalRevision'] = item['canonicalRevision']
    obj['kind'] = 'furniture'
    obj['furnitureKind'] = item['kind']
    obj['assetId'] = asset_id or ''
    obj['requestedAsset'] = item['requestedAsset']
    obj['assetStatus'] = asset_status
    obj['dimensionsMm'] = json.dumps(item['dimensionsMm'])
    obj['elevationMm'] = float(item.get('elevationMm', 0.0))
    obj['rotationDeg'] = float(item.get('rotationDeg', 0.0))
    obj['provenance'] = 'CANONICAL' if asset_status == 'AVAILABLE' else 'UNAVAILABLE_ASSET_PROXY'
    floor_objects[item['floorId']].append(obj)
    furniture_receipt_items.append({
        'id': item['id'],
        'sourceEntityId': item['sourceEntityId'],
        'floorId': item['floorId'],
        'assetId': asset_id,
        'requestedAsset': item['requestedAsset'],
        'assetStatus': asset_status,
        'centerMm': item['centerMm'],
        'dimensionsMm': {'width': tw, 'depth': td, 'height': th},
        'elevationMm': float(item.get('elevationMm', 0.0)),
        'rotationDeg': float(item.get('rotationDeg', 0.0)),
        'materialSlots': [m.name for m in obj.data.materials if m is not None],
    })

scene.collection.children.unlink(bool_work_col)
bpy.data.collections.remove(bool_work_col)
for f in data['floors']:
    scene.collection.children.link(collections[f['id']])

points = [Vector(v) for node in data['meshes'] for v in node['geometry']['vertices']]
if not points:
    points = [Vector((0, 0, 0)), Vector((1000, 1000, 3000))]
lo = Vector(tuple(min(p[a] for p in points) for a in range(3)))
hi = Vector(tuple(max(p[a] for p in points) for a in range(3)))
center = (lo+hi)/2
size = max(hi-lo)
bpy.ops.mesh.primitive_plane_add(size=size*5, location=(center.x,center.y,lo.z-20))
ground = bpy.context.object
ground.name = 'Presentation Ground'
ground['sourceEntityId'] = data['buildingId']
ground['buildingId'] = data['buildingId']
ground['canonicalRevision'] = data['canonicalRevision']
ground['provenance'] = 'DERIVED_PRESENTATION'
ground.data.materials.append(material('MAT_Ground', (0.19, 0.22, 0.18), 0.95))

def camera(name, orthographic):
    cam_data = bpy.data.cameras.new(name)
    cam = bpy.data.objects.new(name, cam_data)
    scene.collection.objects.link(cam)
    # Equal XYZ offsets give exactly atan(1/sqrt(2)) = 35.26438968 degrees elevation, 45 degrees yaw.
    cam.location = center + Vector((size, -size, size if orthographic else size*0.65))
    cam.rotation_euler = (center-cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam_data.clip_start = 10
    cam_data.clip_end = max(10000, size*30)
    if orthographic:
        cam_data.type = 'ORTHO'
        cam_data.ortho_scale = size*1.7
    else:
        cam_data.lens = 35
    return cam

camera('True Isometric 35.264deg 45deg', True)
scene.camera = camera('Architectural Perspective', False)
scene['canonicalRevision'] = data['canonicalRevision']
scene['engineeringStatus'] = 'PROFESSIONAL REVIEW REQUIRED; structural adequacy NOT_VERIFIED'
scene['statutoryDisclaimer'] = 'Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.'
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUTPUT_DIRECTORY, 'building_full_assembly.blend'), compress=False)

def export_glb(filename, objects):
    bpy.ops.object.select_all(action='DESELECT')
    root.select_set(True)
    for obj in objects:
        obj.select_set(True)
    # glTF's unit is meters. The Blender exporter ignores unit_settings.scale_length.
    # Apply one explicit parent transform, retaining unscaled mm geometry in the native .blend.
    root.scale = (0.001, 0.001, 0.001)
    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUTPUT_DIRECTORY, filename), export_format='GLB',
        use_selection=True, export_apply=True, export_extras=True, export_materials='EXPORT',
        export_animations=False, export_yup=True)
    root.scale = (1, 1, 1)
    bpy.context.view_layer.update()

export_glb('building_full_assembly.glb', [o for values in floor_objects.values() for o in values])
for f in data['floors']:
    export_glb(f['fileName'], floor_objects[f['id']])

preview_results = []
if RENDER_PREVIEWS:
    from bpy_extras.object_utils import world_to_camera_view
    # Tune lighting and color management strictly for optional PNG previews (after .blend/.glb export).
    try:
        scene.view_settings.view_transform = 'AgX'
    except (TypeError, ValueError):
        try:
            scene.view_settings.view_transform = 'Filmic'
        except (TypeError, ValueError):
            pass
    for look_name in ('AgX - Medium High Contrast', 'Medium High Contrast', 'AgX - Base Contrast'):
        try:
            scene.view_settings.look = look_name
            break
        except (TypeError, ValueError):
            continue
    scene.view_settings.exposure = -1.65
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 960
    scene.render.resolution_percentage = 100
    if scene.render.engine == 'CYCLES':
        scene.cycles.samples = 24
        if hasattr(scene.cycles, 'use_denoising'):
            scene.cycles.use_denoising = True
    bg_node = world_nodes.get('Background')
    if bg_node and 'Strength' in bg_node.inputs:
        bg_node.inputs['Strength'].default_value = 0.22
    sun_data.energy = 2.2

    saved_hide = {obj.name: obj.hide_render for obj in bpy.data.objects}
    saved_cam = scene.camera
    depsgraph = bpy.context.evaluated_depsgraph_get()
    floor_elevation_map = {fl['id']: float(fl.get('elevationMm', 0.0)) for fl in data['floors']}

    def bbox_corners(lo_v, hi_v):
        return [
            Vector((lo_v.x, lo_v.y, lo_v.z)),
            Vector((hi_v.x, lo_v.y, lo_v.z)),
            Vector((lo_v.x, hi_v.y, lo_v.z)),
            Vector((hi_v.x, hi_v.y, lo_v.z)),
            Vector((lo_v.x, lo_v.y, hi_v.z)),
            Vector((hi_v.x, lo_v.y, hi_v.z)),
            Vector((lo_v.x, hi_v.y, hi_v.z)),
            Vector((hi_v.x, hi_v.y, hi_v.z)),
        ]

    def fit_camera_for_floor(cam_obj, fill_light_obj, furn_objs, floor_non_furn_objs, target_floor_elev):
        item_boxes = []
        fx_sum, fy_sum = 0.0, 0.0
        for fo in furn_objs:
            ev = fo.evaluated_get(depsgraph)
            w_pts = [ev.matrix_world @ v.co for v in ev.data.vertices]
            if not w_pts:
                continue
            ilo = Vector((min(p.x for p in w_pts), min(p.y for p in w_pts), min(p.z for p in w_pts)))
            ihi = Vector((max(p.x for p in w_pts), max(p.y for p in w_pts), max(p.z for p in w_pts)))
            item_boxes.append((ilo, ihi, (ilo + ihi) * 0.5))
            deg = float(fo.get('rotationDeg', 0.0))
            rad = math.radians(deg)
            fx_sum += math.sin(rad)
            fy_sum += math.cos(rad)

        all_corners = [c for (ilo, ihi, _) in item_boxes for c in bbox_corners(ilo, ihi)]
        fl_lo = Vector((min(p.x for p in all_corners), min(p.y for p in all_corners), min(p.z for p in all_corners)))
        fl_hi = Vector((max(p.x for p in all_corners), max(p.y for p in all_corners), max(p.z for p in all_corners)))
        fl_center = (fl_lo + fl_hi) * 0.5
        fl_span = fl_hi - fl_lo
        diag = max(fl_span.length, 1500.0)

        if math.hypot(fx_sum, fy_sum) < 1e-4:
            base_az = math.radians(45.0)
        else:
            base_az = math.atan2(fy_sum, fx_sum)
            # Nudge single-axis facing views slightly oblique so backrest depth & seating cushions read cleanly.
            single_dir_spread = len(item_boxes) == 1
            if single_dir_spread:
                base_az += math.radians(32.0)

        az_offsets = [0, 32, -32, 60, -60, 125, -125, 180]
        elevs = [34, 48, 62]
        non_furn_ids = {o.name for o in floor_non_furn_objs}

        best_score = (999999, 999999.0)
        best_loc = fl_center + Vector((diag, -diag, diag * 0.7))

        for el_deg in elevs:
            el = math.radians(el_deg)
            for off_deg in az_offsets:
                az = base_az + math.radians(off_deg)
                view_dir = Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el))).normalized()
                dist = diag * 1.45
                for _ in range(5):
                    cam_pos = fl_center + view_dir * dist
                    cam_obj.location = cam_pos
                    cam_obj.rotation_euler = (fl_center - cam_pos).to_track_quat('-Z', 'Y').to_euler()
                    bpy.context.view_layer.update()
                    ndc = [world_to_camera_view(scene, cam_obj, c) for c in all_corners]
                    us = [p.x for p in ndc]
                    vs = [p.y for p in ndc]
                    min_u, max_u = min(us), max(us)
                    min_v, max_v = min(vs), max(vs)
                    span_u = max(max_u - min_u, 1e-4)
                    span_v = max(max_v - min_v, 1e-4)
                    # Fit comfortably within 14% margins on each edge (0.14..0.86 => target span 0.72)
                    scale_factor = max(span_u / 0.72, span_v / 0.72)
                    if all(p.z > 0 for p in ndc):
                        dist = max(dist * scale_factor, 1400.0)
                    else:
                        dist *= 1.35

                cam_pos = fl_center + view_dir * dist
                cam_obj.location = cam_pos
                cam_obj.rotation_euler = (fl_center - cam_pos).to_track_quat('-Z', 'Y').to_euler()
                bpy.context.view_layer.update()

                # Count any raycasts from camera to furniture centers blocked by non-furniture walls on this floor
                occluded = 0
                for (_, _, icenter) in item_boxes:
                    aim_pt = Vector((icenter.x, icenter.y, max(icenter.z, target_floor_elev + 350.0)))
                    ray_vec = aim_pt - cam_pos
                    ray_dist = ray_vec.length
                    if ray_dist > 50.0:
                        hit, _, _, _, hit_obj, _ = scene.ray_cast(depsgraph, cam_pos, ray_vec.normalized(), distance=ray_dist - 50.0)
                        if hit and hit_obj and hit_obj.name in non_furn_ids and hit_obj.get('kind') in ('wall', 'S-COLS', 'S-BEAM'):
                            occluded += 1

                ang_penalty = abs(off_deg) + (el_deg - 34) * 1.5
                score = (occluded, ang_penalty)
                if score < best_score:
                    best_score = score
                    best_loc = cam_pos
                    if occluded == 0 and off_deg == 0 and el_deg == 34:
                        break
            if best_score[0] == 0 and el_deg == 34:
                break

        cam_obj.location = best_loc
        cam_obj.rotation_euler = (fl_center - best_loc).to_track_quat('-Z', 'Y').to_euler()
        # Soft fill area light near camera to reveal charcoal sofa contours while separating ivory chair from walls
        cam_to_center = (fl_center - best_loc).normalized()
        right_vec = cam_to_center.cross(Vector((0.0, 0.0, 1.0)))
        if right_vec.length > 1e-4:
            right_vec.normalize()
        fill_pos = best_loc + right_vec * (diag * 0.35) + Vector((0.0, 0.0, diag * 0.45))
        fill_light_obj.location = fill_pos
        fill_light_obj.rotation_euler = (fl_center - fill_pos).to_track_quat('-Z', 'Y').to_euler()
        fill_light_obj.data.energy = max(45.0, (diag / 1000.0) ** 2 * 10.0)
        fill_light_obj.data.size = diag * 0.65
        bpy.context.view_layer.update()

    preview_cam_data = bpy.data.cameras.new('FurnishedPreviewCam')
    preview_cam_data.lens = 30
    preview_cam_data.clip_start = 10
    preview_cam_data.clip_end = max(50000, size * 30)
    preview_cam = bpy.data.objects.new('FurnishedPreviewCam', preview_cam_data)
    scene.collection.objects.link(preview_cam)

    fill_data = bpy.data.lights.new('PreviewFillLight', 'AREA')
    fill_data.color = (1.0, 0.98, 0.95)
    fill_light = bpy.data.objects.new('PreviewFillLight', fill_data)
    scene.collection.objects.link(fill_light)

    for f_idx, f in enumerate(data['floors']):
        f_id = f['id']
        f_objs = floor_objects.get(f_id, [])
        furn_objs = [o for o in f_objs if o.get('kind') == 'furniture']
        if not furn_objs:
            preview_results.append({
                'floorId': f_id,
                'floorName': f['name'],
                'elevationMm': float(f.get('elevationMm', 0.0)),
                'furnitureCount': 0,
                'status': 'SKIPPED_UNFURNISHED',
                'reason': 'Floor has no furniture items to render.',
            })
            continue
        prev_file = f'preview_floor_{f_idx}.png'
        prev_abs = os.path.join(OUTPUT_DIRECTORY, prev_file)
        try:
            f_obj_names = {o.name for o in f_objs}
            for obj in bpy.data.objects:
                if obj.type == 'MESH':
                    if obj.name == 'Presentation Ground':
                        obj.hide_render = (f_idx != 0)
                    else:
                        obj.hide_render = (obj.name not in f_obj_names)
            non_furn = [o for o in f_objs if o.get('kind') != 'furniture']
            depsgraph.update()
            fit_camera_for_floor(preview_cam, fill_light, furn_objs, non_furn, floor_elevation_map.get(f_id, 0.0))
            scene.camera = preview_cam
            scene.render.filepath = prev_abs
            bpy.ops.render.render(write_still=True)
            if not os.path.isfile(prev_abs) or os.path.getsize(prev_abs) < 1000:
                raise RuntimeError('Rendered PNG file was missing or empty')
            preview_results.append({
                'floorId': f_id,
                'floorName': f['name'],
                'elevationMm': float(f.get('elevationMm', 0.0)),
                'furnitureCount': len(furn_objs),
                'status': 'READY',
                'fileName': prev_file,
            })
        except Exception as preview_err:
            preview_results.append({
                'floorId': f_id,
                'floorName': f['name'],
                'elevationMm': float(f.get('elevationMm', 0.0)),
                'furnitureCount': len(furn_objs),
                'status': 'FAILED',
                'reason': str(preview_err),
            })

    for obj in bpy.data.objects:
        if obj.name in saved_hide:
            obj.hide_render = saved_hide[obj.name]
    scene.camera = saved_cam
    bpy.data.objects.remove(preview_cam, do_unlink=True)
    bpy.data.objects.remove(fill_light, do_unlink=True)

preview_rendered = False
if RENDER_PREVIEW_PATH:
    scene.render.filepath = RENDER_PREVIEW_PATH
    bpy.ops.render.render(write_still=True)
    preview_rendered = os.path.isfile(RENDER_PREVIEW_PATH)
receipt = {
    'buildingId': data['buildingId'], 'canonicalRevision': data['canonicalRevision'],
    'blenderVersion': bpy.app.version_string, 'engine': scene.render.engine,
    'units': 'mm', 'glbUnits': 'm', 'objectCount': mesh_object_count,
    'totalObjectCount': sum(map(len, floor_objects.values())),
    'furnitureCount': len(furniture_receipt_items),
    'furnitureItems': furniture_receipt_items,
    'unavailableFurnitureAssets': unavailable_furniture_assets,
    'previewRendered': preview_rendered,
    'previewResults': preview_results,
    'booleanCount': boolean_count, 'boundsMm': [list(lo),list(hi)],
    'maxBooleanRelativeVolumeError': max_boolean_relative_volume_error,
    'materials': list(materials), 'floors': data['floors'],
}
with open(os.path.join(OUTPUT_DIRECTORY, 'blender-receipt.json'), 'w', encoding='utf-8') as f:
    json.dump(receipt, f, indent=2)
print('ARGON_BLENDER_COMPLETE ' + json.dumps(receipt), flush=True)
`;
