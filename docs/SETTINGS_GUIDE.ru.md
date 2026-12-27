<div align="center">

**[English](SETTINGS_GUIDE.md)** · **Русский** · [← Назад в README](../README.ru.md)

</div>

# RayLens — Руководство по настройкам, Fast-Start и темам

В этом руководстве описаны все флаги CLI, переменные окружения, режимы Fast-Start кеширования FBX, структура папки `.raylens/` и синхронизация с **Obsidian Prism**.

---

## 1. Флаги CLI и переменные окружения

MCP-сервер RayLens (`packages/server/dist/index.js` или установленный `dist/server/index.mjs`) поддерживает оба формата: `--flag=value` и `--flag value`:

| Флаг CLI | Переменная окружения | По умолчанию | Назначение |
| :--- | :--- | :--- | :--- |
| `--workspace <dir>` | `RAYLENS_WORKSPACE` | `process.cwd()` | Корневая директория для поиска моделей в `list_models` и `open_model({})`. |
| `--data-dir <dir>` | `RAYLENS_CACHE_DIR` | `<os.tmpdir()>/raylens-cache` | Постоянная папка для Fast-Start кеша `.fbx → .glb` (`glb/`) и структурированной истории `recent.json`. В плагине Antigravity передаётся через `${PLUGIN_DATA}`. |
| `--viewer-html <path>` | `RAYLENS_VIEWER_HTML` | Авто-поиск `dist/viewer/index.html` | Переопределение пути к single-file HTML вьюеру (удобно для dev-режима Vite watch). |
| — | `RAYLENS_BLENDER_PATH` | Авто-поиск в ОС | Явный путь к бинарнику `blender` для Fast-Start `.fbx → .glb` кеша. |
| — | `RAYLENS_PLUGIN_DIR` | `~/.gemini/config/plugins/raylens` | Целевая директория установки для `./scripts/install-plugin.sh`. |

---

## 2. Режимы Fast-Start загрузки FBX (`loaderMode`)

При вызове `open_model({ path, loaderMode })` можно управлять стратегией загрузки `.fbx`:

| Режим | Поведение | Когда использовать |
| :--- | :--- | :--- |
| `auto` *(по умолчанию)* | Лёгкие статичные FBX (`< 4 MiB`, без костей/анимации) открываются напрямую через `FBXLoader` (`< 50 мс`). Тяжёлые (`>= 4 MiB`) или риггнутые/анимированные FBX один раз конвертируются через локальный Blender CLI в хешированный `.glb` (~20× меньше размер, сохраняются все `Action`-клипы). Если Blender не найден — прозрачный откат на `FBXLoader`. | Повседневная работа с пропсами, модульным транспортом и Mixamo-персонажами. |
| `glb_cache` | Принудительно использует Blender `.fbx → .glb` кеш независимо от размера файла (с откатом на `FBXLoader`, если Blender отсутствует). | Проверка нескольких клипов анимации или сверка с glTF. |
| `direct_fbx` | Всегда отдаёт исходный `.fbx` напрямую в клиентский `FBXLoader` без запуска Blender. | Отладка сырых слотов материалов FBX. |

> **Инвалидация кеша:** Ключ кеша считается от `(realpath, mtimeMs, byteSize, hasExternalTextures)`. При перезаписи исходного `.fbx` кеш обновляется автоматически, а вьюер делает live-reload с сохранением камеры.

---

## 3. Уровни качества текстур и распаковка Unity `MaskMap`

### Прогрессивное качество текстур
В верхней панели вьюера можно переключать **`1K`**, **`2K`** *(по умолчанию)* и **`Native`**:
- Режимы `1K` / `2K` сжимают тяжёлые 4K/8K-текстуры на сервере (через нативный `sharp`) для мгновенной загрузки в WebGL и экономии VRAM.
- **Точность UV-пикселей всегда 1:1 по оригиналу:** Даже при просмотре в `1K` или `2K`, поля `uvHit.baseColorSize`, `uvHit.baseColorPixelTopLeft` и `uvHit.texelsPerMeter` всегда рассчитываются по **исходному полному разрешению файла на диске**.

### Приоритет 3-уровневого авто-поиска текстур
1. **Unity `.mat` + `.meta` GUID:** Парсит соседние YAML-файлы `Materials/*.mat` (`_BaseMap`, `_MainTex`, `_BumpMap`, `_MaskMap`, `_EmissionMap` и др.) и сопоставляет 32-символьные GUID из `*.meta` в `Textures/`.
2. **Эвристики папок и рабочих суффиксов:** Находит карты (`_BaseColor`, `_Albedo`, `_Normal`, `_MaskMap`, `_ORM`, `_Metallic`, `_Roughness`, `_Smoothness`, `_AO`, `_Emission`) рядом с моделью и в `Textures/` / `Maps/`, автоматически отбрасывая рабочие суффиксы (`_wn`, `_fixed`, `_textured`, `_rigged`, `_mixamo`, `_class_a` и др.).
3. **Кешированный индекс по проекту + встроенные карты и компаньоны:** Находит `.mat`/`.meta` и текстуры по всему проекту даже для staging-моделей вне финальной папки материалов, декодирует встроенные карты glTF/FBX через CSP-безопасный `HTMLImageElement`, находит `LODs/*_LOD1/2.*` и 2D-концепты в `Refs/`. Также путь к текстурам можно задать явно через `open_model({ path, texturesDir })`.

