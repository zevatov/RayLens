<div align="center">

🌐 **[English](README.md)** · **Русский**

<br />

<img src="assets/hero_banner.png" alt="RayLens — Нативный 3D WebGL-просмотрщик и инструмент визуального ревью MCP App" width="100%" />

<br /><br />

[![MCP Apps](https://img.shields.io/badge/MCP_Apps-SEP--1865-7c72ff?style=for-the-badge)](https://modelcontextprotocol.io)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL2-049ef4?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org)
[![License](https://img.shields.io/badge/License-MIT-38d4c2?style=for-the-badge)](LICENSE)
[![Local-First](https://img.shields.io/badge/100%25_Local--First-Zero_Telemetry-10b981?style=for-the-badge)](SECURITY.md)
[![Obsidian Prism](https://img.shields.io/badge/Obsidian_Prism-Synced-9a88ff?style=for-the-badge)](https://github.com/RMvdesi/obsidian-prism)
[![Hosts](https://img.shields.io/badge/Совместимость-Antigravity_%C2%B7_Claude_%C2%B7_Cursor-2a2f45?style=for-the-badge)](#-быстрый-старт)

**Лёгкий local-first 3D WebGL-просмотрщик и живой двусторонний мост визуального ревью «Человек ↔ AI-агент» прямо в боковой панели Google Antigravity.**
<br />
Проверяйте `.glb`, `.gltf`, `.fbx`, `.obj` и `.stl` модели *до* импорта в игровой движок — наблюдайте за правками агента в реальном времени с голографической волной обновления, раскладывайте каналы Unity `MaskMap`, разбирайте сборные ассеты ползунком `Explode`, просматривайте Mixamo-анимации, выделяйте дефекты 3D-сферой с точным UV-пикселем `(px, py)` и сверяйте фиксы **ДО | ПОСЛЕ** с того же ракурса.

[Быстрый старт](#-быстрый-старт) · [Живые демо](#-живые-демо-вьюпорта) · [Возможности](#-возможности) · [Синхронизация Obsidian Prism](#-синхронизация-стилей-с-obsidian-prism) · [MCP-инструменты](#-компактные-mcp-инструменты) · [Настройки](docs/SETTINGS_GUIDE.ru.md) · [English Version](README.md)

</div>

---

## 🎬 Живые демо вьюпорта

<div align="center">

**Живое обновление (Live-Sync Wave), режимы инспекции и 3D-пины** *(Голографическая волна → Unity URP Daylight → Clay + Normal → Wireframe → Night Emission → `[2]` 3D-сфера → панель пинов)*

<img src="assets/demo-workflow.gif" alt="RayLens: живая волна обновления, режимы инспекции 3D-модели, 3D-сфера и панель пинов" width="840" />

</div>

<br />

<table>
  <tr>
    <td width="62%" align="center" valign="top">
      <strong>Explode (0–100%), Outliner и инспектор PBR/MaskMap + UV</strong><br /><br />
      <img src="assets/demo-textures-explode.gif" alt="RayLens: ползунок Explode, дерево частей, анимация и 2D-инспектор текстур/UV" width="100%" />
    </td>
    <td width="38%" align="center" valign="top">
      <strong><a href="https://github.com/RMvdesi/obsidian-prism">Obsidian Prism</a> + нативный Antigravity (панель 440px)</strong><br /><br />
      <img src="assets/demo-prism-themes.gif" alt="RayLens: живая синхронизация 4 тем Obsidian Prism и чистой нативной темы Antigravity в узкой боковой панели" width="100%" />
    </td>
  </tr>
</table>

<details>
<summary>📸 <strong>Статичные скриншоты в высоком разрешении</strong> (Обзор + переключатель тем, Инспектор текстур и UV, 3D-сфера и пины)</summary>
<br />
<table>
  <tr>
    <td width="33%" align="center">
      <img src="assets/viewport_overview.png" alt="Обзор вьюпорта RayLens" width="100%" /><br />
      <sub><b>Unity URP Daylight + панель отображения + UI Theme + HUD</b></sub>
    </td>
    <td width="33%" align="center">
      <img src="assets/texture_inspector.png" alt="Инспектор текстур и UV в RayLens" width="100%" /><br />
      <sub><b>Инспектор текстур и каналов MaskMap + сетка UV</b></sub>
    </td>
    <td width="33%" align="center">
      <img src="assets/pins_before_after.png" alt="3D-сфера и паспорта пинов в RayLens" width="100%" /><br />
      <sub><b>3D-сфера выделения + паспорта пинов</b></sub>
    </td>
  </tr>
</table>
</details>

---

## 🎯 Зачем нужен RayLens?

Когда вы работаете над 3D-ассетами вместе с AI-агентом (скрипты Blender, генерации Meshy/Hunyuan, процедурные пропсы, правка PBR-текстур, риггинг), визуальное ревью обычно ломается в трёх местах:

1. **Потеря времени на импорт в движок:** Загружать каждый черновик `.fbx` или `.glb` в Unity/Unreal ради проверки тёмного шва на UV, вывернутых нормалей или весов костей отнимает минуты на каждой итерации.
2. **Неточные текстовые правки:** Фраза *«подправь пятно сверху слева на корпусе»* заставляет агента гадать. В **RayLens** вы просто ставите **3D-сферу** прямо на дефект — агент мгновенно получает **3D-координату**, **нормаль**, **имя саб-меша**, **UV `(u, v)`**, **точный top-left пиксель `(px, py)` на `BaseColor.png`**, **`texelsPerMeter`** и **расчётный радиус кисти в пикселях**.
3. **Тяжёлые комбайны и раздутый контекст:** Внешние CAD-просмотрщики не связаны с IDE и агентом. RayLens собран в **1.35 MiB** single-file HTML MCP App (`ui://raylens/viewer.html`) со строгим CSP, **0 FPS в простое** и открывает для модели всего **6 компактных инструментов**, не засоряя контекстное окно.

> 💡 **Работаете с 3D прямо внутри Unity?** Загляните в **[UnityGrab](https://github.com/zevatov/unity-grab)** — наш родственный open-source UPM-пакет (*«React Grab + Agentation для Unity 3D и uGUI»*). **RayLens** закрывает проверку и живой просмотр сырых `.glb` / `.fbx` / `.obj`-моделей *до* импорта в движок, а **[UnityGrab](https://github.com/zevatov/unity-grab)** позволяет кликать по 3D-пропам, коллайдерам, URP-шейдерам и uGUI прямо в Unity Play Mode (`[F9]`) и Scene View (`[Shift+G]`). Оба инструмента используют единый UV-паспорт `(px, py)` (`uvHit.baseColorPixelTopLeft`, `texelsPerMeter`) и замкнутый цикл проверки **`ДО | ПОСЛЕ`**.

---

## ✨ Возможности

### 1. Поддержка форматов, 3-уровневый резолвер текстур и Fast-Start кеш
- **Форматы:** Нативная загрузка `.glb`, `.gltf` (`MeshoptDecoder`), `.fbx`, `.obj` и `.stl` — с **CSP-безопасным декодером встроенных текстур GLB/FBX** (`HTMLImageElement` вместо заблокированного `fetch(blob:)`), поэтому модели с встроенными картами всегда открываются с текстурами в строгом iframe Antigravity.
- **3-уровневый авто-поиск PBR-текстур и Unity-материалов (без ручной настройки):**
  - **Уровень 1 (Unity `.mat` + `.meta` GUID):** Читает соседние `Materials/*.mat` и точно резолвит GUID-текстуры для многоматериальных моделей.
  - **Уровень 2 (Эвристики папок и рабочих суффиксов):** Находит карты рядом с моделью и в `Textures/` / `Maps/` (`BaseColor`/`Albedo`, `Normal`, `MaskMap`, `ORM`, `Metallic`, `Roughness`, `AO`, `Emission`), автоматически отбрасывая рабочие суффиксы вроде `_wn`, `_fixed`, `_textured`, `_rigged`, `_mixamo`, `_class_a`.
  - **Уровень 3 (Кешированный индекс по проекту + компаньоны):** Даже если модель экспортирована в отдельную staging/рабочую папку вдали от материалов, RayLens сам находит её `.mat`/`.meta` и текстуры по индексу проекта, а также подхватывает `LODs/` (`LOD0` / `LOD1` / `LOD2`) и 2D-концепты из `Refs/`.
- **Адаптивный Fast-Start движок для FBX:**
  - Лёгкие статичные `.fbx` открываются напрямую за **< 50 мс** через `FBXLoader`.
  - Тяжёлые (`>= 4 MiB`) или риггнутые/анимированные `.fbx` один раз автоматически конвертируются через локальный Blender CLI в хешированный `.glb`-кеш — сжимая 38 MB Mixamo-персонажей до **~1.7–2.0 MB** (~20× быстрее передача) с сохранением всех клипов `Action` и костей. Без Blender вьюер прозрачно откатывается на клиентский `FBXLoader`.
- **Прогрессивное качество текстур (`1K` / `2K` / `Native`):** На GPU подаётся быстрый 2K-превью (с прямой отдачей файла без перекодирования, если ресайз не нужен), а расчёт UV-пикселей всегда идёт по полному оригиналу на диске.

### 2. Живой стрим правок агента (Live-Reload) и волна синхронизации
- **Правки модели видны в прямом эфире:** RayLens отслеживает открытый меш, соседние папки текстур и материалов (включая вновь созданные карты) и `.raylens/live_stage.json` — горячо обновляя сцену **с сохранением вашего точного ракурса камеры** (`preserveCameraView`).
- **Голографическая волна в стиле Meshy 3D IDE (0 FPS в простое):** При каждом обновлении геометрии или текстуры по модели проходит плавная 650-мс GPU-волна + Fresnel-подсветка и всплывает компактный бейдж стадии (`Live · ...` / `Synced · ...`), после чего рендер мгновенно возвращается в **0 FPS простоя**.
- **Встроенный Python-хелпер для пайплайнов:** [`scripts/raylens_live.py`](scripts/raylens_live.py) (без внешних зависимостей) позволяет Blender/PIL-скриптам стримить стадии работы в реальном времени, а встроенное правило `plugin/rules/AGENTS.md` автоматически приучает агентов открывать и обновлять 3D-модели вживую.

### 3. Недавние модели по проекту и умная сортировка
- Клик по левому верхнему бейджу модели открывает проводник с вкладками **`Recent (Project)`** *(недавние в текущем проекте)*, **`Project`** *(все 3D-файлы проекта)* и **`All Recents`** *(история по всем проектам)*.
- **7 режимов сортировки:** `Recently Opened`, `Recently Modified`, `Name (A → Z)`, `Name (Z → A)`, `Size (Largest)`, `Size (Smallest)` и `Most Open Pins`.
- Фильтры по формату (`GLB`, `FBX`, `OBJ`, `STL`) и атрибутам (`Textured`, `LODs`, `Pinned`), плюс бейджи **`LIVE`** (активная модель) и **`Agent`** (модели, которые открывал AI-агент).

### 4. Двусторонние пины «Человек ↔ AI» (4 режима)
- **`[1]` Point Pin:** Мгновенный raycast через `three-mesh-bvh` с точным барицентрическим расчётом UV и пикселей.
- **`[2]` 3D Sphere Brush:** Интерактивная 3D-сфера по поверхности модели (колёсико мыши меняет радиус в метрах). Считает через BVH `shapecast` радиус в метрах и пикселях (`radiusPxEstimated`), затронутые части и треугольники — готово под скрипты 3D-лечения текстур.
- **`[3]` Part Select:** Клик выделяет конкретную деталь/саб-меш сборной модели.
- **`[4]` Screen Area Box:** Прямоугольник поверх вьюпорта с кропом зоны и списком деталей внутри.
- **Очередь пинов и проверка `ДО | ПОСЛЕ`:** Теги (`texture`, `geometry`, `uv`, `recolor`, `rig/anim`, `lighting`), перелёт камеры по клику, прикрепление открытых пинов к следующему сообщению (`updateModelContext()`), кнопка **Send to Agent** (`sendMessage()`) и автоматическая склейка **`BEFORE | AFTER`** после вызова агентом `resolve_pin(..., status: "fixed", verify: true)`.

### 5. Диагностика геометрии, свет Unity URP и HUD масштаба
- **Режимы отображения:** `Lit PBR`, `Clay` (с переключателем **Normal Map in Clay** для осмотра рельефа без цвета), `Matcap` (проверка плавности бликов и вмятин), `Unlit`, `UV Checker` (чёткая 1024×1024 размеченная сетка), `Red-Backface` (красная подсветка вывернутых нормалей и дыр) и `X-Ray`.
- **Wireframe Overlay:** Сетка поверх модели или только сетка с ползунком прозрачности.
- **Освещение Unity URP:** **`Unity URP Daylight`** *(по умолчанию: солнце с мягкими PCF-тенями + `HemisphereLight` + `PMREMGenerator` `RoomEnvironment` + тонмаппинг `ACESFilmic` / `AgX`)*, плюс пресеты `Sunset / Golden Hour`, `Night` *(луна для проверки `Emission`)*, `Neutral Studio` и `Overcast`, с ползунками азимута/высоты, интенсивности, экспозиции, теней и фона.
- **HUD статистики:** Треугольники, вершины, саб-меши, материалы, реальные габариты `W × H × D` в метрах, сетка пола, `Bounds` и силуэт человека **`1.70 м`** для мгновенной проверки масштаба.

### 6. Просмотр PBR-каналов, распаковка Unity `MaskMap` и 2D-инспектор UV
- **Solo Channel на 3D-модели:** `Lit` | `BaseColor` | `Normal` | `Metallic` | `Roughness` | `Smoothness` | `AO` | `Emission` | `UV`.
- **Авто-распаковка Unity `MaskMap`:** Декодирует RGBA `MaskMap` (`R = Metallic`, `G = AO`, `A = Smoothness → Roughness = 1 - A`) в слоты PBR и отдельные карточки-превью. Все найденные карты видны в инспекторе с бейджами `Bound` / `Unbound` и кнопкой привязки **Apply** в 1 клик.
- **2D-просмотрщик карт и UV:** Зум, пан, наложение **UV-сетки** поверх текстуры, отображение 3D-пинов прямо на UV-развёртке и считывание `(u, v)`, `(px, py)` top-left и `RGB / HEX` под курсором.
- **Вкладка 2D Reference:** Сверка 3D-модели 1-в-1 рядом с утверждённым 2D-концептом из `Refs/`.

### 7. Дерево частей (Outliner), Explode (0–100%), анимации и скелет
- **Outliner и Explode:** Иерархия саб-мешей со счётчиком треугольников, скрытием (`Eye`), изоляцией (`Solo`), подсветкой в 3D и плавным ползунком **`Explode (0%–100%)`** для осмотра стыков и внутренностей.
- **Плеер анимаций и X-Ray скелет:** Автоматически находит клипы glTF/GLB и FBX (`THREE.AnimationMixer`, **на паузе по умолчанию** для экономии GPU), с переключением клипов, скруббером таймлайна, скоростью (`0.25×` / `0.5×` / `1×` / `2×`), `Loop` / `PingPong`, сбросом в **`Bind / T-Pose`** и X-Ray оверлеем скелета.

---

## 🎨 Синхронизация стилей с Obsidian Prism

RayLens **нативно синхронизирован с [Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** *(Optical UI & Motion Suite для Google Antigravity от [`RMvdesi`](https://github.com/RMvdesi/obsidian-prism))* — вы можете свободно менять темы и стили прямо в Obsidian Prism, и RayLens мгновенно подстроится под ваш интерфейс.

- **Мгновенная 3-слойная синхронизация (Clean-Room MIT):**
  1. **SEP-1865 токены хоста** (`applyDocumentTheme` + `applyHostStyleVariables`)
  2. **Живой мост `postMessage`** (переключение без задержек + прямое пробрасывание CSS-переменных для обратной и прямой совместимости с будущими версиями и новыми темами Obsidian Prism)
  3. **Read-only мониторинг `config.json`** (`~/.gemini/config/plugins/obsidian-prism/config.json`)
- **Полная поддержка стилей:** Повторяет все **4 палитры Obsidian Prism** (`Obsidian Dark`, `Warm Charcoal`, `Daylight Crystal`, `Warm Alabaster`), **5 акцентов** (`Follow`, `Cobalt`, `Iris`, `Amber`, `Mono`), **3 радиуса углов** (`Sharp`, `Balanced`, `Soft`), полупрозрачность Smoked Glass, режим Reduced Motion и адаптивную вёрстку под узкую боковую панель от **`332px`**.
- **Чистый нативный Antigravity без Obsidian Prism + ручной выбор:** Если Obsidian Prism не установлен, RayLens автоматически работает в **100% нативной стилистике обычного Antigravity** (чистые токены хоста, без фиолетовых акцентов и без предупреждений). Кроме того, стиль интерфейса всегда можно выбрать вручную в меню **Display → UI Theme** (`Auto`, `Antigravity`, `Obsidian`, `Warm`, `Crystal`, `Alabaster`).

---

## 🚀 Быстрый старт

### Требования
- **Node.js 20+** и **npm 10+**
- *(Опционально)* **Blender 4.0+** для Fast-Start `.fbx → .glb` кеша тяжёлых/риггнутых FBX (без Blender модели открываются через `FBXLoader`)

### Вариант A: Google Antigravity (рекомендуется — 1 команда)

```bash
git clone https://github.com/zevatov/RayLens.git
cd RayLens
npm install
./scripts/install-plugin.sh
```

Скрипт собирает `@raylens/shared`, единый HTML-вьюер `@raylens/viewer` (`~1.35 MiB`) и автономный сервер `@raylens/server`, устанавливает плагин (включая `rules/AGENTS.md`, `skills/raylens/SKILL.md` и `scripts/raylens_live.py`) в `~/.gemini/config/plugins/raylens/` и прогоняет standalone-проверку MCP.

Обновите MCP-серверы (или перезапустите Antigravity), после чего:
- Откройте **RayLens 3D** в боковой панели (`aux_pane`) или меню приложений (сразу загрузится встроенная герметичная демо-модель **Optical Calibration Unit MK-II**, чтобы можно было мгновенно опробовать все режимы), либо
- Напишите агенту: *«Открой `путь/к/модели.fbx` в RayLens, проверю текстуры и поставлю пины».*

### Вариант B: Claude Desktop / Cursor / любой SEP-1865 хост

Соберите проект (`npm install && npm run build`) и добавьте сервер в MCP-конфиг:

```json
{
  "mcpServers": {
    "raylens": {
      "command": "node",
      "args": [
        "/absolute/path/to/RayLens/packages/server/dist/index.js",
        "--workspace=/absolute/path/to/your/3d-project"
      ]
    }
  }
}
```

Подробное руководство по настройкам, переменным окружения, Fast-Start кешу, Python live-стримингу и Obsidian Prism см. в **[docs/SETTINGS_GUIDE.ru.md](docs/SETTINGS_GUIDE.ru.md)**.

---

## 🛠️ Компактные MCP-инструменты

Чтобы не тратить токены контекста модели, наружу выведено всего **6 компактных инструментов** (ответы `<= 32 KB`), а передача геометрии чанками, ресайз текстур, история проекта, file-watch поллинг и запись пинов работают через **9 скрытых `visibility: ["app"]` инструментов** (`< 1 MiB` на вызов):

| Инструмент (виден AI) | Назначение |
| :--- | :--- |
| `open_model` | Открыть `.glb/.gltf/.fbx/.obj/.stl` в боковой панели (`{}` открывает список моделей). Поддерживает `stageLabel`, `texturesDir`, `loaderMode` и `preserveCameraView`. |
| `list_models` | Поиск 3D-ассетов в проекте с форматом, размером, бейджами LOD/текстур и числом открытых пинов. |
| `get_pins` | Получить список открытых пинов (`status: "open"`) или полный UV/3D JSON-паспорт по `pinId`. |
| `control_view` | Управление камерой, режимом отображения, solo PBR-каналом, светом, `explode`, видимостью частей, анимацией, скелетом, плашкой `liveStatus` или перелётом к пину. |
| `capture_view` | Сохранить PNG-скриншот текущего 3D-вида (или заданного ракурса/пина) в `.raylens/captures/`. |
| `resolve_pin` | Обновить статус пина (`in_progress`, `fixed`, `approved`, `wontfix`). При `status: "fixed", verify: true` автоматически снимает `AFTER` и клеит `BEFORE \| AFTER`. |

<details>
<summary>🔌 <strong>Скрытые App-Only инструменты (<code>visibility: ["app"]</code>)</strong></summary>

- `app_fetch_asset_chunk` — передача бинарной геометрии чанками `<= 512 KB`.
- `app_fetch_texture` — передача ресайзнутых (`1K` / `2K` / `Native`) PBR-карт (или напрямую с диска без перекодирования) и 2D-референсов.
- `app_get_theme_sync` — профиль темы Obsidian Prism / хоста (clean-room).
- `app_poll_state` — лёгкий heartbeat для live-reload, `.raylens/live_stage.json`, синхронизации тем и команд `control_view`.
- `app_list_workspace_files` — возвращает `projectRecentModels`, `allRecentModels` и список 3D-моделей проекта со счётчиками пинов.
- `app_open_model` — открытие модели из окна проводника с разделением истории `User` vs `Agent`.
- `app_save_pin` / `app_update_pin` / `app_delete_pin` — атомарная запись в `.raylens/pins.json`, `.raylens/pins.md`, `.raylens/captures/pin_XXX.json`, 2× зум-кропы и `contact_sheet.png`.
- `app_save_pin_after` — сохранение `AFTER` и генерация `BEFORE | AFTER`.

</details>

---

## ⌨️ Горячие клавиши

| Клавиша | Действие |
| :--- | :--- |
| `1` / `2` / `3` / `4` | Режимы пинов: **Точка** / **3D-сфера** / **Выбор детали** / **Область экрана** |
| `Колёсико` *(в режиме 3D-сферы)* | Изменить радиус 3D-кисти в метрах |
| `W` | Вкл/выкл сетку (Wireframe Overlay) |
| `C` | Переключить Lit PBR ↔ Clay (+ Normal Map) |
| `X` | Режим X-Ray |
| `B` | Red-Backface (поиск вывернутых нормалей) |
| `G` | Сетка пола |
| `F` | Сбросить / сфокусировать камеру на модели |
| `Space` | Play / Pause активной анимации |
| `Esc` | Выйти из режима пина или закрыть панель |

---

## 🔒 Приватность, безопасность и производительность

- **0 внешних сетевых запросов:** `packages/viewer/dist/index.html` весит **1.35 MiB** (`368 kB` gzip) и содержит **0** внешних скриптов, шрифтов и URL — проверяется в CI через `npm run bundle:check`.
- **Рендер по требованию (0 FPS в простое):** Three.js рендерит кадры только при вращении камеры, воспроизведении анимации или проходе 650-мс волны обновления — нулевая нагрузка на GPU и батарею в покое.
- **100% Local-First:** Модели, текстуры и `.raylens/` никогда не покидают ваш компьютер.
- **Clean-Room MIT:** Все зависимости под пермиссивными лицензиями; интеграция с **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** выполнена исключительно через CSS-токены, `postMessage` и read-only чтение JSON (см. [NOTICE.md](NOTICE.md)).
- **Гигиена сессий для AI:** `.raylens/pins.md` строго отделяет **🔴 TODO — Open Pins** от **🟡 Already Fixed by AI — DO NOT RE-FIX**, чтобы агент никогда не чинил уже исправленные пины повторно.

---

## 🧩 Разработка и проверка

```bash
npm run build           # Сборка shared, viewer (single-file HTML) и server
npm run typecheck       # Строгая проверка TypeScript во всех пакетах
npm test                # Юнит-тесты Vitest (UV-математика, резолвер 1-3, PinStore, Prism, Recents) + MCP stdio E2E
npm run bundle:check    # Проверка HTML < 10 MiB и 0 внешних URL
npm run security:check  # Zero-Leak проверка (нет личных путей, секретов и приватных имён)
```

Проверка на вашей локальной библиотеке 3D-моделей:

```bash
RAYLENS_TEST_ASSETS_DIR=/path/to/your/3d-assets node scripts/verify-local-assets.mjs
```

---

## 🗺️ Дорожная карта

- [x] Single-file Three.js WebGL2 MCP App (`~1.35 MiB`, строгий CSP, 0 FPS в простое) по спецификации SEP-1865
- [x] 3-уровневый резолвер Unity `.mat`/`.meta` GUID + проектный индекс для staging-моделей + распаковщик `MaskMap` + Fast-Start Blender `.fbx → .glb` кеш
- [x] 4 режима пинов (`three-mesh-bvh` 3D-сфера, точный UV-пиксель, `BEFORE | AFTER`, `contact_sheet.png`)
- [x] Живое обновление моделей в прямом эфире (волна синхронизации, `scripts/raylens_live.py`, недавние по проекту и 7 сортировок)
- [x] Прямо-совместимая clean-room синхронизация с **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** + чистый нативный Antigravity + переключатель тем в UI
- [ ] Опциональное серверное декодирование Draco (`KHR_draco_mesh_compression`) и KTX2 (`KHR_texture_basisu`) для офлайн CSP
- [ ] Ползунки Morph Targets / BlendShapes рядом со скелетными анимациями
- [ ] Режим сравнения двух ревизий 3D-модели рядом в одном вьюпорте

---

## 🌐 Экосистема, благодарности и автор

Создано **[Станиславом Зеватовым](https://github.com/zevatov)** как часть линейки локальных open-source инструментов для разработчиков и AI-агентов:

| Проект | Назначение |
| :--- | :--- |
| **RayLens** *(этот репозиторий)* | Офлайн 3D WebGL-просмотрщик, живой превью правок агента и инструмент визуального ревью MCP App до импорта в движок |
| **[UnityGrab](https://github.com/zevatov/unity-grab)** | **Родственный инструмент для Unity 3D и uGUI** — внутридвижковые пины, точный UV-пиксель и проверка `BEFORE \| AFTER` прямо в Unity 2022.3+ / Unity 6 |
| **[SingAR](https://github.com/zevatov/SingAR)** | Нативный голосовой ввод, ассистент диктовки и vibe-кодинга для macOS (локальный Whisper + Metal) |
| **[ReTypeR](https://github.com/zevatov/ReTypeR)** | Нативная утилита для macOS, исправляющая текст в неправильной раскладке (`ghbdtn` → `привет`, 100% офлайн) |

**Партнёр по визуальным темам:**
- 🎨 **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** от [`RMvdesi`](https://github.com/RMvdesi/obsidian-prism) — оптический набор тем и анимаций для Google Antigravity. RayLens из коробки синхронизируется с палитрами, акцентами и скруглениями Obsidian Prism.

<div align="center">

💬 Новости и заметки о разработке: **[t.me/vostr_dev](https://t.me/vostr_dev)** · Лицензия **[MIT](LICENSE)**

</div>
