"""用 export_route.py 的素材包在 Blender 裡建出路線 3D 立體模型，並可直接渲染。

兩種執行方式：
  # 已安裝 Blender
  blender -b -P scripts/blender/build_scene.py -- build/blender/jiantan --still --anim
  # 或用 pip 版的 Blender（pip install bpy，需與 bpy 相同的 Python 版本）
  python scripts/blender/build_scene.py build/blender/jiantan --still --anim

產出（在素材包資料夾內）：
  scene.blend     可用 Blender 開啟繼續編輯（影像已打包進檔案）
  still.png       鳥瞰靜態圖（--still）
  flyover.mp4     沿路線飛越動畫（--anim，需 ffmpeg）

不加 --still / --anim 時只建場景並存 scene.blend。
"""
from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

ROUTE_COLOR = (0.95, 0.12, 0.02)
PIN_COLOR = (0.95, 0.85, 0.2)


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("bundle", type=Path, help="export_route.py 的輸出資料夾")
    ap.add_argument("--exaggeration", type=float, default=1.4, help="垂直誇張倍率，預設 1.4")
    ap.add_argument("--still", action="store_true", help="渲染鳥瞰靜態圖")
    ap.add_argument("--anim", action="store_true", help="渲染沿路線飛越動畫")
    ap.add_argument("--seconds", type=float, default=12)
    ap.add_argument("--fps", type=int, default=24)
    ap.add_argument("--resume", action="store_true", help="動畫中斷後接續：保留已渲染的影格，只算缺的")
    ap.add_argument("--res", type=int, nargs=2, default=[1600, 900], metavar=("W", "H"))
    ap.add_argument("--anim-res", type=int, nargs=2, default=[1280, 720], metavar=("W", "H"))
    ap.add_argument("--samples", type=int, default=32)
    ap.add_argument("--view-from", type=float, default=230, help="鳥瞰鏡頭所在方位角（度，0=北、90=東），預設 230（西南）")
    ap.add_argument("--font", type=Path, default=None, help="景點名稱字型（TTF/OTF），預設用 Blender 內建的 Noto Sans CJK")
    return ap.parse_args(argv)


# ---------- 基本工具 ----------

def material(name: str, color=None, image: Path | None = None, emission: float = 0.0, roughness=0.85):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = roughness
    if image:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(str(image))
        tex.extension = "EXTEND"
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    elif color:
        bsdf.inputs["Base Color"].default_value = (*color, 1)
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*color, 1)
        bsdf.inputs["Emission Strength"].default_value = emission
    return mat


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


class Terrain:
    """高程網格與取樣（x 東、y 北，原點在範圍中心）。"""

    def __init__(self, height: np.ndarray, size: tuple[float, float], exaggeration: float):
        self.h = height
        self.w, self.d = size
        self.ex = exaggeration
        self.base = float(height.min())

    def z(self, x: float, y: float) -> float:
        rows, cols = self.h.shape
        c = np.clip((x / self.w + 0.5) * (cols - 1), 0, cols - 1.001)
        r = np.clip((0.5 - y / self.d) * (rows - 1), 0, rows - 1.001)
        c0, r0 = int(c), int(r)
        fc, fr = c - c0, r - r0
        h = self.h
        v = (h[r0, c0] * (1 - fc) * (1 - fr) + h[r0, c0 + 1] * fc * (1 - fr)
             + h[r0 + 1, c0] * (1 - fc) * fr + h[r0 + 1, c0 + 1] * fc * fr)
        return (float(v) - self.base) * self.ex


# ---------- 場景元件 ----------

def build_terrain(t: Terrain, ortho: Path, skirt: float = 60.0):
    rows, cols = t.h.shape
    xs = np.linspace(-t.w / 2, t.w / 2, cols)
    ys = np.linspace(t.d / 2, -t.d / 2, rows)
    gx, gy = np.meshgrid(xs, ys)
    gz = (t.h - t.base) * t.ex
    top = np.stack([gx, gy, gz], axis=-1).reshape(-1, 3)
    idx = np.arange(rows * cols).reshape(rows, cols)

    quads = np.stack([idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]], axis=-1).reshape(-1, 4)

    # 外框一圈往下拉成「模型台座」側面
    ring = np.concatenate([idx[0, :], idx[1:, -1], idx[-1, -2::-1], idx[-2:0:-1, 0]])
    bottom = top[ring].copy()
    bottom[:, 2] = -skirt
    b0 = len(top)
    nb = len(ring)
    side = [(int(ring[i]), int(ring[(i + 1) % nb]), b0 + (i + 1) % nb, b0 + i) for i in range(nb)]
    floor = [tuple(range(b0 + nb - 1, b0 - 1, -1))]

    verts = np.concatenate([top, bottom])
    faces = [tuple(map(int, q)) for q in quads] + side + floor
    mesh = bpy.data.meshes.new("Terrain")
    mesh.from_pydata(verts.tolist(), [], faces)

    uv = mesh.uv_layers.new(name="UV")
    vu = (verts[:, 0] / t.w + 0.5)
    vv = (verts[:, 1] / t.d + 0.5)
    loop_v = np.zeros(len(mesh.loops), dtype=np.int64)
    mesh.loops.foreach_get("vertex_index", loop_v)
    uv.data.foreach_set("uv", np.stack([vu[loop_v], vv[loop_v]], axis=-1).ravel())

    n_top = len(quads)
    mat_idx = np.ones(len(faces), dtype=np.int64)
    mat_idx[:n_top] = 0
    mesh.polygons.foreach_set("material_index", mat_idx)
    mesh.polygons.foreach_set("use_smooth", (mat_idx == 0))
    mesh.materials.append(material("Ortho", image=ortho, roughness=0.95))
    mesh.materials.append(material("Base", color=(0.16, 0.12, 0.09)))
    mesh.update()
    return link(bpy.data.objects.new("Terrain", mesh))