### Раскладка каналов Unity `MaskMap`
| Канал MaskMap | Смысл | Слот Three.js PBR |
| :--- | :--- | :--- |
| **R** (Red) | Metallic | `metalnessMap` |
| **G** (Green) | Ambient Occlusion | `aoMap` |
| **A** (Alpha) | Smoothness | `roughnessMap` (`1 - A`) |

---

## 4. Формат хранилища `.raylens/` и UV-паспорта

Пины сохраняются атомарно и сразу при создании в `<projectRoot>/.raylens/` (данные не теряются при закрытии боковой панели):

```text
.raylens/
├── pins.json                     # Основная база пинов и активной сессии
├── pins.md                       # 3-секционная сводка для AI (🔴 TODO vs 🟡 Already Fixed)
├── contact_sheet.png             # Общий лист всех открытых пинов в 2 колонки
├── archive.jsonl                 # Архив подтверждённых/отклонённых пинов
└── captures/
    ├── pin_001.json              # Полный UV/3D-паспорт (совместим с UnityGrab и PIL)
    ├── pin_001_before.png        # Кадр вьюпорта в момент постановки пина
    ├── pin_001_zoom.png          # 2× зум-кроп вокруг точки дефекта
    ├── pin_001_after.png         # Снимается при resolve_pin(..., verify: true)
    └── pin_001_compare.png       # Склейка ДО | ПОСЛЕ (BEFORE | AFTER)
```

### Конвенция UV-координат (совместимость PIL / OpenCV / Unity / Blender)
- `uvHit.uvWrapped`: Канонические **Bottom-Left** UV в `[0, 1)` (`V = 0` снизу, `V = 1` сверху), идентично Unity, Blender, `UnityGrab` и Python-скриптам лечения текстур. Для glTF/GLB (`flipY = false`) RayLens автоматически инвертирует V (`1 - rawV`).
- `uvHit.baseColorPixelTopLeft`: Точный пиксель `(px, py)` в системе **Top-Left** (`py = H - 1 - floor(v * H)`) для PIL / Pillow / OpenCV / Photoshop.
- `uvHit.baseColorPixelBottomLeft`: Точный пиксель `(px, py)` в системе **Bottom-Left**.
- `brush.radiusPxEstimated`: `round(brush.radiusMeters * uvHit.texelsPerMeter)`.

---

## 5. Синхронизация с Obsidian Prism

RayLens реализует **clean-room нативную синхронизацию тем** с **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** от [`RMvdesi`](https://github.com/RMvdesi/obsidian-prism) (100% MIT, без заимствования GPL-кода):

1. **Слой 1 (SEP-1865 Host Context):** Слушает `app.onhostcontextchanged` и применяет `applyDocumentTheme()` + `applyHostStyleVariables()`.
2. **Слой 2 (Живой мост Workbench):** Слушает `window.postMessage` (`theme-change` и `ag-prism-workbench-sync`) для мгновенного переключения и динамически пробрасывает CSS-переменные для прямой совместимости с будущими версиями Obsidian Prism.
3. **Слой 3 (Read-Only синхронизация конфига):** Сервер отслеживает `~/.gemini/config/plugins/obsidian-prism/config.json` строго в режиме чтения и повторяет:
   - **4 палитры:** `Obsidian Dark`, `Warm Charcoal`, `Daylight Crystal`, `Warm Alabaster`
   - **5 акцентов:** `Follow`, `Cobalt`, `Iris`, `Amber`, `Mono`
   - **3 стиля углов:** `Sharp`, `Balanced`, `Soft`
   - **Поверхности и сетка:** Эффект Smoked Glass, уважение `Reduced Motion` и адаптивная вёрстка для узкой боковой панели от `332px`.

Если Obsidian Prism не установлен, RayLens аккуратно работает в **100% чистой нативной стилистике Antigravity** (`data-palette="host"`) без предупреждений. Также тему всегда можно переключить вручную внутри вьюера через **Display → UI Theme** (`Auto`, `Antigravity`, `Obsidian`, `Warm`, `Crystal`, `Alabaster`).

---

## 6. Живой стриминг стадий (`scripts/raylens_live.py`)

Для многошаговых Python / Blender / PIL скриптов обработки моделей можно транслировать стадии работы прямо во вьюпорт RayLens с помощью встроенного хелпера [`scripts/raylens_live.py`](../scripts/raylens_live.py) (без внешних зависимостей):

```python
from raylens_live import RayLensStage

with RayLensStage("Assets/Models/hero.glb", "Этап 1/2 · Фаски и нормали", kind="geometry"):
    # ... экспорт обновлённого .glb/.fbx ...
    pass

with RayLensStage("Assets/Models/hero.glb", "Этап 2/2 · Обновление BaseColor", kind="texture"):
    # ... сохранение обновлённого BaseColor.png ...
    pass
```

RayLens отслеживает `.raylens/live_stage.json` вместе с файлом модели и папками текстур, показывая живой бейдж статуса и проигрывая голографическую волну при каждом обновлении.
