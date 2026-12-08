-- LuantiHub Multi-Provider D1 Database Schema
-- Run locally:  npx wrangler d1 execute luanti-registry-db --local --file=./functions/schema.sql
-- Run remotely: npx wrangler d1 execute luanti-registry-db --remote --file=./functions/schema.sql

-- 1. Core Users Table
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,                 -- UUID for LuantiHub core account
    username TEXT UNIQUE NOT NULL,       -- Display / Profile handle
    display_name TEXT,
    avatar_url TEXT,
    bio TEXT,
    role TEXT DEFAULT 'user' CHECK(role IN ('user', 'moderator', 'admin')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 2. Multi-Provider Linked Identities (Codeberg, GitLab, GitHub, ContentDB)
CREATE TABLE IF NOT EXISTS user_identities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,               -- Foreign key to users(id)
    provider TEXT NOT NULL,              -- 'codeberg', 'gitlab', 'github', 'contentdb'
    provider_user_id TEXT NOT NULL,      -- Provider's unique account ID
    provider_username TEXT NOT NULL,     -- Username on that platform
    profile_url TEXT,
    avatar_url TEXT,
    verified BOOLEAN DEFAULT TRUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(provider, provider_user_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 3. Packages Table (Mods, Games, Texture Packs, Modpacks)
CREATE TABLE IF NOT EXISTS packages (
    id TEXT PRIMARY KEY,                 -- "author/name" (e.g. "creator/sky_realm")
    author_id TEXT,                      -- Foreign key to users(id)
    author_name TEXT NOT NULL,
    name TEXT NOT NULL,                  -- Technical name from mod.conf
    title TEXT NOT NULL,
    type TEXT CHECK(type IN ('mod', 'game', 'txp', 'modpack')) NOT NULL,
    short_desc TEXT,
    long_desc TEXT,
    repo_url TEXT NOT NULL,
    provider TEXT DEFAULT 'github',      -- 'codeberg', 'gitlab', 'github', 'contentdb'
    default_branch TEXT DEFAULT 'master',
    thumbnail_url TEXT,
    banner_url TEXT,
    license TEXT NOT NULL,
    media_license TEXT NOT NULL,
    tags TEXT,                           -- JSON array of tag strings
    badge_tags TEXT,                     -- JSON array of verified LuantiHub / curator badge tags
    dependencies TEXT,                   -- JSON array of required dependency names
    optional_dependencies TEXT,          -- JSON array of optional dependency names
    min_minetest_version TEXT DEFAULT '5.0.0',
    max_minetest_version TEXT,
    status TEXT DEFAULT 'active' CHECK(status IN ('active', 'flagged', 'delisted')),
    status_reason TEXT,                  -- Reason for flag/delist (e.g. DMCA, Malware)
    flagged_at DATETIME,
    downloads_count INTEGER DEFAULT 0,
    contentdb_downloads INTEGER DEFAULT 0,
    luantihub_downloads INTEGER DEFAULT 0,
    download_size INTEGER,
    file_size TEXT,
    donate_url TEXT,
    translation_url TEXT,
    forum_url TEXT,
    issue_tracker TEXT,
    video_url TEXT,
    video_thumbnail_url TEXT,
    dev_state TEXT,
    provides TEXT,
    content_warnings TEXT,               -- JSON array of content warning identifiers
    ai_disclosures TEXT,                 -- JSON array of AI disclosure identifiers
    maintainers TEXT,                    -- JSON array of maintainer handles
    screenshots TEXT,                    -- JSON array of screenshot URLs
    screenshot_meta TEXT,                -- JSON array of screenshot metadata { url, title, width, height }
    supports_all_games INTEGER DEFAULT 0,-- Boolean flag when mod supports all Luanti games
    game_support TEXT,                   -- JSON array of compatible/incompatible games
    translations TEXT,                   -- JSON object of localized package metadata { [lang]: { title, short_desc, desc } }
    review_thread_counts TEXT,           -- JSON object { positive, neutral, negative }
    latest_commit_sha TEXT,              -- Latest Git commit SHA for update notification tracking
    metadata_synced_at DATETIME,         -- Timestamp when live Git/ContentDB metadata was last synchronized
    license_override INTEGER DEFAULT 0,  -- 1 when an author/admin explicitly overrode license in LuantiHub
    score REAL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (author_id) REFERENCES users(id)
);

-- 4. Releases Table (Git Release Archives)
CREATE TABLE IF NOT EXISTS releases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    package_id TEXT NOT NULL,
    version TEXT NOT NULL,
    tag_name TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    download_url TEXT NOT NULL,
    min_minetest_version TEXT DEFAULT '5.0.0',
    max_minetest_version TEXT,
    changelog TEXT,
    released_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE CASCADE
);

-- 5. Community Reviews & Ratings (1 to 5 Stars)
CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    package_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    rating INTEGER CHECK(rating BETWEEN 1 AND 5) NOT NULL,
    title TEXT,
    comment TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(package_id, user_id),
    FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 6. Daily Download & View Metrics (Top 10 Rollups & Author Time-Series Analytics)
CREATE TABLE IF NOT EXISTS package_daily_downloads (
    package_id TEXT NOT NULL,                         -- "author/name"
    download_date DATE NOT NULL DEFAULT (DATE('now')), -- YYYY-MM-DD
    downloads_count INTEGER NOT NULL DEFAULT 1,
    platform_luanti INTEGER NOT NULL DEFAULT 0,       -- Luanti / Minetest in-game client
    platform_web INTEGER NOT NULL DEFAULT 0,          -- Web browser / PWA / other
    reason_new INTEGER NOT NULL DEFAULT 0,            -- ?reason=new (in-game install)
    reason_update INTEGER NOT NULL DEFAULT 0,         -- ?reason=update (in-game update)
    reason_dependency INTEGER NOT NULL DEFAULT 0,     -- ?reason=dependency (auto dependency)
    reason_web INTEGER NOT NULL DEFAULT 0,            -- ?reason=web or browser download
    views_luanti INTEGER NOT NULL DEFAULT 0,          -- In-game detail views (/for-client/)
    views_web INTEGER NOT NULL DEFAULT 0,             -- Web modal detail views
    PRIMARY KEY (package_id, download_date)
);

-- 7. User Favorites (Synced across devices when logged in)
CREATE TABLE IF NOT EXISTS user_favorites (
    user_id TEXT NOT NULL,
    package_id TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, package_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 8. Per-User Package Download History & Counts (For Personalized Match Scoring)
CREATE TABLE IF NOT EXISTS user_downloads (
    user_id TEXT NOT NULL,
    package_id TEXT NOT NULL,
    download_count INTEGER NOT NULL DEFAULT 1,
    last_downloaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, package_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 9. Per-User Package View History & Counts (For Personalized Match Scoring & Cross-Device Taste Sync)
CREATE TABLE IF NOT EXISTS user_views (
    user_id TEXT NOT NULL,
    package_id TEXT NOT NULL,
    view_count INTEGER NOT NULL DEFAULT 1,
    last_viewed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, package_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 10. Hero Banner Promotions & Scheduled Community Highlights (+ Promotional Package Row #1)
CREATE TABLE IF NOT EXISTS promotions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    short_desc TEXT NOT NULL,
    banner_url TEXT NOT NULL DEFAULT '/promo.png',
    badge_text TEXT,
    cta_label TEXT NOT NULL DEFAULT 'Learn More',
    cta_url TEXT NOT NULL DEFAULT '/',
    secondary_cta_label TEXT,
    secondary_cta_url TEXT,
    starts_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL,
    priority INTEGER DEFAULT 100,
    show_in_hero INTEGER DEFAULT 1,      -- 1 = show slide in Hero Banner, 0 = package row only
    row_enabled INTEGER DEFAULT 0,       -- 1 = render as Swimlane Row #1 below Hero Banner
    row_title TEXT,                      -- Custom row title or i18n template key
    row_subtitle TEXT,                   -- Tooltip / subtitle description or i18n template key
    row_icon TEXT DEFAULT 'trophy',      -- 'trophy' | 'sparkles' | 'flame' | 'gamepad' | 'star' | 'rocket'
    row_filter_tags TEXT,                -- JSON array of tag names (e.g. '["jam_game_2026","gamejam"]')
    row_filter_type TEXT DEFAULT 'all',  -- 'all' | 'game' | 'mod' | 'txp'
    row_filter_source TEXT DEFAULT 'all',-- 'all' | 'official' | 'git'
    row_filter_author TEXT,              -- Optional author handle filter
    row_filter_query TEXT,               -- Optional keyword search filter
    row_pinned_packages TEXT,            -- JSON array of pinned "author/name" package IDs
    row_sort_by TEXT DEFAULT 'newest',   -- 'newest' | 'downloads' | 'rating' | 'trending'
    row_show_empty_cta INTEGER DEFAULT 1,-- 1 = render row with CTA even when 0 packages match yet
    translations TEXT,                   -- JSON object: Record<LocaleCode, { title?, short_desc?, badge_text?, cta_label?, secondary_cta_label?, row_title?, row_subtitle? }>
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 10b. Runtime Hero Promotions Table (Mirrors promotions with identical schema)
CREATE TABLE IF NOT EXISTS hero_promotions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    short_desc TEXT NOT NULL,
    banner_url TEXT NOT NULL DEFAULT '/promo.png',
    cta_label TEXT NOT NULL DEFAULT 'Learn More',
    cta_url TEXT NOT NULL DEFAULT '/',
    secondary_cta_label TEXT,
    secondary_cta_url TEXT,
    badge_text TEXT NOT NULL DEFAULT 'PROMOTED',
    starts_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 100,
    show_in_hero INTEGER NOT NULL DEFAULT 1,
    row_enabled INTEGER NOT NULL DEFAULT 0,
    row_title TEXT,
    row_subtitle TEXT,
    row_icon TEXT DEFAULT 'trophy',
    row_filter_tags TEXT,
    row_filter_type TEXT DEFAULT 'all',
    row_filter_source TEXT DEFAULT 'all',
    row_filter_author TEXT,
    row_filter_query TEXT,
    row_pinned_packages TEXT,
    row_sort_by TEXT DEFAULT 'newest',
    row_show_empty_cta INTEGER NOT NULL DEFAULT 1,
    translations TEXT,
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 12. Unified Catalog Tags (Mirrors ContentDB /api/tags/ + LuantiHub custom tags)
CREATE TABLE IF NOT EXISTS tags (
    name TEXT PRIMARY KEY,               -- Canonical lowercase tag ID (e.g. "jam_game_2026", "singleplayer")
    title TEXT NOT NULL,                 -- Display title (e.g. "Game Jam 2026", "Singleplayer")
    source TEXT DEFAULT 'contentdb',     -- 'contentdb' | 'luantihub' | 'custom'
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 13. Promotional / Synced Tag-to-Package Membership Mirror (ContentDB-agnostic offline persistence)
CREATE TABLE IF NOT EXISTS promo_tag_packages (
    tag_name TEXT NOT NULL,
    package_id TEXT NOT NULL,            -- Canonical "author/name"
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (tag_name, package_id)
);

-- 11. Moderation & Abuse Reports Queue (Supports Instant Kill Switch, Author Communication & Auto-Healing)
CREATE TABLE IF NOT EXISTS moderation_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    package_id TEXT NOT NULL,
    reporter_user_id TEXT,
    reason TEXT CHECK(reason IN ('dmca', 'malware', 'license', 'broken', 'inappropriate', 'other')) NOT NULL,
    details TEXT NOT NULL,
    status TEXT DEFAULT 'open' CHECK(status IN ('open', 'resolved', 'dismissed')),
    resolution_note TEXT,
    resolved_by TEXT,
    resolved_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 14. Sandbox Monthly Quota Circuit Breaker Ledger (Tracks Cloudflare Container $5/mo included quota per billing cycle)
CREATE TABLE IF NOT EXISTS sandbox_quota_usage (
    billing_cycle TEXT PRIMARY KEY,      -- e.g. "2026-11-02" (resets on the 2nd of each month)
    awake_seconds INTEGER NOT NULL DEFAULT 0,
    memory_gib_seconds REAL NOT NULL DEFAULT 0,
    disk_gb_seconds REAL NOT NULL DEFAULT 0,
    cpu_vcpu_seconds REAL NOT NULL DEFAULT 0,
    sessions_count INTEGER NOT NULL DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Indices for rapid querying by Luanti game engine, web search, moderation, and Top 10 rollups
CREATE INDEX IF NOT EXISTS idx_identities_user ON user_identities(user_id);
CREATE INDEX IF NOT EXISTS idx_identities_provider ON user_identities(provider, provider_username);
CREATE INDEX IF NOT EXISTS idx_identities_lower_prov_user ON user_identities(LOWER(provider_username));
CREATE INDEX IF NOT EXISTS idx_users_lower_username ON users(LOWER(username));
CREATE INDEX IF NOT EXISTS idx_packages_type ON packages(type);
CREATE INDEX IF NOT EXISTS idx_packages_status ON packages(status);
CREATE INDEX IF NOT EXISTS idx_packages_status_updated ON packages(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_packages_status_dl ON packages(status, downloads_count DESC);
CREATE INDEX IF NOT EXISTS idx_packages_author ON packages(author_name);
CREATE INDEX IF NOT EXISTS idx_packages_lower_id ON packages(LOWER(id));
CREATE INDEX IF NOT EXISTS idx_packages_lower_author_name ON packages(LOWER(author_name), LOWER(name));
CREATE INDEX IF NOT EXISTS idx_reviews_pkg ON reviews(package_id);
CREATE INDEX IF NOT EXISTS idx_reviews_lower_pkg ON reviews(LOWER(package_id));
CREATE INDEX IF NOT EXISTS idx_releases_lower_pkg ON releases(LOWER(package_id));
CREATE INDEX IF NOT EXISTS idx_pkg_downloads_date_count ON package_daily_downloads (download_date, downloads_count DESC);
CREATE INDEX IF NOT EXISTS idx_daily_dl_lower_pkg_date ON package_daily_downloads(LOWER(package_id), download_date);
CREATE INDEX IF NOT EXISTS idx_favorites_user ON user_favorites(user_id);
CREATE INDEX IF NOT EXISTS idx_favorites_lower_pkg ON user_favorites(LOWER(package_id));
CREATE INDEX IF NOT EXISTS idx_user_downloads_user ON user_downloads(user_id);
CREATE INDEX IF NOT EXISTS idx_user_views_user ON user_views(user_id, last_viewed_at DESC);
CREATE INDEX IF NOT EXISTS idx_promotions_window ON promotions(expires_at, priority DESC);
CREATE INDEX IF NOT EXISTS idx_hero_promotions_window ON hero_promotions(expires_at, priority DESC);
CREATE INDEX IF NOT EXISTS idx_promo_tag_pkgs_tag ON promo_tag_packages(LOWER(tag_name));
CREATE INDEX IF NOT EXISTS idx_promo_tag_pkgs_lower_pkg ON promo_tag_packages(LOWER(package_id));
CREATE INDEX IF NOT EXISTS idx_packages_lower_repo_url ON packages(LOWER(TRIM(repo_url)));
CREATE INDEX IF NOT EXISTS idx_packages_norm_slug ON packages(LOWER(author_name), LOWER(REPLACE(name, '-', '_')));
CREATE INDEX IF NOT EXISTS idx_reports_status ON moderation_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_pkg ON moderation_reports(package_id);
CREATE INDEX IF NOT EXISTS idx_reports_lower_pkg_status ON moderation_reports(LOWER(package_id), status);
CREATE INDEX IF NOT EXISTS idx_users_lower_trim_display ON users(LOWER(TRIM(display_name)));
CREATE INDEX IF NOT EXISTS idx_reviews_lower_pkg_rating ON reviews(LOWER(package_id), rating);
