<div align="center">

**[English](README.md)** · **Русский**

<br />

<img src="assets/hero_banner.png" alt="RayLens — Локальный 3D WebGL-просмотрщик и инструмент визуального ревью MCP App" width="100%" />

<br /><br />

[![CI](https://img.shields.io/github/actions/workflow/status/zevatov/RayLens/ci.yml?branch=main&style=for-the-badge&label=CI)](https://github.com/zevatov/RayLens/actions)
[![MCP Apps](https://img.shields.io/badge/MCP_Apps-SEP--1865-7c72ff?style=for-the-badge)](https://modelcontextprotocol.io)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL2-049ef4?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org)
[![Obsidian Prism](https://img.shields.io/badge/Obsidian_Prism-Synced-9a88ff?style=for-the-badge)](https://github.com/RMvdesi/obsidian-prism)
[![License](https://img.shields.io/badge/License-MIT-38d4c2?style=for-the-badge)](LICENSE)

Локальный Three.js WebGL2 просмотрщик 3D-моделей и мост визуального ревью (`SEP-1865` MCP App) для Google Antigravity, Claude Desktop и Cursor.
<br />
Открывает `.glb`, `.gltf`, `.fbx`, `.obj` и `.stl` до импорта в движок, ставит 3D-пины с точными UV-пикселями `(px, py)`, подхватывает правки на диске в реальном времени без сброса камеры и склеивает проверку `ДО | ПОСЛЕ`.

[Установка](#установка) · [Демо](#демо) · [Возможности](#возможности) · [Obsidian Prism](#синхронизация-с-obsidian-prism) · [MCP-инструменты](#mcp-инструменты) · [Настройки](docs/SETTINGS_GUIDE.ru.md)

</div>

---

## Демо

<div align="center">

<img src="assets/demo-workflow.gif" alt="Живое обновление, режимы отображения, 3D-сфера и панель пинов" width="840" />

</div>

<table>
  <tr>
    <td width="62%" align="center" valign="top">
      <strong>Explode, Outliner и инспектор текстур / MaskMap + UV</strong><br /><br />
      <img src="assets/demo-textures-explode.gif" alt="Explode, дерево частей, анимация и 2D-инспектор текстур/UV" width="100%" />
    </td>
    <td width="38%" align="center" valign="top">
      <strong><a href="https://github.com/RMvdesi/obsidian-prism">Obsidian Prism</a> + нативный Antigravity (440px)</strong><br /><br />
      <img src="assets/demo-prism-themes.gif" alt="Палитры Obsidian Prism и нативная тема Antigravity в узкой панели 440px" width="100%" />
    </td>
  </tr>
</table>

<details>
<summary><strong>Скриншоты</strong> (Обзор вьюпорта, Инспектор текстур и MaskMap, 3D-сфера и пины)</summary>
<br />
<table>
  <tr>
    <td width="33%" align="center"><img src="assets/viewport_overview.png" alt="Обзор вьюпорта" width="100%" /><br /><sub>Отображение и свет</sub></td>
    <td width="33%" align="center"><img src="assets/texture_inspector.png" alt="Инспектор текстур" width="100%" /><br /><sub>MaskMap и Normal-карты</sub></td>
    <td width="33%" align="center"><img src="assets/pins_before_after.png" alt="3D-сфера и пины" width="100%" /><br /><sub>3D-сфера и пины</sub></td>
  </tr>
</table>
</details>

---

## Возможности

- **Форматы и авто-поиск текстур:** Загружает `.glb`, `.gltf`, `.fbx`, `.obj`, `.stl` с CSP-безопасным декодером встроенных текстур (`HTMLImageElement`, без WASM CSP-предупреждений и `fetch(blob:)`). 3-уровневый резолвер парсит Unity `Materials/*.mat` + `.meta` GUID, зеркалит деревья `Models/ <-> Textures/Materials/Refs/`, связывает встроенные слоты материалов (`Mat_* -> T_*`) даже до создания `.mat`, отбрасывает рабочие суффиксы (`_wn`, `_fixed`, `_rigged`, `_mixamo`), распаковывает Unity `MaskMap` (`R=Metallic`, `G=AO`, `A=Smoothness -> Roughness=1-A`) и находит `LODs/`, `Refs/` и 2D-концепты в `Docs/Concepts/`.
- **Fast-Start кеш FBX:** Лёгкие статичные `.fbx` (`< 4 MiB`) грузятся напрямую через `FBXLoader`. Тяжёлые или риггнутые `.fbx` один раз конвертируются через локальный Blender CLI в хешированный `.glb`-кеш (~20x меньше, сохраняются все `Action`-клипы); без Blender работает прямой `FBXLoader`.
- **3D-пины и точные UV-паспорта:** 4 режима на `three-mesh-bvh` — `[1]` Точка, `[2]` 3D-сфера (колёсико меняет радиус в метрах), `[3]` Деталь, `[4]` Область экрана. Атомарно сохраняет в `.raylens/` 3D-точку, нормаль, имя саб-меша, канонический bottom-left UV `(u, v)`, top-left пиксель `(px, py)` для PIL/OpenCV в оригинальном разрешении, `texelsPerMeter`, `radiusPxEstimated`, зум-кропы, `contact_sheet.png` и склейку `BEFORE | AFTER`.
- **Диагностика и свет:** `Lit PBR`, `Clay` (+ переключатель Normal), `Matcap`, `Unlit`, `UV Checker` (1024px), `Red-Backface`, `X-Ray`, Wireframe, просмотр отдельных PBR-каналов (`BaseColor`, `Normal`, `Metallic`, `Roughness`, `Smoothness`, `AO`, `Emission`, `UV`), плавный GPU 2D-инспектор текстур/UV без лагов, плавающая галерея 2D **Ref** поверх сцены (без перезагрузки WebGL), автоскрытие физических коллайдеров (`*_COL`/`UCX_*` + тумблер `COL (N)` в `Parts`), пресет `Unity URP Daylight` + ещё 4 пресета света, сегментированный HUD габаритов (`W x H x D`, трисы/вершины/материалы, `Bounds`, силуэт `1.70 м`), Outliner с `Explode (0-100%)` и плеер анимаций (на паузе по умолчанию) + скелет.
- **Стриминг этапов до первого файла, Inline-превью и File Viewer:** `open_model` и `control_view` используют единую вкладку правой панели (`tabKey: "resourceUri"`) и поддерживают планируемые пути до появления первого файла на диске. `RayLensLive` ([`scripts/raylens_live.py`](scripts/raylens_live.py)) стримит лёгкие стадии Blender (`with rl.stage("..."):`) за `<0.3s` с сохранением камеры, адаптивным `250 ms` Live Follow и кешированием текстур. `preview_in_chat` встраивает живой 3D-вьюпорт прямо в ленту чата с кнопкой **Side Pane** в 1 клик, а кастомный `file` viewer открывает клики по `.glb/.gltf/.fbx/.obj/.stl` прямо в правой панели чата.
- **Локально и под строгим CSP:** Single-file HTML вьюер весит `~1.35 MiB` (`367 kB` gzip), `0` внешних URL и `0` телеметрии.

---

## Синхронизация с Obsidian Prism

RayLens синхронизируется с **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** (от [`RMvdesi`](https://github.com/RMvdesi/obsidian-prism)) — смена палитры, акцента или скруглений в Obsidian Prism сразу применяется к интерфейсу RayLens.

- **3-слойная синхронизация (clean-room MIT):** SEP-1865 CSS-переменные хоста + живой `postMessage` мост (с пробрасыванием переменных для будущих версий Obsidian Prism) + read-only чтение `~/.gemini/config/plugins/obsidian-prism/config.json`.
- **Поддержка стилей:** Все 4 палитры (`Obsidian Dark`, `Warm Charcoal`, `Daylight Crystal`, `Warm Alabaster`), 5 акцентов, 3 радиуса углов, Smoked Glass, Reduced Motion и узкая боковая панель от `332px`.
- **Без Obsidian Prism:** Использует чистую нативную тему Antigravity (`data-palette="host"`) без сторонних акцентов. Тему также можно переключить вручную в **Display -> UI Theme**.

---

## Установка

Требуется **Node.js 20+** и **npm 10+** (опционально: **Blender 4.0+** для кеша FBX -> GLB).

### Google Antigravity

```bash
git clone https://github.com/zevatov/RayLens.git
cd RayLens
npm install
./scripts/install-plugin.sh
```

Собирает и устанавливает автономный плагин (сервер, single-file HTML вьюер, `rules/AGENTS.md`, `skills/raylens/SKILL.md`, `scripts/raylens_live.py`) в `~/.gemini/config/plugins/raylens/` и прогоняет MCP smoke-тест. После установки обновите MCP-серверы в Antigravity.

### Claude Desktop / Cursor / другие SEP-1865 хосты

Выполните `npm install && npm run build` и добавьте сервер в MCP-конфиг:

```json
{
  "mcpServers": {
    "raylens": {
      "command": "node",
      "args": [
        "/path/to/RayLens/packages/server/dist/index.js",
        "--workspace=/path/to/your/3d-project"
      ]
    }
  }
}
```

Флаги CLI, настройка кеша, структура `.raylens/` и Python live-стриминг: **[docs/SETTINGS_GUIDE.ru.md](docs/SETTINGS_GUIDE.ru.md)**.

---

## MCP-инструменты

Наружу для модели выведено 7 компактных инструментов (ответы `<= 32 KB`); бинарные чанки, текстуры, недавние, поллинг, запись пинов и кастомный 3D file viewer идут через 10 скрытых `visibility: ["app"]` инструментов (`< 1 MiB` на вызов).

| Инструмент | Назначение |
| :--- | :--- |
| `open_model` | Открыть `.glb/.gltf/.fbx/.obj/.stl` или pre-mesh live-сессию в правой панели (`aux_pane`, `tabKey: "resourceUri"`) и сайдбаре (`global`). |
| `preview_in_chat` | Встроить интерактивный живой 3D-вьюпорт прямо в ленту чата с кнопкой **Side Pane** для открытия справа в 1 клик. |
| `list_models` | Поиск 3D-файлов в проекте с форматом, размером, флагами текстур/LOD и числом открытых пинов. |
| `get_pins` | Получить список открытых пинов или полный 3D/UV JSON-паспорт по `pinId`. |
| `control_view` | Задать камеру, режим рендера, solo PBR-канал, свет, `explode`, видимость частей, анимацию, скелет или `liveStatus` (`tabKey: "resourceUri"`). |
| `capture_view` | Сохранить PNG-скриншот текущего вида (или нужного ракурса/пина) в `.raylens/captures/`. |
| `resolve_pin` | Обновить статус пина (`in_progress`, `fixed`, `approved`, `wontfix`); `status: "fixed", verify: true` склеивает `BEFORE \| AFTER`. |

<details>
<summary><strong>Скрытые App-Only и File Viewer инструменты (10)</strong></summary>

`app_fetch_asset_chunk`, `app_fetch_texture`, `app_get_theme_sync`, `app_list_workspace_files`, `app_open_model`, `app_poll_state`, `app_save_capture`, `app_save_pin`, `app_update_pin`, `app_view_file` *(кастомный Antigravity `file` viewer для `.glb/.gltf/.fbx/.obj/.stl` + внутренний транспорт геометрии и UI)*.

</details>

---

## Горячие клавиши и проверка

| Клавиши | Действие |
| :--- | :--- |
| `1` / `2` / `3` / `4` | Режимы пинов: Точка / 3D-сфера (`Колёсико` = радиус) / Деталь / Область |
| `W` / `C` / `X` / `B` | Сетка / Clay / X-Ray / Red-Backface |
| `G` / `F` / `Space` / `Esc` | Пол / Фокус камеры / Play-Pause анимации / Отмена или закрыть панель |

```bash
npm run build           # Сборка shared, single-file вьюера и сервера
npm run typecheck       # Строгая проверка TypeScript
npm test                # Юнит-тесты Vitest + MCP stdio E2E
npm run bundle:check    # Проверка HTML < 10 MiB и 0 внешних URL
npm run security:check  # Проверка отсутствия приватных путей и секретов
```

---

## Связанные проекты

- **[UnityGrab](https://github.com/zevatov/unity-grab)** — родственный open-source UPM-пакет для визуальных пинов 3D и uGUI прямо внутри Unity Play Mode (`[F9]`) и Scene View (`[Shift+G]`). Использует тот же формат UV-паспортов `(px, py)` и цикл проверки `BEFORE | AFTER` (**RayLens** — до импорта, **UnityGrab** — внутри Unity).
- **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** — набор визуальных тем для Google Antigravity от [`RMvdesi`](https://github.com/RMvdesi/obsidian-prism), с которым RayLens синхронизируется из коробки.

---

MIT © 2026 [Stanislav (`@zevatov`)](https://github.com/zevatov) · Канал разработки: [t.me/vostr_dev](https://t.me/vostr_dev)
