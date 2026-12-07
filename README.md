<p align="center">
  <a href="https://luantihub.org/">
    <img src="public/logo.svg" alt="LuantiHub Logo" width="140" height="140">
  </a>
</p>

<h1 align="center">LuantiHub</h1>

<p align="center">
  <strong>The Decentralized Package Registry, In-Game ContentDB Mirror &amp; Community Content Hub for the Luanti Game Engine</strong>
</p>

<p align="center">
  <a href="https://luantihub.org/"><strong>🚀 Launch Live Web App</strong></a> &bull;
  <a href="#key-features">Key Features</a> &bull;
  <a href="#in-game-luanti-setup">In-Game Setup</a> &bull;
  <a href="#getting-started-local-development">Getting Started</a> &bull;
  <a href="#tech-stack--architecture">Tech Stack</a> &bull;
  <a href="#cloudflare-production-deployment">Deployment</a> &bull;
  <a href="#contributing--translations">Contributing &amp; Translations</a> &bull;
  <a href="#support">Support</a> &bull;
  <a href="#license--legal">License</a>
</p>

<p align="center">
  <a href="https://luantihub.org/">
    <img src="https://img.shields.io/badge/Live_Web_App-luantihub.org-0284c7.svg?style=flat-square&logo=cloudflare&logoColor=white" alt="Live Web App">
  </a>
  <a href="https://www.luanti.org">
    <img src="https://img.shields.io/badge/Luanti_Engine-5.0+-38bdf8.svg?style=flat-square&logo=lua&logoColor=white" alt="Luanti Engine">
  </a>
  <a href="https://angular.dev">
    <img src="https://img.shields.io/badge/Angular-22.2-dd0031.svg?style=flat-square&logo=angular&logoColor=white" alt="Angular 22.2">
  </a>
  <a href="https://tailwindcss.com">
    <img src="https://img.shields.io/badge/Tailwind_CSS-v4-38bdf8.svg?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4">
  </a>
  <a href="https://developers.cloudflare.com/d1/">
    <img src="https://img.shields.io/badge/Cloudflare-Pages_%2B_D1-f38020.svg?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare Pages + D1">
  </a>
  <a href="https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Best_practices">
    <img src="https://img.shields.io/badge/PWA-MDN_Best_Practices-10b981.svg?style=flat-square&logo=pwa&logoColor=white" alt="PWA MDN Best Practices">
  </a>
  <a href="https://w3c.github.io/web-share-target/">
    <img src="https://img.shields.io/badge/Web_Share_Target-Enabled-0284c7.svg?style=flat-square&logo=googlechrome&logoColor=white" alt="Web Share Target">
  </a>
  <a href="#contributing--translations">
    <img src="https://img.shields.io/badge/i18n-6_Languages-8b5cf6.svg?style=flat-square" alt="i18n 6 Languages">
  </a>
  <a href="LICENSE.txt">
    <img src="https://img.shields.io/badge/Code_License-LGPL_2.1+-blue.svg?style=flat-square" alt="Code License LGPL 2.1+">
  </a>
  <a href="https://creativecommons.org/licenses/by-sa/4.0/">
    <img src="https://img.shields.io/badge/Assets_License-CC--BY--SA_4.0-ef9421.svg?style=flat-square&logo=creativecommons&logoColor=white" alt="Assets License CC-BY-SA 4.0">
  </a>
</p>

<p align="center">
  <a href="https://ko-fi.com/M1E029PWMN">
    <img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="ko-fi">
  </a>
</p>

---