def resample(path: list[list[float]], step: float) -> list[tuple[float, float]]:
    out = [tuple(path[0])]
    for a, b in zip(path, path[1:]):
        seg = math.dist(a, b)
        n = max(1, int(seg / step))
        out += [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(1, n + 1)]
    return out


def build_route(t: Terrain, path, lift=4.0, radius=3.5):
    pts = resample(path, 4.0)
    curve = bpy.data.curves.new("Route", "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = radius
    curve.bevel_resolution = 3
    spline = curve.splines.new("POLY")
    spline.points.add(len(pts) - 1)
    for p, (x, y) in zip(spline.points, pts):
        p.co = (x, y, t.z(x, y) + lift, 1)
    curve.materials.append(material("RouteGlow", ROUTE_COLOR, emission=0.7, roughness=0.4))
    return link(bpy.data.objects.new("Route", curve)), pts


def build_stops(t: Terrain, stops, font_path: Path | None, camera):
    pin_mat = material("Pin", PIN_COLOR, emission=0.8, roughness=0.3)
    text_mat = material("Label", (1, 1, 1), emission=1.0)
    plate_mat = material("LabelPlate", (0.03, 0.03, 0.04), roughness=0.6)
    font = None
    if font_path is None:
        cand = Path(bpy.utils.system_resource("DATAFILES")) / "fonts" / "Noto Sans CJK Regular.woff2"
        font_path = cand if cand.exists() else None
    if font_path:
        try:
            font = bpy.data.fonts.load(str(font_path))
        except RuntimeError:
            print(f"字型載入失敗：{font_path}，改用預設字型（中文可能無法顯示）")

    for i, s in enumerate(stops, 1):
        x, y = s["xy"]
        z = t.z(x, y)
        bpy.ops.mesh.primitive_cylinder_add(radius=2.2, depth=70, location=(x, y, z + 35))
        stem = bpy.context.object
        stem.name = f"Pin.{i}"
        stem.data.materials.append(pin_mat)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=9, location=(x, y, z + 72))
        head = bpy.context.object
        head.name = f"PinHead.{i}"
        head.data.materials.append(pin_mat)
        bpy.ops.object.shade_smooth()

        label = s["name"].split("（")[0]
        txt = bpy.data.curves.new(f"Label.{i}", "FONT")
        txt.body = f"{i} {label}"
        txt.size = 38
        txt.align_x = "CENTER"
        txt.align_y = "CENTER"
        if font:
            txt.font = font
        txt.materials.append(text_mat)
        # 空物件只繞垂直軸轉向鏡頭，文字立在它上面，所以標籤永遠直立、不會翻面
        anchor = link(bpy.data.objects.new(f"LabelAnchor.{i}", None))
        anchor.location = (x, y, z + 118)
        c = anchor.constraints.new("LOCKED_TRACK")
        c.target = camera
        c.lock_axis = "LOCK_Z"
        c.track_axis = "TRACK_NEGATIVE_Y"
        tobj = link(bpy.data.objects.new(f"Label.{i}", txt))
        tobj.parent = anchor
        tobj.rotation_euler = (math.radians(90), 0, 0)
        bpy.context.view_layer.update()
        w, h = tobj.dimensions.x, tobj.dimensions.y

        bpy.ops.mesh.primitive_plane_add(size=1)
        plate = bpy.context.object
        plate.name = f"LabelPlate.{i}"
        plate.scale = (w + 12, h + 10, 1)
        plate.location = (0, 0, -0.5)
        plate.data.materials.append(plate_mat)
        plate.parent = tobj


def setup_world(scene, size):
    world = bpy.data.worlds.new("Sky")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.55, 0.68, 0.85, 1)
    bg.inputs["Strength"].default_value = 0.9

    sun = bpy.data.lights.new("Sun", "SUN")
    sun.energy = 3.5
    sun.angle = math.radians(2)
    sun_obj = link(bpy.data.objects.new("Sun", sun))
    sun_obj.rotation_euler = (math.radians(55), 0, math.radians(-40))  # 午後、從西南方照來


def setup_render(scene, res, samples):
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"


