# Liquid Engine

[![CI](https://github.com/CacotopiaR/liquid-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/CacotopiaR/liquid-engine/actions/workflows/ci.yml)
[![Android Smoke](https://github.com/CacotopiaR/liquid-engine/actions/workflows/android-smoke.yml/badge.svg)](https://github.com/CacotopiaR/liquid-engine/actions/workflows/android-smoke.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.13-brightgreen.svg)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-11-orange.svg)](https://pnpm.io/)

**English** | [简体中文](./README.zh-CN.md)

An **offline-first** cocktail R&D engine and Android bar workbench built for professional bartenders and beverage labs — combining **liquid physicochemical modeling**, **commercial pre-batch scaling**, a **78-molecule flavor pairing graph**, **recipe variant diffing**, and **modern technique SOP execution**.

---

## Key Features

- **Precision Liquid Physicochemical Engine (Pure TypeScript, Golden Benchmark Tolerance ≤ ±0.1%)**
  - Models meltwater dilution rate by technique (`Shake` / `Stir` / `Built` / `Carbonated` / `Blended` / `Custom`);
  - Applies **ethanol–water volume contraction correction** for high-proof builds;
  - Computes sweetness (°Bx) and titratable acidity (TA %, citric acid equivalent) strictly by **mass fraction** from each ingredient's density `ρ` (g/ml), outputting sugar–acid ratio and bitterness-adjusted balance diagnostics;
  - **Non-ideal solution boundary diagnostics**: surfaces tiered uncertainty bands (ABV / Brix / volume / mass) and calibration guidance for ternary ethanol–sucrose–water systems, extreme proof or sugar levels, emulsified/protein builds, and density anomalies.
- **Commercial Pre-batch & Gravimetric Prep Sheet**
  - Supports three reverse-scaling modes: **target serves**, **target total yield (ml)**, and **whole-bottle count of the primary spirit (700 ml / 750 ml)**;
  - Explicitly breaks down concentrate weight/volume, target dilution water, and filtration/wall-loss allowance, with one-tap CSV prep-sheet export.
- **78-Molecule Flavor Graph, Taxonomy & Curdling Guard**
  - Ships with **546 public seed ingredients** (39 base ingredients + 87 auxiliaries/additives + 420 commercial spirits & liqueurs) organized in a **9 primary / 52 sub-category** professional taxonomy, alongside **78 bilingual aroma molecule tags** and **126 classic flavor-archetype pairings**;
  - **Mandatory curdling safety warning**: automatically raises `curdlingRisk` when high-acid ingredients (`pH < 3.8` or `TA > 1.5%`) meet unclarified dairy or high-protein plant milks, and clears once Milk Wash clarification is marked.
- **Recipe Variants, Visuals & Modern SOP Bar Workbench (Android / Web)**
  - **First-class recipe variants & diffing**: fork recipes into tracked family branches and compare ingredient lists plus ABV / Brix / TA / pH deltas side by side;
  - **Parametric SVG glass thumbnails**: generates vector glassware previews locally from liquid color, clarity, ice style, glass type, and garnish with zero external image dependencies;
  - **Bilingual UI & Ergonomic Bar HMI**: full English and Simplified Chinese interface (auto-detected from system locale, switchable in Settings), OLED low-glare dark mode and warm paper-white daylight mode, `≥ 48dp` wet-hand touch targets, `tabular-nums` alignment, configurable Android native `FLAG_KEEP_SCREEN_ON` keep-awake policy (`auto` / `always` / `off`), haptic feedback, display density, and font scaling;
  - **Offline-first SQLite FTS5 storage & secure transfer**: fast full-text local persistence with up to 7 rolling snapshots and atomic rollback, `expo-secure-store` API key isolation, and lossless `liquid-engine.transfer` v3 JSON export/import (`Downloads/LiquidEngine/`) with cross-version migration and strict secret stripping;
  - **Optional bottle recognition**: zero-key offline catalog fallback plus 9 configurable LLM provider presets (including Gemini, OpenRouter, and keyless local Ollama) with built-in connectivity diagnostics.

---

## Tech Stack & Monorepo Structure

- **Core Language**: TypeScript (`strict` mode across all packages)
- **Mobile & Web**: Expo React Native (Bare Android workflow + Hermes bytecode precompilation) + NativeWind (Tailwind CSS) + Zustand + `expo-sqlite` (FTS5) + `expo-secure-store`
- **Tooling & CI**: pnpm Workspace (`nodeLinker: hoisted`) + Jest (`ts-jest`) + ESLint + GitHub Actions CI (unit/schema/hygiene gates + Android Debug APK smoke build)

```text
liquid-engine/
├── packages/
│   ├── types/                  # @liquid/types — Shared domain contracts (pure types, zero runtime deps)
│   ├── core/                   # @liquid/core  — Pure TS engine (zero React / DOM / Native deps)
│   │   ├── src/physics/        # ABV, dilution, ethanol–water contraction, mass-fraction Brix/TA, boundaries & curdling
│   │   ├── src/batch/          # Pre-batch reverse scaling, whole-bottle mode, gravimetric prep sheet & CSV export
│   │   ├── src/flavor/         # Molecular flavor graph, bridge recommendations, lexicon extraction & fuzzy search
│   │   ├── src/diff/           # Recipe variant physicochemical & ingredient diffing
│   │   ├── src/variants/       # First-class recipe branching & family grouping
│   │   ├── src/taxonomy/       # 9 primary / 52 sub-category professional ingredient taxonomy
│   │   ├── src/visual/         # Parametric SVG cocktail glass thumbnail model
│   │   ├── src/transfer/       # liquid-engine.transfer v3 lossless import/export, migration & secret stripping
│   │   ├── src/scan/           # Configurable bottle-lookup & LLM provider definitions
│   │   ├── src/settings/       # Locale normalization, HMI defaults & SemVer version comparison
│   │   ├── src/data/           # Static JSON seed loader, 78 aroma tags, 126 pairings & seed immutability contract
│   │   └── tests/              # Unit tests & golden mixology benchmark suite (verifyEngine.test.ts)
│   └── state/                  # @liquid/state — Zustand store, DAL, SQLite FTS5 adapters & rolling snapshots
├── apps/
│   └── mobile/                 # @liquid/app   — Expo React Native bar workbench & hand-maintained Android project
├── data/
│   ├── schema/                 # JSON Schema (Draft 2020-12) data contracts
│   └── seeds/                  # Public 2-space formatted JSON seeds (base, auxiliaries, brands, recipes, SOPs)
├── docs/                       # Schema spec (DATA_SCHEMA.md), APK build guide (BUILD-APK.md) & NATIVE-CHANGES.md
├── scripts/                    # Purity gate, schema/immutability/transfer/hygiene checks & APK build scripts
├── .agent/                     # Multi-agent engineering rules & verification workflows
└── .github/workflows/          # GitHub Actions CI (ci.yml) & Android Debug smoke build (android-smoke.yml)
```

> Dependency flow is strictly unidirectional: `@liquid/types ← @liquid/core ← @liquid/state ← @liquid/app`.

---

## Quick Start (Local Development)

### Prerequisites

- Node.js `>= 22.13` (Node 22/24 LTS recommended to satisfy `pnpm@11`)
- pnpm `>= 10` (run `corepack enable` to automatically match the repository's `packageManager` version)

### Install & Verify

```bash
# 1. Clone the repository (on Windows, use an ASCII-only path to avoid Android Gradle Plugin path errors)
git clone https://github.com/CacotopiaR/liquid-engine.git
cd liquid-engine

# 2. Install workspace dependencies
pnpm install

# 3. Run the full quality gate suite (matches GitHub Actions CI)
pnpm verify:engine            # Engine purity check (@liquid/core has zero React/DOM/Native deps)
pnpm typecheck                # Strict TypeScript check across all workspace packages
pnpm lint                     # ESLint & React Hooks rules for apps/mobile
pnpm test                     # Golden mixology benchmarks (<= +-0.1%) & state persistence tests
pnpm verify:ui                # Mobile error boundary render check
pnpm verify:transfer          # Transfer JSON secret-stripping & round-trip safety check
pnpm validate:data            # Validate data/seeds/ JSON formatting, Schema & foreign keys
pnpm verify:seed-immutability # Verify immutable public seed IDs & deprecation graph integrity
pnpm verify:hygiene           # Open-source hygiene check (no local paths, passwords, or real tokens)

# 4. Start the mobile / web preview
cd apps/mobile
pnpm start                    # Or `pnpm web` to preview in a browser
```

---

## Android Offline APK Build Guide

> **Bare Native Workflow**: `apps/mobile/android/` is the hand-maintained source of truth. **Do not run `expo prebuild` (including `--clean`)**. Every native modification must be recorded in **[docs/NATIVE-CHANGES.md](./docs/NATIVE-CHANGES.md)**.

1. **Set up build tools**: Install JDK 17 and Android SDK (`platforms;android-35`, `build-tools;35.0.0`, `ndk;26.1.10909125`, `cmake;3.22.1`), and configure `JAVA_HOME` and `ANDROID_HOME`.
2. **Configure Release signing (required for `-Mode Release`)**:
   ```bash
   cp apps/mobile/android/keystore.properties.example apps/mobile/android/keystore.properties
   ```
   Fill in your local `.keystore` path and credentials (`keystore.properties` is gitignored and **must never be committed**). Release builds fail fast when Release signing is missing — use `-Mode Debug` for local debugging, or `-Mode Release -AllowDebugSigning` for standalone contributor test builds (never overwrite a production venue install).
3. **Build the APK** (includes Hermes bytecode precompilation and `apksigner` SHA-256 certificate verification):
   ```powershell
   # Official Release build (requires keystore.properties)
   .\scripts\build-apk.ps1

   # Local Debug build (no Release keystore required)
   .\scripts\build-apk.ps1 -Mode Debug
   ```
   - Outputs to `dist/LiquidEngine-<version>.apk` (or `-debug.apk`).
   - Full instructions, CLI SDK setup, and Windows troubleshooting are documented in **[docs/BUILD-APK.md](./docs/BUILD-APK.md)**.

---

## Contributing Public Data & Isolating Private Recipes

### 1. Contribute Ingredients / Recipes / SOPs via Pull Request

All public base ingredients, auxiliaries, commercial brands, recipes, and modern SOPs live in [`data/seeds/`](./data/seeds) as **2-space formatted UTF-8 JSON** — no TypeScript changes required:

- Field definitions, physical units, and the 78 aroma tag reference: **[docs/DATA_SCHEMA.md](./docs/DATA_SCHEMA.md)**;
- Branching strategy, Conventional Commits, and PR checklist: **[CONTRIBUTING.md](./CONTRIBUTING.md)**;
- After editing, run `pnpm validate:data -- --format` and `pnpm verify:seed-immutability` to auto-format and verify Schema, foreign keys, and immutable seed IDs.

### 2. Isolate Personal / Venue Private Menus

- This repository **never tracks binary `.sqlite` / `.db` files**;
- Back up private bar menus via the in-app export to `*.transfer.json` (saved to `Downloads/LiquidEngine/` on Android) and store them in your own **private repository** or encrypted backup;
- Keep local debugging data inside `data/private/` (gitignored) so proprietary recipes are never pushed to a public repo.

---

## License

All source code and public seed datasets under [`data/seeds/`](./data/seeds) are licensed under the **[MIT License](./LICENSE)**.