**LuantiHub** is a package discovery platform, decentralized content repository, and resilient proxy mirror for the [Luanti](https://www.luanti.org) voxel game engine (formerly Minetest). 

Built with Angular 22 Signals and Cloudflare Edge Workers, LuantiHub acts as a **direct drop-in replacement for the in-game Luanti Content tab** while empowering mod creators to index, audit, and distribute packages directly from **Codeberg**, **Mesehub**, **GitLab**, **GitHub**, or **Bitbucket**.

---

## ✨ Key Features

### 🎮 In-Game Luanti Client Drop-In Replacement (`contentdb_url`)
- **Native In-Engine Compatibility:** Drop-in replacement for Luanti's built-in ContentDB client. Point your client to `https://luantihub.org` to browse, search, and install mods, games, and texture packs directly inside the game client.
- **Automated Dependency Resolution:** Full support for `/api/packages/` endpoints, enabling the Luanti engine to parse dependencies, download releases as `.zip` packages, and install them into your local worlds with zero manual unzipping.
- **Backward & Forward Compatible:** Works seamlessly with Luanti 5.0+ and legacy Minetest 5.x releases.

### 🌐 Decentralized Git Ingestion & Static Code Audit
- **Multi-Forge Freedom:** Ingest and index mods directly from **Codeberg**, **Mesehub (`git.minetest.land`)**, **GitLab**, **GitHub**, or **Bitbucket** without relying on a single centralized repository.
- **Automated Manifest & `.cdb.json` Parsing:** Automatically detects, reads, and validates `mod.conf`, `game.conf`, `modpack.conf`, `texture_pack.conf`, and `.cdb.json` manifests, extracting titles, authors, long descriptions, tags, screenshots, video URLs, and dependency trees.
- **Static Code Analysis (Luacheck):** Performs automated static linting and safety checks on submitted Lua code to flag fatal syntax errors and undefined global variables before publication.
- **SPDX Open-Source License Verification:** Enforces open-source compliance by validating declared code and media licenses against standard SPDX identifiers (e.g. `MIT`, `LGPL-2.1-or-later`, `GPL-3.0-or-later`, `CC-BY-SA-4.0`).
- **Cryptographic Repo Ownership Proof:** Issues short-lived HMAC-SHA256 audit proof tokens to ensure only authorized repository owners can index or update packages.

### 🪞 Resilient Multi-Tier High-Availability Mirror & Failover
- **Triple-Tier Fallback Architecture:** Automatically queries and fails over between the official ContentDB API (`content.luanti.org`), the community mirror (`contentdb.milcho.org`), and Cloudflare D1 distributed SQLite.
- **Zero-Downtime Package Delivery:** If upstream registries experience rate limits, cloud outages, or connectivity drops, LuantiHub serves cached package listings, hydrated D1 metadata, and downloads without interruption.
- **Background Sync & Tag Harmonization:** Continuously reconciles upstream package metadata, maintainer lists, `.cdb.json` attributes, and topic tags into local D1 storage.

### 🖼️ Screenshots, Hover Video Previews, Cinema Theater & Live Markdown
- **Full-HD Screenshot Gallery:** Resolves uncompressed full-HD screenshots (`shot-0.png`, `shot-1.png`, etc.) with resilient multi-tier fallback chains and an interactive keyboard-navigable image carousel.
- **Hover Video Previews & Cinema Theater:** Automatically resolves YouTube, Vimeo, PeerTube, and direct MP4/WebM trailers from ContentDB, `.cdb.json`, and Markdown descriptions. Hovering over a package tile previews the video after a short delay with a one-click expand button into a 16:9 Cinema Theater modal.
- **Live GFM README & Commit Release Notes Viewer:** Renders repository `README.md` files and commit-by-commit release notes (`baseRef...headRef`) in real-time inside the package detail modal with responsive formatting, code syntax styling, and sanitized HTML.
- **Visual Type Badges:** Color-coded badges for **Mods**, **Games**, and **Texture Packs** with dual ContentDB + LuantiHub download counters, author handles, and semantic release history.

### 🎯 Personalized `% Match`, Intent-Weighted Top 10 & Author Analytics
- **Personalized `% Match` Scoring:** Dynamically computes a 64%–99% match score for every package using your saved Favorites, per-package download history, recently viewed packages, game ecosystem compatibility (`game_support` & dependencies), and target Luanti engine version.
- **Intent-Weighted Top 10 & Swimlane Ranking:** Prioritizes Hero Showcase slides, Top 10 Today / This Week charts, and category carousels using real 24-hour and 7-day download velocity, unified Web + in-game view-to-download conversion rate, community favorites, and author diversity caps, explained via human-friendly localized tooltips.
- **Granular Author & Package Analytics Dashboard:** Interactive time-series analytics (`/analytics/:author` and `/analytics/:author/:name`) tracking daily downloads by install reason (`new`, `update`, `dependency`, `web`), client platform (`Luanti Client` vs. `Web`), store views (`views_luanti` + `views_web`), conversion rates, and CSV export.
- **Hero Promotions & Luanti Blog Integration:** Supports scheduled community promotions and automatically surfaces the latest official article from `blog.luanti.org` in the Hero Showcase.

### ⭐ Genuine Community Ratings, Reviews & Discussions
- **Independent 1–5 Star Rating System:** Users can submit verified ratings and written reviews stored permanently in Cloudflare D1 alongside official ContentDB review threads.
- **Unrated Transparency:** Packages without community ratings cleanly suppress star indicators, avoiding misleading "0-star" penalties for brand new mods.
- **Aggregated Discussion Threads:** Links directly to upstream Luanti forum discussion threads and issue trackers alongside native community feedback.

### 🔐 Multi-Provider Authentication & Role-Based Moderation
- **Universal OAuth 2.0 & PAT Support:** One-click OAuth authentication with Codeberg, Mesehub, GitLab, GitHub, and ContentDB, plus Personal Access Token (PAT) verification for developer automation.
- **Cryptographic HTTP-Only Session Security:** Issues stateless HMAC-SHA256 signed `lh_session` cookies with 30-day lifespans and strict `SameSite=Lax` protection against cross-site scripting (XSS) and token theft.
- **Role-Based Moderation:** Built-in moderation queue for administrators and verified moderators with emergency package delisting and takedown capabilities.

### 🛡️ Edge Security, Rate Limiting & Bot Protection
- **Sliding-Window IP Rate Limiter:** Protects mutation and search endpoints from denial-of-service abuse and credential stuffing at the Cloudflare edge.
- **Scraper & Bot Shield:** Mitigates aggressive automated crawlers on `/api/*` while granting unrestricted access to authentic Luanti in-game clients (`User-Agent: Luanti/5.x`).
- **Cross-Origin Hotlink Protection:** Prevents unauthorized third-party frontend scraping while preserving open in-game and API access.

### 🌍 Multi-Language Localization (i18n)
- **6 Supported Languages:** Fully translated in **English (`en`)**, **Slovak (`sk`)**, **German (`de`)**, **French (`fr`)**, **Spanish (`es`)**, and **Russian (`ru`)**.
- **Instant In-App Switching:** Change languages on the fly via the header selector, with automatic detection from browser preferences or deep-link parameter (`?lang=de`).

### ⚡ Modern PWA, Background Notifications, Deep Linking & Web Share Target
- **Installable PWA with Rich Install UI:** Full Web App Manifest compliant with modern W3C standards, featuring high-resolution icons, adaptive maskable icons, and 16:9 desktop / mobile screenshots that trigger Chromium's native Rich Install UI dialog.
- **Native OS Notifications & Background Sync:** Service Worker integration (`custom-sw.js`) supporting W3C Periodic Background Sync (`periodicSync`), One-Off Background Sync (`sync`), and Web Push so users receive OS notifications (with package thumbnails and monochrome badge) for updated Favorites/Downloads, new Git packages, community reviews, and official Luanti Blog posts even when the app window is minimized or in the background.
- **Web Share Target API (OS Share Sheet Integration):** When LuantiHub is installed as a PWA, it registers with Android and Windows as an OS-level Share Target for URLs and text. When browsing any mod repository on GitHub, Codeberg, or GitLab on your phone or PC, tap the native **Share** button &rarr; choose **LuantiHub**, and the app opens instantly with the repository URL prefilled in the submission dialog!
- **1-Click Pre-Filled Submission Deep Links:** Anyone can construct direct URLs that immediately open LuantiHub, launch the "Submit Git Package" modal, and prefill the Git repository URL:
  ```text
  https://luantihub.org/submit?url=https://github.com/owner/repository
  ```
- **Mod Author README Badges:** Mod developers can add a 1-click submission badge to their GitHub, GitLab, or Codeberg README so community members or server operators can instantly index and audit their mod on LuantiHub:
  ```markdown
  [![Submit to LuantiHub](https://img.shields.io/badge/Submit_to-LuantiHub-0284c7?style=flat-square&logo=cloudflare&logoColor=white)](https://luantihub.org/submit?url=https://github.com/YOUR_USERNAME/YOUR_REPOSITORY)
  ```
- **Custom Protocol Handlers (`web+luanti://`):** Registered URL protocol handler allowing external sites and community chat apps to deep-link directly into installed LuantiHub packages (`web+luanti://author/package_name`).
- **Reactive Offline Experience:** Built with Angular Service Worker (`@angular/service-worker`), proactive asset caching, and reactive online/offline state detection with an accessible offline mode indicator and automated catalog synchronization upon reconnection.
- **Window Controls Overlay (WCO) & Safe Area Insets:** Native desktop titlebar draggable integration on Windows/macOS/Linux, plus `env(safe-area-inset-bottom)` mobile padding preventing toast alert collisions with device gesture bars.
- **Edge Dynamic Meta Tags (SSR) & Dynamic Sitemap:** Cloudflare Pages Functions dynamically inject OpenGraph, Twitter Cards, and schema.org JSON-LD structured metadata at `/package/:author/:name` for rich social link previews on Discord, Telegram, and Reddit, with an automated XML sitemap at `/sitemap.xml`.

---

## 🎮 In-Game Luanti Setup

You can browse, install, and update packages from LuantiHub directly inside your Luanti client by changing the `contentdb_url` setting.

### Option 1: Configuration File (`luanti.conf`)

Add the following line to your `luanti.conf` (or `minetest.conf` on older versions):

```ini
contentdb_url = https://luantihub.org
```

#### Where to find `luanti.conf`:
| Platform | Default Path |
| :--- | :--- |
| **Linux** | `~/.luanti/luanti.conf` *(or `~/.minetest/minetest.conf`)* |
| **Windows** | `%APPDATA%\Luanti\luanti.conf` *(or inside your Luanti install folder)* |
| **macOS** | `~/Library/Application Support/luanti/luanti.conf` |
| **Android** | `/sdcard/Android/data/net.minetest.minetest/files/luanti.conf` |

### Option 2: In-Game Settings UI

1. Launch your **Luanti** client.
2. Click **Settings** &rarr; **All Settings**.
3. In the search box, type `contentdb_url`.
4. Double-click the setting and set the value to `https://luantihub.org`.
5. Click **Save**.
6. Switch to the **Content** tab in the main menu &ndash; you are now browsing LuantiHub!

---

## 🛠️ Getting Started (Local Development)

### Prerequisites

* **Node.js**: `>= 22.22.3` or `>= 24.15.0` (LTS recommended: `v24.x`)
* **npm**: `>= 10.0.0`
* **Git**

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/sakel-hub/luanti-hub.git
cd luanti-hub

# 2. Switch to the pinned Node version (.nvmrc pins v24.16.0)
nvm use

# 3. Install dependencies
npm install
```

### Running Locally

#### Mode 1: Frontend Development (`ng serve`)
Ideal for rapid UI, styling, and client-side testing. The app runs on `http://localhost:4200` and proxies `/api`, `/cdb-api`, `/mirror-api`, and `/blog-api` via [`proxy.conf.json`](proxy.conf.json) to live endpoints:

```bash
npm start
```

#### Mode 2: Full-Stack Edge Development (Wrangler + Pages Functions + Local D1)
Runs the full Cloudflare Pages Functions edge runtime and local SQLite D1 (persisted in `.wrangler/state`) on `http://localhost:8788`:

```bash
# 1. Authenticate Wrangler once (required by Cloudflare Workers AI [ai] remote binding)
npx wrangler login

# 2. Optional: copy local environment variables/secrets (skip if .dev.vars already exists)
cp .env.example .dev.vars

# 3. Initialize local SQLite D1 schema (first time only)
npm run db:schema:local

# 4. Build and start Pages dev server with live reload
npm run dev:cloudflare

# Or serve an existing dist/luanti-hub/browser build (pair with `npm run watch` in a second terminal):
npm run pages:dev
```

> **Tip (Wrangler v4 Remote Bindings):** `wrangler pages dev` does not accept a `--remote` CLI flag. `[ai]` uses `remote = true` in [`wrangler.toml`](wrangler.toml) because Workers AI has no local simulator (offline contributors without a Cloudflare account can use `npm start` or temporarily comment out `[ai]` in [`wrangler.toml`](wrangler.toml); `functions/` automatically falls back to static content-safety checks when `env.AI` is unbound). To connect local `pages:dev` to your remote Cloudflare D1 database instead of local SQLite, add `remote = true` under `[[d1_databases]]` in [`wrangler.toml`](wrangler.toml).

#### Database Schema Management

```bash
# Initialize / migrate local Miniflare D1 (.wrangler/state)
npm run db:schema:local
npm run db:migrate:local

# Initialize / migrate remote Cloudflare D1
npm run db:schema:remote
npm run db:migrate:remote
```

### Automated Testing & Quality Checks

```bash
# Run unit tests (Vitest interactive watch mode)
npm test

# Run unit tests once (CI / pre-commit single run)
npm test -- --watch=false

# Run strict TypeScript compilation check (app + spec)
npm run typecheck

# Verify CSP/header parity, PWA no-cache headers, sanitizer discipline, SW markers & 6-locale parity
npm run check:security

# Run Fallow architecture boundary & dead-code checks
npm run check:health

# Production build + Service Worker sync injection
npm run build
```

---

## 🏗️ Tech Stack & Architecture

| Layer | Technology | Details |
| :--- | :--- | :--- |
| **Frontend Framework** | [Angular 22](https://angular.dev) | Signals, Standalone Components, `OnPush` Change Detection, typed forms |
| **Styling** | [Tailwind CSS v4](https://tailwindcss.com) | Modern CSS engine with `@tailwindcss/postcss` & custom dark theme |
| **Icons** | [Lucide Angular](https://lucide.dev) | `@lucide/angular` icons + 2:1 isometric Luanti voxel SVG branding |
| **Edge Compute** | [Cloudflare Pages Functions](https://developers.cloudflare.com/pages/platform/functions/) | Serverless Edge Workers (`/functions/api/...`) |
| **Database** | [Cloudflare D1](https://developers.cloudflare.com/d1/) | Distributed serverless SQLite at the edge |
| **Authentication** | OAuth 2.0 & Web Crypto | HMAC-SHA256 sessions, HTTP-only cookies (`lh_session`), CSRF tokens |
| **Markdown Rendering** | [Marked](https://marked.js.org/) | GitHub-Flavored Markdown (GFM) with live sanitization |
| **PWA & Caching** | Angular Service Worker & Edge API | `@angular/service-worker`, offline outbox, isolate LRU + Edge `caches.default` |
| **Testing** | [Vitest](https://vitest.dev) | High-speed unit testing for client and edge functions |

> 📖 **Deep Dive Documentation:** For an in-depth breakdown of all front-end and back-end API flows, caching tiers, TTLs, and invalidation rules with a full Mermaid architecture diagram, see [`docs/api-and-cache-architecture.md`](docs/api-and-cache-architecture.md).

---

## ☁️ Cloudflare Production Deployment

LuantiHub deploys effortlessly to **Cloudflare Pages** with a **Cloudflare D1** SQLite database:

### 1. Create the D1 Database

```bash
npx wrangler d1 create luanti-registry-db
```

Paste the returned `database_id` into [`wrangler.toml`](wrangler.toml):

```toml
[[d1_databases]]
binding = "DB"
database_name = "luanti-registry-db"
database_id = "your-database-id-here"
```

Apply the database schema:

```bash
npm run db:schema:remote
```

### 2. Configure Cloudflare Pages Project

In the [Cloudflare Dashboard](https://dash.cloudflare.com/) &rarr; **Workers & Pages** &rarr; **Create application** &rarr; **Pages**:

* **Build command:** `npm run build`
* **Build output directory:** `dist/luanti-hub/browser`
* **Environment variables:** Set `NODE_VERSION = 22` or `24`

### 3. Bind D1 Database

In your Cloudflare Pages project &rarr; **Settings** &rarr; **Bindings**:
* Add a **D1 database** binding:
  * Variable name: `DB`
  * Database: `luanti-registry-db`

### 4. Environment Variables & Secrets

Configure the following variables in Pages project &rarr; **Settings** &rarr; **Variables and secrets** (or refer to [`.env.example`](.env.example)):

| Variable Name | Required | Purpose |
| :--- | :---: | :--- |
| `SESSION_SECRET` | **Yes** | 32+ byte cryptographic secret for HMAC-SHA256 session cookies (`openssl rand -hex 32`). |
| `KILL_SWITCH_SECRET` | Recommended | Bearer secret for emergency CLI/webhook package takedowns. |
| `ADMIN_USERS` | Recommended | Comma-separated list of admin handles (e.g. `admin_handle,github:handle,codeberg:handle`). |
| `ADMIN_SECRET` | Optional | Shared fallback secret for manual admin account verification. |
| `GITHUB_CLIENT_ID` / `_SECRET` / `_REDIRECT_URI` | Optional | GitHub 1-click OAuth integration. |
| `CODEBERG_CLIENT_ID` / `_SECRET` / `_REDIRECT_URI` | Optional | Codeberg 1-click OAuth integration. |
| `GITLAB_CLIENT_ID` / `_SECRET` / `_REDIRECT_URI` | Optional | GitLab 1-click OAuth integration. |
| `CONTENTDB_CLIENT_ID` / `_SECRET` / `_REDIRECT_URI` | Optional | ContentDB 1-click OAuth integration. |

---

## 🤝 Contributing & Translations

We welcome contributions of all kinds: bug reports, feature suggestions, UI polish, and especially **translations**! Please check our [Contributing Guidelines](CONTRIBUTING.md) for full details on development setup, code styles, and workflow.

* **Want to contribute code or translations via Git?** See the step-by-step guide below or in [`CONTRIBUTING.md`](CONTRIBUTING.md).
* **Want to translate without coding?** Submit your translations directly via [GitHub Issues](https://github.com/sakel-hub/luanti-hub/issues/new) using our [issue translation table](CONTRIBUTING.md#-option-3-submitting-translations-via-github-issues-no-code-required).

---

### 🌐 Contributing Translations (i18n)

LuantiHub uses a strictly type-safe, compile-time verified localization system located in [`src/app/core/i18n/`](src/app/core/i18n/). Every translation key is verified by TypeScript, so missing keys or typos are caught at build time.

Currently supported languages:
* 🇬🇧 **English** (`en`) &ndash; Default reference dictionary
* 🇸🇰 **Slovak** (`sk`)
* 🇩🇪 **German** (`de`)
* 🇫🇷 **French** (`fr`)
* 🇪🇸 **Spanish** (`es`)
* 🇷🇺 **Russian** (`ru`)

---

#### Adding a New Language (e.g. Italian `it`, Polish `pl`, Japanese `ja`)

**Step 1: Copy the reference dictionary**

Create your locale file by copying `src/app/core/i18n/locales/en.ts` to `src/app/core/i18n/locales/<localeId>.ts` (e.g. `it.ts`):

```bash
cp src/app/core/i18n/locales/en.ts src/app/core/i18n/locales/it.ts
```

**Step 2: Translate the strings**

Open `src/app/core/i18n/locales/it.ts` and translate the values:

```typescript
import { TranslationDictionary } from '../translation.types';

export const it: TranslationDictionary = {
  header: {
    title: 'LuantiHub',
    subtitle: 'Registro Pacchetti & Hub Contenuti',
    // ...
  },
  // ...
};
```

**Step 3: Register the Locale ID and metadata**

In [`src/app/core/i18n/translation.types.ts`](src/app/core/i18n/translation.types.ts), add your locale ID to `LocaleId` and metadata to `SUPPORTED_LOCALES`:

```typescript
export type LocaleId = 'en' | 'sk' | 'de' | 'fr' | 'es' | 'ru' | 'it';

export const SUPPORTED_LOCALES: LocaleMeta[] = [
  // ...
  { id: 'it', label: 'Italian', nativeLabel: 'Italiano' }
];
```

**Step 4: Register the dictionary in the service**

In [`src/app/core/i18n/translation.service.ts`](src/app/core/i18n/translation.service.ts), import your dictionary and add it to `DICTIONARIES`:

```typescript
import { it } from './locales/it';

const DICTIONARIES: Record<LocaleId, TranslationDictionary> = {
  en,
  sk,
  de,
  fr,
  es,
  ru,
  it
};
```

**Step 5: Verify type-safety**

Run the TypeScript compiler to ensure all dictionary keys are fully satisfied:

```bash
npx tsc --noEmit
```

**Step 6: Test in browser**

Start the development server (`npm start`) and navigate to `http://localhost:4200/?lang=it`, or use the header language selector to switch to your new language.

**Step 7: Submit a Pull Request**

Commit your new files and submit a PR titled `i18n: Add Italian (it) translation`.

---

## 💖 Support

If you find LuantiHub useful, consider supporting its continued open-source development and infrastructure:

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/M1E029PWMN)

---

## 📄 License & Legal

* **LuantiHub Source Code:** Licensed under the [GNU Lesser General Public License, version 2.1 or later (`LGPL-2.1-or-later`)](LICENSE.txt).
* **LuantiHub Visual Assets, Icons & Media:** All original LuantiHub visual assets, logos, isometric SVG icons, notification badges, and promotional graphics (`public/logo.svg`, `public/icons/*`, `public/banners/*`) are licensed under the [Creative Commons Attribution-ShareAlike 4.0 International License (`CC-BY-SA-4.0`)](https://creativecommons.org/licenses/by-sa/4.0/) (see [Part II of `LICENSE.txt`](LICENSE.txt)).
* **Game Packages & Mods:** All indexed packages, games, and texture packs remain the property of their respective creators under their declared open-source code and media licenses (SPDX).
* **Luanti Trademark:** Luanti is an open-source voxel game engine created by Perttu Ahola and contributors. LuantiHub is an independent community project and is not officially affiliated with or endorsed by the Luanti core development team.