def look_at(obj, target: Vector):
    obj.rotation_euler = (target - obj.location).to_track_quat("-Z", "Y").to_euler()


def smooth(points: np.ndarray, window: int) -> np.ndarray:
    pad = np.pad(points, ((window, window), (0, 0)), mode="edge")
    kernel = np.ones(2 * window + 1) / (2 * window + 1)
    return np.stack([np.convolve(pad[:, k], kernel, mode="valid") for k in range(points.shape[1])], axis=-1)


def animate_flyover(scene, cam, t: Terrain, pts, seconds, fps, overview_loc: Vector, overview_target: Vector):
    """鏡頭沿路線飛行：在路線後上方，看向前方一段距離的點；最後拉高成全景。"""
    frames = int(seconds * fps)
    scene.frame_start, scene.frame_end = 1, frames
    scene.render.fps = fps
    p = np.array([(x, y, t.z(x, y)) for x, y in pts])
    seg = np.linalg.norm(np.diff(p[:, :2], axis=0), axis=1)
    dist = np.concatenate([[0], np.cumsum(seg)])
    total = dist[-1]
    track = smooth(p, 25)  # 鏡頭跟隨平滑後的路線，避免抖動

    def at(arr, s):
        s = np.clip(s, 0, total)
        return np.array([np.interp(s, dist, arr[:, k]) for k in range(3)])

    fly = int(frames * 0.8)  # 前 80% 沿路線飛，最後 20% 拉高到全景
    for f in range(frames):
        u = min(f / (fly - 1), 1.0)
        u = u * u * (3 - 2 * u)  # 緩入緩出
        s = u * total
        a = min(s, total - 160)  # 接近終點時沿用最後一段的方向
        back = at(track, a) - at(track, a + 160)
        back[2] = 0
        back = back / (np.linalg.norm(back) + 1e-6)
        loc = at(track, s) + back * 420 + np.array([0, 0, 300])
        loc[2] = max(loc[2], t.z(loc[0], loc[1]) + 150)  # 不鑽進山裡
        loc, target = Vector(loc), Vector(at(track, min(s + 80, total)))
        if f >= fly:
            k = (f - fly) / max(1, frames - 1 - fly)
            k = k * k * (3 - 2 * k)
            loc, target = loc.lerp(overview_loc, k), target.lerp(overview_target, k)
        cam.location = loc
        look_at(cam, target)
        cam.keyframe_insert("location", frame=f + 1)
        cam.keyframe_insert("rotation_euler", frame=f + 1)


def main():
    args = parse_args()
    bundle = args.bundle.resolve()
    meta = json.loads((bundle / "route.json").read_text(encoding="utf-8"))
    t = Terrain(np.load(bundle / "height.npy"), tuple(meta["size"]), args.exaggeration)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    cam_data = bpy.data.cameras.new("Camera")
    cam_data.lens = 32
    cam_data.clip_end = 20000
    cam = link(bpy.data.objects.new("Camera", cam_data))
    scene.camera = cam

    build_terrain(t, bundle / "ortho.jpg")
    _, pts = build_route(t, meta["path"])
    build_stops(t, meta["stops"], args.font, cam)
    setup_world(scene, meta["size"])

    # 鳥瞰鏡頭：從指定方位斜看整個模型
    span = max(meta["size"])
    az = math.radians(args.view_from)
    overview_loc = Vector((math.sin(az) * span * 1.0, math.cos(az) * span * 1.0, span * 0.75))
    overview_target = Vector((0, 0, t.z(0, 0) * 0.3))
    cam.location = overview_loc
    look_at(cam, overview_target)

    bpy.ops.file.pack_all()
    blend = bundle / "scene.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend))
    print(f"已存 {blend}")

    if args.still:
        setup_render(scene, args.res, args.samples)
        scene.render.image_settings.file_format = "PNG"
        scene.render.filepath = str(bundle / "still.png")
        bpy.ops.render.render(write_still=True)
        print(f"已渲染 {bundle / 'still.png'}")

    if args.anim:
        setup_render(scene, args.anim_res, max(8, args.samples // 2))
        animate_flyover(scene, cam, t, pts, args.seconds, args.fps, overview_loc, overview_target)
        bpy.ops.wm.save_as_mainfile(filepath=str(blend))
        frames_dir = bundle / "frames"
        if not args.resume:
            shutil.rmtree(frames_dir, ignore_errors=True)
        scene.render.use_overwrite = not args.resume
        scene.render.image_settings.file_format = "PNG"
        scene.render.filepath = str(frames_dir / "f_")
        bpy.ops.render.render(animation=True)
        if shutil.which("ffmpeg"):
            out = bundle / "flyover.mp4"
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(args.fps),
                            "-i", str(frames_dir / "f_%04d.png"), "-c:v", "libx264",
                            "-pix_fmt", "yuv420p", "-crf", "20", str(out)], check=True)
            print(f"已輸出 {out}")
        else:
            print(f"找不到 ffmpeg，影格在 {frames_dir}")


if __name__ == "__main__":
    main()
