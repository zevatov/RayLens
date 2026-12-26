<div align="center">

🌐 **[English](README.md)** · **Русский**

<br />

<img src="assets/hero_banner.png" alt="RayLens — Нативный 3D WebGL-просмотрщик и инструмент визуального ревью MCP App" width="100%" />

<br /><br />

[![MCP Apps](https://img.shields.io/badge/MCP_Apps-SEP--1865-7c72ff?style=for-the-badge)](https://modelcontextprotocol.io)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL2-049ef4?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org)
[![License](https://img.shields.io/badge/License-MIT-38d4c2?style=for-the-badge)](LICENSE)
[![Local-First](https://img.shields.io/badge/100%25_Local--First-Zero_Telemetry-10b981?style=for-the-badge)](SECURITY.md)
[![Obsidian Prism](https://img.shields.io/badge/Obsidian_Prism-Native_Sync-9a88ff?style=for-the-badge)](docs/SETTINGS_GUIDE.ru.md#синхронизация-с-obsidian-prism)
[![Hosts](https://img.shields.io/badge/Совместимость-Antigravity_%C2%B7_Claude_%C2%B7_Cursor-2a2f45?style=for-the-badge)](#быстрый-старт)

**Лёгкий local-first 3D WebGL-просмотрщик и двусторонний мост визуального ревью «Человек ↔ AI-агент» прямо в боковой панели Google Antigravity.**
<br />
Проверяйте `.glb`, `.gltf`, `.fbx`, `.obj` и `.stl` модели *до* импорта в игровой движок — раскладывайте каналы Unity `MaskMap`, разбирайте сборные ассеты ползунком `Explode`, просматривайте Mixamo-анимации, выделяйте дефекты 3D-кистью с точным UV-пикселем `(px, py)` и сверяйте правки агента в формате **ДО | ПОСЛЕ** с того же ракурса.

[Быстрый старт](#-быстрый-старт) · [Живые демо](#-живые-демо-вьюпорта) · [Возможности](#-возможности) · [MCP-инструменты](#-компактные-mcp-инструменты) · [Настройки](docs/SETTINGS_GUIDE.ru.md) · [English Version](README.md)

</div>

---

## 🎬 Живые демо вьюпорта

<div align="center">

**Полный цикл инспекции и 3D-пинов** *(Unity URP Daylight → Clay + Normal → Wireframe → Night Emission → `[2]` 3D-сфера → панель пинов)*

<img src="assets/demo-workflow.gif" alt="RayLens: инспекция 3D-модели, режимы отображения, 3D-сфера и панель пинов" width="840" />

</div>

<br />

<table>
  <tr>
    <td width="62%" align="center" valign="top">
      <strong>Explode (0–100%), Outliner и инспектор PBR/MaskMap + UV</strong><br /><br />
      <img src="assets/demo-textures-explode.gif" alt="RayLens: ползунок Explode, дерево частей, анимация и 2D-инспектор текстур/UV" width="100%" />
    </td>
    <td width="38%" align="center" valign="top">
      <strong>Синхронизация Obsidian Prism (боковая панель 440px)</strong><br /><br />
      <img src="assets/demo-prism-themes.gif" alt="RayLens: живая синхронизация всех 4 палитр Obsidian Prism в узкой боковой панели" width="100%" />
    </td>
  </tr>
</table>

<details>
<summary>📸 <strong>Статичные скриншоты в высоком разрешении</strong> (Обзор, Инспектор текстур и UV, 3D-кисть и очередь пинов)</summary>
<br />
<table>
  <tr>
    <td width="33%" align="center">
      <img src="assets/viewport_overview.png" alt="Обзор вьюпорта RayLens" width="100%" /><br />
      <sub><b>Unity URP Daylight + панель отображения + HUD</b></sub>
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

Когда вы работаете над 3D-ассетами вместе с AI-агентом (скрипты Blender, генерации Meshy/Hunyuan, процедурные пропсы, правка текстур, риггинг), визуальное ревью обычно ломается в трёх местах:

1. **Потеря времени на импорт в движок:** Загружать каждый черновик `.fbx` или `.glb` в Unity/Unreal ради проверки тёмного шва на UV, вывернутых нормалей или весов костей отнимает минуты на каждой итерации.
2. **Неточные текстовые правки:** Фраза *«подправь пятно сверху слева на корпусе»* заставляет агента гадать. В **RayLens** вы просто ставите **3D-сферу** прямо на дефект — агент мгновенно получает **3D-координату**, **нормаль**, **имя саб-меша**, **UV `(u, v)`**, **точный top-left пиксель `(px, py)` на `BaseColor.png`**, **`texelsPerMeter`** и **расчётный радиус кисти в пикселях**.
3. **Тяжёлые комбайны и раздутый контекст:** Внешние CAD-просмотрщики не связаны с IDE и агентом. RayLens собран в **1.29 MiB** single-file HTML MCP App (`ui://raylens/viewer.html`) со строгим CSP и открывает для модели всего **6 компактных инструментов**, не засоряя контекстное окно.

> **Родственный проект [UnityGrab](https://github.com/stanislavzevatov/UnityGrab):** RayLens — офлайн-компаньон UnityGrab для проверки ассетов *до* импорта в движок. Оба проекта используют единый формат UV-паспортов (`uvHit.uvWrapped` bottom-left, `uvHit.baseColorPixelTopLeft` top-left для PIL/OpenCV, `texelsPerMeter` и 3-секционную гигиену `pins.md`).

---

## ✨ Возможности

### 1. Поддержка форматов, Fast-Start кеш и Live-Reload
- **Форматы:** Нативная загрузка `.glb`, `.gltf` (`MeshoptDecoder`), `.fbx`, `.obj` и `.stl`.
- **3-уровневый авто-поиск PBR-текстур и компаньонов (без ручной настройки):**
  - **Уровень 1 (Unity `.mat` + `.meta` GUID):** Читает соседние `Materials/*.mat` и точно резолвит GUID-текстуры для многоматериальных моделей.
  - **Уровень 2 (Эвристики папок):** Находит карты рядом с моделью и в `Textures/` / `Maps/` (`BaseColor`/`Albedo`, `Normal`, `MaskMap`, `ORM`, `Metallic`, `Roughness`, `AO`, `Emission`).
  - **Уровень 3 (Встроенные карты + окружение):** Подхватывает встроенные текстуры, папки `LODs/` (переключатель `LOD0` / `LOD1` / `LOD2`) и 2D-концепты из `Refs/`.
- **Адаптивный Fast-Start движок для FBX:**
  - Лёгкие статичные `.fbx` открываются напрямую за **< 50 мс** через `FBXLoader`.
  - Тяжёлые (`> 4 MiB`) или риггнутые/анимированные `.fbx` один раз автоматически конвертируются через локальный Blender CLI в хешированный `.glb`-кеш — сжимая 38 MB Mixamo-персонажей до **~1.7–2.0 MB** (~20× быстрее передача) с сохранением всех клипов `Action` и костей. Без Blender вьюер прозрачно откатывается на клиентский `FBXLoader`.
- **Прогрессивное качество текстур (`1K` / `2K` / `Native`) и Live-Reload:** На GPU подаётся быстрый 2K-превью, но расчёт UV-пикселей всегда идёт по полному оригиналу на диске. При перезаписи файла или текстуры агентом вьюер обновляет модель **с сохранением текущего ракурса камеры** (`preserveCameraView`).

### 2. Двусторонние пины «Человек ↔ AI» (4 режима)
- **`[1]` Point Pin:** Мгновенный raycast через `three-mesh-bvh` с точным барицентрическим расчётом UV и пикселей.
- **`[2]` 3D Sphere Brush:** Интерактивная 3D-сфера по поверхности модели (колёсико мыши меняет радиус в метрах). Считает через BVH `shapecast` радиус в метрах и пикселях (`radiusPxEstimated`), затронутые части и треугольники — готово под скрипты 3D-лечения текстур.
- **`[3]` Part Select:** Клик выделяет конкретную деталь/саб-меш сборной модели.
- **`[4]` Screen Area Box:** Прямоугольник поверх вьюпорта с кропом зоны и списком деталей внутри.
- **Очередь пинов и проверка `ДО | ПОСЛЕ`:** Теги (`texture`, `geometry`, `uv`, `recolor`, `rig/anim`, `lighting`), перелёт камеры по клику, прикрепление открытых пинов к следующему сообщению (`updateModelContext()`), кнопка **Send to Agent** (`sendMessage()`) и автоматическая склейка **`BEFORE | AFTER`** после вызова агентом `resolve_pin(..., status: "fixed", verify: true)`.

### 3. Режимы диагностики геометрии и HUD масштаба
- **Режимы отображения:** `Lit PBR`, `Clay` (с переключателем **Normal Map in Clay** для осмотра рельефа без цвета), `Matcap` (проверка плавности бликов и вмятин), `Unlit`, `UV Checker`, `Red-Backface` (красная подсветка вывернутых нормалей и дыр) и `X-Ray`.
- **Wireframe Overlay:** Сетка поверх модели или только сетка с ползунком прозрачности.
- **HUD статистики:** Треугольники, вершины, саб-меши, материалы, реальные габариты `W × H × D` в метрах, сетка пола, `Bounds` и силуэт человека **`1.70 м`** для мгновенной проверки масштаба.

### 4. Освещение Unity URP и пресеты
- **`Unity URP Daylight`** *(по умолчанию)*: Направленное солнце с мягкими PCF-тенями + небесно-земляной `HemisphereLight` + `PMREMGenerator` `RoomEnvironment` + тонмаппинг `ACESFilmic` / `AgX`, приближенный к игровому Unity URP Forward+.
- **4 дополнительных пресета:** `Sunset / Golden Hour`, `Night` *(луна для проверки `Emission`-карт)*, `Neutral Studio` и `Overcast`.
- **Настройки в реальном времени:** Азимут/высота солнца, интенсивность, экспозиция, тени и фон (`Theme`, `Dark`, `Light`, `Sky`).

### 5. Просмотр PBR-каналов, распаковка Unity `MaskMap` и 2D-инспектор UV
- **Solo Channel на 3D-модели:** `Lit` | `BaseColor` | `Normal` | `Metallic` | `Roughness` | `Smoothness` | `AO` | `Emission` | `UV`.
- **Авто-распаковка Unity `MaskMap`:** Декодирует RGBA `MaskMap` (`R = Metallic`, `G = AO`, `A = Smoothness → Roughness = 1 - A`) в слоты PBR и отдельные карточки-превью в инспекторе текстур.
- **2D-просмотрщик карт и UV:** Зум, пан, наложение **UV-сетки** поверх текстуры, отображение 3D-пинов прямо на UV-развёртке и считывание `(u, v)`, `(px, py)` top-left и `RGB / HEX` под курсором.
- **Вкладка 2D Reference:** Сверка 3D-модели 1-в-1 рядом с утверждённым 2D-концептом из `Refs/`.

### 6. Дерево частей (Outliner) и Explode (0–100%)
- Иерархия саб-мешей со счётчиком треугольников, скрытием (`Eye`), изоляцией (`Solo`) и подсветкой в 3D.
- Ползунок **`Explode (0%–100%)`** плавно разносит составные детали от центра, открывая стыки, пересечения и внутренности.

### 7. Плеер анимаций и X-Ray скелет
- Автоматически определяет все клипы glTF/GLB и FBX (`THREE.AnimationMixer`) и показывает компактную панель плеера только для моделей с анимациями или скелетом.
- Переключение клипов, Play/Pause (`Space`), скруббер таймлайна, скорость (`0.25×` / `0.5×` / `1×` / `2×`), `Loop` / `PingPong`, сброс в **`Bind / T-Pose`** и X-Ray оверлей скелета (`SkeletonHelper` + список костей).

### 8. Нативная Clean-Room синхронизация с Obsidian Prism
- Подтягивает живую светлую/тёмную тему Antigravity через SEP-1865 (`applyDocumentTheme` + `applyHostStyleVariables`).
- При установленном плагине **Obsidian Prism** синхронизируется по **3 слоям** (токены хоста + `postMessage` + read-only `fs.watch` файла `config.json`): все **4 палитры** (`Obsidian Dark`, `Warm Charcoal`, `Daylight Crystal`, `Warm Alabaster`), **5 акцентов** (`Follow`, `Cobalt`, `Iris`, `Amber`, `Mono`), **3 радиуса углов**, Smoked Glass и адаптивный layout для узкой боковой панели от **`332px`**.

---

## 🚀 Быстрый старт

### Требования
- **Node.js 20+** и **npm 10+**
- *(Опционально)* **Blender 4.0+** для Fast-Start `.fbx → .glb` кеша тяжёлых/риггнутых FBX (без Blender модели открываются через `FBXLoader`)

### Вариант A: Google Antigravity (рекомендуется — 1 команда)

```bash
git clone https://github.com/stanislavzevatov/RayLens.git
cd RayLens
npm install
./scripts/install-plugin.sh
```

Скрипт собирает `@raylens/shared`, единый HTML-вьюер `@raylens/viewer` (`~1.29 MiB`) и автономный сервер `@raylens/server`, устанавливает плагин в `~/.gemini/config/plugins/raylens/` и прогоняет standalone-проверку MCP.

Обновите MCP-серверы (или перезапустите Antigravity), после чего:
- Откройте **RayLens 3D** в боковой панели (`aux_pane`) или меню приложений, либо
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

Подробное руководство по настройкам, переменным окружения, Fast-Start кешу и Obsidian Prism см. в **[docs/SETTINGS_GUIDE.ru.md](docs/SETTINGS_GUIDE.ru.md)**.

---

## 🛠️ Компактные MCP-инструменты

Чтобы не тратить токены контекста модели, наружу выведено всего **6 компактных инструментов** (ответы `<= 32 KB`), а передача геометрии чанками, ресайз текстур, file-watch поллинг и запись пинов работают через **8 скрытых `visibility: ["app"]` инструментов** (`< 1 MiB` на вызов):

| Инструмент (виден AI) | Назначение |
| :--- | :--- |
| `open_model` | Открыть `.glb/.gltf/.fbx/.obj/.stl` в боковой панели (`{}` открывает список моделей воркспейса). Повторный вызов на том же файле сохраняет ракурс камеры. |
| `list_models` | Поиск 3D-ассетов в проекте с форматом, размером, бейджами LOD/текстур и числом открытых пинов. |
| `get_pins` | Получить список открытых пинов (`status: "open"`) или полный UV/3D JSON-паспорт по `pinId`. |
| `control_view` | Управление камерой, режимом отображения, solo PBR-каналом, светом, `explode`, видимостью частей, анимацией, скелетом или перелёт к пину. |
| `capture_view` | Сохранить PNG-скриншот текущего 3D-вида (или заданного ракурса/пина) в `.raylens/captures/`. |
| `resolve_pin` | Обновить статус пина (`in_progress`, `fixed`, `approved`, `wontfix`). При `status: "fixed", verify: true` автоматически снимает `AFTER` и клеит `BEFORE \| AFTER`. |

<details>
<summary>🔌 <strong>Скрытые App-Only инструменты (<code>visibility: ["app"]</code>)</strong></summary>

- `app_fetch_asset_chunk` — передача бинарной геометрии чанками `<= 512 KB`.
- `app_fetch_texture` — передача ресайзнутых (`1K` / `2K` / `Native`) PBR-карт и 2D-референсов.
- `app_get_theme_sync` — профиль темы Obsidian Prism (clean-room).
- `app_poll_state` — лёгкий heartbeat для live-reload, синхронизации тем и команд `control_view`.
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

- **0 внешних сетевых запросов:** `packages/viewer/dist/index.html` весит **1.29 MiB** (`351 kB` gzip) и содержит **0** внешних скриптов, шрифтов и URL — проверяется в CI через `npm run bundle:check`.
- **100% Local-First:** Модели, текстуры и `.raylens/` никогда не покидают ваш компьютер.
- **Clean-Room MIT:** Все зависимости под пермиссивными лицензиями; интеграция с Obsidian Prism выполнена исключительно через CSS-токены, `postMessage` и read-only чтение JSON (см. [NOTICE.md](NOTICE.md)).
- **Гигиена сессий для AI:** `.raylens/pins.md` строго отделяет **🔴 TODO — Open Pins** от **🟡 Already Fixed by AI — DO NOT RE-FIX**, чтобы агент никогда не чинил уже исправленные пины повторно.

---

## 🧩 Разработка и проверка

```bash
npm run typecheck       # Строгая проверка TypeScript во всех пакетах
npm run build           # Сборка shared, viewer (single-file HTML) и server
npm test                # Юнит-тесты Vitest (UV-математика, .mat резолвер, PinStore, Prism) + MCP stdio E2E
npm run bundle:check    # Проверка HTML < 10 MiB и 0 внешних URL
npm run security:check  # Zero-Leak проверка (нет личных путей, секретов и приватных имён)
```

Проверка на вашей локальной библиотеке 3D-моделей:

```bash
RAYLENS_TEST_ASSETS_DIR=/path/to/your/3d-assets node scripts/verify-local-assets.mjs
```

---

## 🗺️ Дорожная карта

- [x] Single-file Three.js WebGL2 MCP App (`< 1.3 MiB`) по спецификации SEP-1865
- [x] 3-уровневый резолвер Unity `.mat`/`.meta` GUID + распаковщик `MaskMap` + Fast-Start Blender `.fbx → .glb` кеш
- [x] 4 режима пинов (`three-mesh-bvh` 3D-сфера, точный UV-пиксель, `BEFORE | AFTER`, `contact_sheet.png`)
- [x] Нативная 3-слойная clean-room синхронизация с Obsidian Prism
- [ ] Опциональное серверное декодирование Draco (`KHR_draco_mesh_compression`) и KTX2 (`KHR_texture_basisu`) для офлайн CSP
- [ ] Ползунки Morph Targets / BlendShapes рядом со скелетными анимациями
- [ ] Режим сравнения двух ревизий 3D-модели рядом в одном вьюпорте

---

## 🌐 Экосистема и автор

Создано **Станиславом Зеватовым** как часть линейки open-source инструментов для разработчиков и AI-агентов:

| Проект | Назначение |
| :--- | :--- |
| **RayLens** *(этот репозиторий)* | Офлайн 3D WebGL-просмотрщик и инструмент визуального ревью MCP App до импорта в движок |
| **[UnityGrab](https://github.com/stanislavzevatov/UnityGrab)** | Внутридвижковый мост визуальных пинов в Unity (единый формат UV-паспортов) |
| **[SingAR](https://github.com/stanislavzevatov/SingAR)** | Local-first AR и креативные медиа-инструменты |
| **[ReTypeR](https://github.com/stanislavzevatov/ReTypeR)** | Лёгкая утилита для работы с текстом и раскладкой |

<div align="center">

💬 Новости и заметки о разработке: **[t.me/vostr_dev](https://t.me/vostr_dev)** · Лицензия **[MIT](LICENSE)**

</div>
