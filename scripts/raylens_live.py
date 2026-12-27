#!/usr/bin/env python3
"""
RayLens Live Stage Helper (Zero-Dependency, MIT License)

Allows Blender / Python / PIL 3D editing scripts to stream real-time stage progress
directly into the open RayLens side-pane viewer inside Antigravity.

Usage inside a multi-step Blender or texture-editing script:
    from raylens_live import RayLensStage

    with RayLensStage("Assets/Models/hero.glb", "Stage 1/3 · Refining bevels"):
        # edit geometry & export to model_path (RayLens hot-reloads with scan-wave!)
        ...

    with RayLensStage("Assets/Models/hero.glb", "Stage 2/3 · Painting BaseColor", kind="texture"):
        # edit & overwrite BaseColor.png (RayLens hot-reloads textures in-place!)
        ...
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Literal, Optional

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
) -> Path:
    """Atomically write .raylens/live_stage.json so the open RayLens side pane updates live."""
    root = _detect_project_root(model_path)
    raylens_dir = root / ".raylens"
    raylens_dir.mkdir(parents=True, exist_ok=True)
    target = raylens_dir / "live_stage.json"
    tmp = raylens_dir / ".live_stage.json.tmp"
    payload = {
        "status": status,
        "label": label,
        "kind": kind,
        "modelPath": str(Path(model_path).resolve()),
        "updatedAt": int(time.time() * 1000),
    }
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, target)
    return target


class RayLensStage:
    """Context manager that broadcasts a live stage banner before/after a 3D or texture edit block."""

    def __init__(
        self,
        model_path: str | os.PathLike[str],
        label: str,
        kind: StageKind = "geometry",
        done_label: Optional[str] = None,
    ) -> None:
        self.model_path = str(Path(model_path).resolve())
        self.label = label
        self.kind: StageKind = kind
        self.done_label = done_label or label

    def __enter__(self) -> "RayLensStage":
        try:
            write_live_stage(self.model_path, self.label, status="running", kind=self.kind)
        except OSError:
            pass
        return self

    def __exit__(self, exc_type, _exc, _tb) -> None:
        try:
            if exc_type is None:
                write_live_stage(self.model_path, self.done_label, status="synced", kind=self.kind)
            else:
                write_live_stage(self.model_path, "", status="idle", kind=self.kind)
        except OSError:
            pass
