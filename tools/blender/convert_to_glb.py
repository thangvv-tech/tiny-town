"""Convert FBX/OBJ/DAE/BLEND to glTF 2.0 binary (Y-up, meters) without altering rigs.

Usage: blender --background --factory-startup --python convert_to_glb.py -- <input> <output.glb>

Unit/pivot normalization happens afterwards in the Node pipeline (tools/asset-pipeline/src/importer.ts),
so this script only converts and keeps skeletons, weights, morph targets and animation clips intact.
"""
import sys
import bpy

argv = sys.argv[sys.argv.index("--") + 1 :]
src, dst = argv[0], argv[1]
ext = src.lower().rsplit(".", 1)[-1]

bpy.ops.wm.read_factory_settings(use_empty=True)
if ext == "fbx":
    bpy.ops.import_scene.fbx(filepath=src, automatic_bone_orientation=False, use_anim=True)
elif ext == "obj":
    bpy.ops.wm.obj_import(filepath=src)
elif ext == "dae":
    bpy.ops.wm.collada_import(filepath=src)
elif ext == "blend":
    bpy.ops.wm.open_mainfile(filepath=src)
else:
    raise SystemExit(f"unsupported input: {src}")

bpy.ops.export_scene.gltf(
    filepath=dst,
    export_format="GLB",
    export_yup=True,
    export_apply=False,  # never bake modifiers into skinned meshes
    export_skins=True,
    export_morph=True,
    export_animations=True,
    export_materials="EXPORT",
)
print(f"converted {src} -> {dst}")
