#!/usr/bin/env python3
"""
RayLens Live Stage & Blender Streamer (Zero-Dependency, MIT License)

Enables Blender / Python / PIL 3D pipelines to stream real-time geometry stages and
PBR texture updates directly into the open RayLens side-pane viewer in Antigravity
— with Meshy-style sub-second live updates and zero waiting until script completion.

Quick usage inside a multi-step Blender modeling script:
    import os, sys
    sys.path.insert(0, os.path.expanduser("~/.gemini/config/plugins/raylens/scripts"))
    from raylens_live import RayLensLive

    rl = RayLensLive(
        model="Assets/Models/hero.fbx",
        preview_glb="_work/hero_live.glb",
        ref="Docs/Concepts/hero_ref.png",
        textures_dir="Assets/Textures/Hero",
    )

    with rl.stage("Stage 1/3 · Blocking primary silhouette"):
        build_blocking()
        # Automatically exports fast geometry-only GLB (~1 MB, <0.2s) & streams live!

    with rl.stage("Stage 2/3 · Architectural details & bevels"):
        build_details()
        # Automatically updates live viewport with holographic scan-wave, camera preserved!

    with rl.stage("Stage 3/3 · Final UVs & PBR materials", include_textures=False):
        apply_materials()

Standalone PIL / texture script usage (backward-compatible):
    from raylens_live import RayLensStage

    with RayLensStage("Assets/Models/hero.fbx", "Painting BaseColor", kind="texture"):
        # overwrite BaseColor.png -> RayLens hot-reloads in-place!
        ...
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Iterable, Literal, Optional

StageKind = Literal["geometry", "texture", "stage"]


def _detect_project_root(model_path: str | os.PathLike[str]) -> Path:
    cur = Path(model_path).resolve()
    if cur.is_file() or not cur.exists():
        cur = cur.parent
    for _ in range(10):
        if (
            (cur / "ProjectSettings" / "ProjectVersion.txt").exists()
            or (cur / ".git").exists()
            or (cur / ".raylens").exists()
            or (cur / "package.json").exists()
        ):
            return cur
        if cur.parent == cur:
            break
        cur = cur.parent
    return Path(model_path).resolve().parent


def write_live_stage(
    model_path: str | os.PathLike[str],
    label: str,
    status: Literal["running", "synced", "idle"] = "running",
    kind: StageKind = "stage",
    *,
    preview_path: Optional[str | os.PathLike[str]] = None,
    reference_image: Optional[str | os.PathLike[str]] = None,
    textures_dir: Optional[str | os.PathLike[str]] = None,
    stage_seq: Optional[int] = None,
) -> Path:
    """Atomically write .raylens/live_stage.json so the open RayLens side pane updates live."""
    root = _detect_project_root(model_path)
    raylens_dir = root / ".raylens"
    raylens_dir.mkdir(parents=True, exist_ok=True)
    target = raylens_dir / "live_stage.json"
    tmp = raylens_dir / ".live_stage.json.tmp"
    now_ms = int(time.time() * 1000)
    payload: dict[str, object] = {
        "status": status,
        "label": label,
        "kind": kind,
        "modelPath": str(Path(model_path).resolve()),
        "updatedAt": now_ms,
        "stageSeq": stage_seq if stage_seq is not None else now_ms,
    }
    if preview_path:
        payload["previewPath"] = str(Path(preview_path).resolve())
    if reference_image:
        payload["referenceImage"] = str(Path(reference_image).resolve())
    if textures_dir:
        payload["texturesDir"] = str(Path(textures_dir).resolve())

    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, target)
    return target


def _export_blender_live_glb(
    out_glb: Path,
    *,
    objects: Optional[Iterable[object]] = None,
    include_textures: bool = False,
) -> bool:
    """Fast, atomic Blender GLB export (~0.15-0.4s) for real-time stage streaming."""
    try:
        import bpy  # type: ignore
    except ImportError:
        return False

    out_glb.parent.mkdir(parents=True, exist_ok=True)
    tmp_glb = out_glb.with_name(f".{out_glb.stem}.tmp.glb")

    prev_selected = list(getattr(bpy.context, "selected_objects", []))
    prev_active = bpy.context.view_layer.objects.active if hasattr(bpy.context, "view_layer") else None

    try:
        if objects is not None:
            target_objs = [o for o in objects if o is not None and getattr(o, "type", None) == "MESH"]
        else:
            target_objs = [
                o
                for o in bpy.context.scene.objects
                if o.type == "MESH"
                and not o.hide_viewport
                and not o.hide_render
                and not o.name.startswith(("_", "CUTTER", "Cutter", "TMP_", "Helper_", "QA_"))
            ]

        if not target_objs:
            return False

        for o in bpy.context.scene.objects:
            try:
                o.select_set(False)
            except Exception:
                pass
        for o in target_objs:
            try:
                o.select_set(True)
            except Exception:
                pass
        if target_objs:
            bpy.context.view_layer.objects.active = target_objs[0]

        export_kwargs: dict[str, object] = {
            "filepath": str(tmp_glb),
            "export_format": "GLB",
            "use_selection": True,
            "export_apply": True,
            "export_yup": True,
            "export_materials": "EXPORT",
            "export_texcoords": True,
            "export_normals": True,
            "export_cameras": False,
            "export_lights": False,
        }
        # Skip packing heavy 2K/4K PNGs on intermediate stages so GLB stays ~0.5-1.5 MB (<200ms transfer);
        # RayLens binds & caches external PBR textures from disk automatically!
        if not include_textures:
            export_kwargs["export_image_format"] = "NONE"

        try:
            bpy.ops.export_scene.gltf(**export_kwargs)
        except TypeError:
            # Blender version compatibility fallback for older glTF exporter kwargs
            export_kwargs.pop("export_image_format", None)
            if not include_textures:
                export_kwargs["export_materials"] = "PLACEHOLDER"
            bpy.ops.export_scene.gltf(**export_kwargs)

        if tmp_glb.exists() and tmp_glb.stat().st_size > 0:
            os.replace(tmp_glb, out_glb)
            return True
        return False
    except Exception as exc:
        print(f"[RayLensLive] stage preview export skipped: {exc}")
        return False
    finally:
        if tmp_glb.exists():
            try:
                tmp_glb.unlink()
            except OSError:
                pass
        try:
            for o in bpy.context.scene.objects:
                o.select_set(False)
            for o in prev_selected:
                try:
                    o.select_set(True)
                except Exception:
                    pass
            if prev_active is not None:
                bpy.context.view_layer.objects.active = prev_active
        except Exception:
            pass


class RayLensStage:
    """Context manager that broadcasts a live stage banner (and optional Blender snapshot) before/after an edit block."""

    def __init__(
        self,
        model_path: str | os.PathLike[str],
        label: str,
        kind: StageKind = "geometry",
        done_label: Optional[str] = None,
        *,
        preview_path: Optional[str | os.PathLike[str]] = None,
        reference_image: Optional[str | os.PathLike[str]] = None,
        textures_dir: Optional[str | os.PathLike[str]] = None,
        auto_export: bool = False,
        include_textures: bool = False,
        objects: Optional[Iterable[object]] = None,
        stage_seq: Optional[int] = None,
    ) -> None:
        self.model_path = str(Path(model_path).resolve())
        self.preview_path = str(Path(preview_path).resolve()) if preview_path else None
        self.reference_image = str(Path(reference_image).resolve()) if reference_image else None
        self.textures_dir = str(Path(textures_dir).resolve()) if textures_dir else None
        self.label = label
        self.kind: StageKind = kind
        self.done_label = done_label or label
        self.auto_export = auto_export
        self.include_textures = include_textures
        self.objects = objects
        self.stage_seq = stage_seq

    def __enter__(self) -> "RayLensStage":
        try:
            write_live_stage(
                self.model_path,
                self.label,
                status="running",
                kind=self.kind,
                preview_path=self.preview_path,
                reference_image=self.reference_image,
                textures_dir=self.textures_dir,
                stage_seq=self.stage_seq,
            )
        except OSError:
            pass
        return self

    def __exit__(self, exc_type, _exc, _tb) -> None:
        try:
            if exc_type is None:
                if self.auto_export and self.kind == "geometry":
                    target_glb = Path(self.preview_path or self.model_path)
                    if target_glb.suffix.lower() != ".glb":
                        target_glb = target_glb.with_name(f"{target_glb.stem}_live.glb")
                        self.preview_path = str(target_glb)
                    _export_blender_live_glb(
                        target_glb,
                        objects=self.objects,
                        include_textures=self.include_textures,
                    )
                write_live_stage(
                    self.model_path,
                    self.done_label,
                    status="synced",
                    kind=self.kind,
                    preview_path=self.preview_path,
                    reference_image=self.reference_image,
                    textures_dir=self.textures_dir,
                    stage_seq=(self.stage_seq + 1) if self.stage_seq is not None else None,
                )
            else:
                write_live_stage(
                    self.model_path,
                    "",
                    status="idle",
                    kind=self.kind,
                    preview_path=self.preview_path,
                    reference_image=self.reference_image,
                    textures_dir=self.textures_dir,
                )
        except OSError:
            pass


class RayLensLive:
    """
    Meshy-style live session controller for multi-stage Blender & texture scripts.
    Every `with rl.stage("..."):` block broadcasts live status on entry and
    automatically streams a fast lightweight preview GLB on exit.
    """

    def __init__(
        self,
        model: str | os.PathLike[str],
        *,
        preview_glb: Optional[str | os.PathLike[str]] = None,
        ref: Optional[str | os.PathLike[str]] = None,
        textures_dir: Optional[str | os.PathLike[str]] = None,
    ) -> None:
        self.model_path = Path(model).resolve()
        if preview_glb:
            self.preview_glb = Path(preview_glb).resolve()
        elif self.model_path.suffix.lower() == ".glb":
            self.preview_glb = self.model_path
        else:
            root = _detect_project_root(self.model_path)
            self.preview_glb = (root / ".raylens" / "live_preview" / f"{self.model_path.stem}_live.glb").resolve()
        self.reference_image = Path(ref).resolve() if ref else None
        self.textures_dir = Path(textures_dir).resolve() if textures_dir else None
        self._seq = int(time.time() * 1000)

    def stage(
        self,
        label: str,
        *,
        kind: StageKind = "geometry",
        done_label: Optional[str] = None,
        auto_export: bool = True,
        include_textures: bool = False,
        objects: Optional[Iterable[object]] = None,
    ) -> RayLensStage:
        self._seq += 10
        return RayLensStage(
            self.model_path,
            label,
            kind=kind,
            done_label=done_label,
            preview_path=self.preview_glb,
            reference_image=self.reference_image,
            textures_dir=self.textures_dir,
            auto_export=auto_export,
            include_textures=include_textures,
            objects=objects,
            stage_seq=self._seq,
        )

    def checkpoint(
        self,
        label: str,
        *,
        include_textures: bool = False,
        objects: Optional[Iterable[object]] = None,
    ) -> bool:
        """Immediately export current Blender meshes & notify RayLens without a `with` block."""
        self._seq += 10
        ok = _export_blender_live_glb(
            self.preview_glb,
            objects=objects,
            include_textures=include_textures,
        )
        try:
            write_live_stage(
                self.model_path,
                label,
                status="synced",
                kind="geometry",
                preview_path=self.preview_glb,
                reference_image=self.reference_image,
                textures_dir=self.textures_dir,
                stage_seq=self._seq,
            )
        except OSError:
            pass
        return ok
