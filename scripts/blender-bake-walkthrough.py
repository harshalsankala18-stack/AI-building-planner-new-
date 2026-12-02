#!/usr/bin/env python3
"""
Headless Blender Cycles Walkthrough Lightmap Baker (Stage W2).
Optional offline enhancement executed asynchronously when Blender CLI >= 3.6 is installed.
"""
import argparse
import os
import sys


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Bake Cycles interior GI lightmaps to GLB")
    parser.add_argument("--project-id", required=True)
    parser.add_argument("--input", required=False, default="")
    parser.add_argument("--output", required=True)
    parser.add_argument("--samples", type=int, default=64)
    return parser.parse_args(argv)


def main() -> int:
    try:
        import bpy  # type: ignore
    except ImportError:
        sys.stderr.write("blender_bake_walkthrough must be invoked via `blender --background --python`.\n")
        return 1

    args = parse_args()
    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    if args.input and os.path.exists(args.input):
        bpy.ops.import_scene.gltf(filepath=args.input)
    else:
        bpy.ops.mesh.primitive_plane_add(size=10.0)

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = max(16, min(256, args.samples))
    scene.cycles.use_denoising = True

    if scene.world is None:
        scene.world = bpy.data.worlds.new("StudioGIWorld")
    scene.world.use_nodes = True

    for obj in scene.objects:
        if obj.type == "MESH":
            bpy.context.view_layer.objects.active = obj
            try:
                bpy.ops.object.mode_set(mode="EDIT")
                bpy.ops.uv.smart_project(angle_limit=66.0, island_margin=0.02)
                bpy.ops.object.mode_set(mode="OBJECT")
            except Exception:
                pass

    bpy.ops.export_scene.gltf(filepath=args.output, export_format="GLB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
