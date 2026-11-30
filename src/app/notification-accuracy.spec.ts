import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import {
  syncDebouncedGitVersionStamp,
  areEquivalentHexCommitShas,
  fetchGitRepoReleasesAndTags,
  fetchGitCommitTimestampIso,
  clearIsolateCachesForTests
} from '../../functions/api/lib/upstream';
import {
  areEquivalentCommitShas,
  computePackageVersionStamp,
  mergePackageVersionStamps,
  evaluatePackageStampAdvancement,
  evaluateCatalogNotificationsBatch
} from './core/utils/notification-engine';
import { PwaService } from './core/services/pwa.service';
import { SettingsService } from './core/services/settings.service';

function createMockGitSyncDb() {
  const executedQueries: Array<{ sql: string; args: any[] }> = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: any[]) {
          return {
            async run() {
              executedQueries.push({ sql, args });
              return { success: true };
            }
          };
        },
        async run() {
          executedQueries.push({ sql, args: [] });
          return { success: true };
        }
      };
    }
  };
  return { db, executedQueries };
}

describe('Notification Accuracy & Git Version Stamp Truthfulness', () => {
  let origFetch: typeof fetch;
  let origCaches: any;

  beforeEach(() => {
    origFetch = globalThis.fetch;
    origCaches = (globalThis as any).caches;
    clearIsolateCachesForTests();
    try {
      localStorage.removeItem('lh_known_package_versions_v1');
      localStorage.removeItem('luantihub_pkg_notify_cooldown_v1');
      localStorage.removeItem('lh_seen_notification_tags');
      localStorage.removeItem('lh_notif_baseline_seeded_at_v1');
    } catch {
      // ignore
    }
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    if (origCaches === undefined) {
      delete (globalThis as any).caches;
    } else {
      (globalThis as any).caches = origCaches;
    }
    clearIsolateCachesForTests();
  });

  it('never fabricates updated_at = now when syncDebouncedGitVersionStamp receives missing or future dates', async () => {
    const { db, executedQueries } = createMockGitSyncDb();
    const pkgRow = {
      id: 'SaKeL/x_player_armor',
      latest_commit_sha: '2535a983f0fd2bd347abf60cb63557672da96498',
      updated_at: '2026-10-29T14:14:42.977Z'
    };

    const bumpedEmpty = await syncDebouncedGitVersionStamp(
      db,
      pkgRow,
      '0c62c67cacc4b2f3b8438237540e692206f29413',
      true,
      ''
    );
    expect(bumpedEmpty).toBe(false);
    expect(pkgRow.latest_commit_sha).toBe('0c62c67cacc4b2f3b8438237540e692206f29413');
    expect(pkgRow.updated_at).toBe('2026-10-29T14:14:42.977Z');
    expect(executedQueries.some(q => q.sql.includes('updated_at = ?'))).toBe(false);

    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const bumpedFuture = await syncDebouncedGitVersionStamp(
      db,
      pkgRow,
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      true,
      futureIso
    );
    expect(bumpedFuture).toBe(false);
    expect(pkgRow.latest_commit_sha).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(pkgRow.updated_at).toBe('2026-10-29T14:14:42.977Z');
    expect(executedQueries.some(q => q.sql.includes('updated_at = ?'))).toBe(false);
  });

  it('recognizes 12-char vs 40-char equivalent hex SHAs and normalizes silently without bumping updated_at', async () => {
    expect(
      areEquivalentHexCommitShas('0c62c67cacc4', '0c62c67cacc4b2f3b8438237540e692206f29413')
    ).toBe(true);
    expect(areEquivalentHexCommitShas('0c62c67cacc4', 'ffffffffffff')).toBe(false);

    const { db, executedQueries } = createMockGitSyncDb();
    const pkgRow = {
      id: 'SaKeL/x_player_armor',
      latest_commit_sha: '0c62c67cacc4',
      updated_at: '2026-11-18T15:37:51.000Z'
    };

    const bumped = await syncDebouncedGitVersionStamp(
      db,
      pkgRow,
      '0c62c67cacc4b2f3b8438237540e692206f29413',
      true,
      new Date().toISOString()
    );
    expect(bumped).toBe(false);
    expect(pkgRow.latest_commit_sha).toBe('0c62c67cacc4b2f3b8438237540e692206f29413');
    expect(pkgRow.updated_at).toBe('2026-11-18T15:37:51.000Z');
    expect(executedQueries.some(q => q.sql.includes('updated_at = ?'))).toBe(false);
  });

  it('enriches undated plain Git tags from GitHub tags.atom even when /commits REST API returns 403', async () => {
    (globalThis as any).caches = undefined;

    const pktLine = (line: string) =>
      `${(line.length + 4).toString(16).padStart(4, '0')}${line}`;
    const infoRefsPayload =
      pktLine('# service=git-upload-pack\n') +
      '0000' +
      pktLine('0c62c67cacc4b2f3b8438237540e692206f29413 refs/tags/2.0.6\n') +
      pktLine('59cbc5b326e022f131646c193ad153c5f5682fe5 refs/tags/2.0.5\n') +
      '0000';

    const tagsAtomXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Tags from x_player_armor</title>
  <entry>
    <updated>2026-11-18T15:37:51Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/sakel-hub/x_player_armor/releases/tag/2.0.6"/>
    <title>2.0.6</title>
  </entry>
  <entry>
    <updated>2026-11-04T03:42:28Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/sakel-hub/x_player_armor/releases/tag/2.0.5"/>
    <title>2.0.5</title>
  </entry>
</feed>`;

    globalThis.fetch = vi.fn(async (input: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url.includes('info/refs?service=git-upload-pack')) {
        return new Response(infoRefsPayload, { status: 200 });
      }
      if (url.includes('api.github.com/repos/sakel-hub/x_player_armor/releases')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('api.github.com/repos/sakel-hub/x_player_armor/commits/')) {
        return new Response('rate limit exceeded', { status: 403 });
      }
      if (url.includes('github.com/sakel-hub/x_player_armor/tags.atom')) {
        return new Response(tagsAtomXml, { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
      }
      return new Response('', { status: 404 });
    }) as any;

    const discovered = await fetchGitRepoReleasesAndTags(
      'https://github.com/sakel-hub/x_player_armor',
      'SaKeL',
      'x_player_armor',
      '5.10',
      true
    );

    expect(discovered.length).toBeGreaterThanOrEqual(2);
    expect(discovered[0].tag_name).toBe('2.0.6');
    expect(discovered[0].commit_sha).toBe('0c62c67cacc4b2f3b8438237540e692206f29413');
    expect(discovered[0].released_at).toBe('2026-11-18T15:37:51Z');
    expect(discovered[1].tag_name).toBe('2.0.5');
    expect(discovered[1].released_at).toBe('2026-11-04T03:42:28Z');
  });

  it('treats 12-char boot SHA and 40-char detail SHA as equivalent in stamp merging and advancement checks', () => {
    const shortSha = '0c62c67cacc4';
    const fullSha = '0c62c67cacc4b2f3b8438237540e692206f29413';

    expect(areEquivalentCommitShas(shortSha, fullSha)).toBe(true);
    expect(
      mergePackageVersionStamps(`39833|2026-11-18T15:37:51Z|${shortSha}`, `|2026-11-18T15:37:51Z|${fullSha}`)
    ).toBe(`39833|2026-11-18T15:37:51Z|${fullSha}`);

    const nowMs = Date.now();
    const recentIso = new Date(nowMs - 60_000).toISOString();
    const evalSameCommit = evaluatePackageStampAdvancement(
      `39833|2026-11-18T15:37:51Z|${shortSha}`,
      `39833|${recentIso}|${fullSha}`,
      { nowMs, baselineSeededAt: nowMs - 2 * 3600 * 1000 }
    );
    expect(evalSameCommit.genuinelyAdvanced).toBe(false);
    expect(evalSameCommit.mergedStamp).toContain(fullSha);
  });

  it('suppresses false updates on SaKeL/x_player_armor stale 11-day catch-up and same-release timestamp backfills across foreground & SW', async () => {
    const pwaService = TestBed.inject(PwaService);
    const settingsService = TestBed.inject(SettingsService);
    settingsService.notificationsEnabled.set(true);
    settingsService.notifyPackageUpdates.set(true);

    const nowMs = Date.now();
    const stale11DaysIso = new Date(nowMs - 11 * 24 * 3600 * 1000).toISOString();
    const freshBackfillIso = new Date(nowMs - 30_000).toISOString();
    const baselineSeededAt = nowMs - 2 * 3600 * 1000;
    localStorage.setItem('lh_notif_baseline_seeded_at_v1', String(baselineSeededAt));

    // Seed baseline with release 39833 and old tag SHA (or empty updated_at before backfill)
    await pwaService.checkAndNotifyUpdatedPackages(
      [
        {
          id: 'SaKeL/x_player_armor',
          author: 'SaKeL',
          name: 'x_player_armor',
          title: 'X Player Armor',
          type: 'mod',
          release_id: 39833,
          latest_commit_sha: '2535a983f0fd2bd347abf60cb63557672da96498'
        }
      ],
      { isBaselineSeedAllowed: true }
    );

    const sentForeground: any[] = [];
    pwaService.sendNativeNotification = async (payload: any) => {
      sentForeground.push(payload);
      return true;
    };

    // Case 1: Timestamp backfill (`"" -> freshBackfillIso`) on the SAME ContentDB release 39833 even with caught-up SHA
    const fgBackfillCount = await pwaService.checkAndNotifyUpdatedPackages(
      [
        {
          id: 'SaKeL/x_player_armor',
          author: 'SaKeL',
          name: 'x_player_armor',
          title: 'X Player Armor',
          type: 'mod',
          release_id: 39833,
          latest_commit_sha: '0c62c67cacc4b2f3b8438237540e692206f29413',
          updated_at: freshBackfillIso
        }
      ],
      { isBaselineSeedAllowed: false }
    );
    expect(fgBackfillCount).toBe(0);
    expect(sentForeground.length).toBe(0);

    // Case 2: Accurate 11-day-old timestamp on SW evaluation is rejected by both backfill & 12h recency gates
    const swBatch = evaluateCatalogNotificationsBatch(
      {
        packages: [
          {
            id: 'SaKeL/x_player_armor',
            author: 'SaKeL',
            name: 'x_player_armor',
            title: 'X Player Armor',
            type: 'mod',
            release_id: 39833,
            latest_commit_sha: '0c62c67cacc4b2f3b8438237540e692206f29413',
            updated_at: stale11DaysIso
          }
        ]
      },
      {
        prefs: {
          notificationsEnabled: true,
          notifyPackageUpdates: true,
          notifyNewGitPackages: true,
          notifyNewReviews: true
        },
        baselineSeededAt,
        knownPackageVersions: {
          'sakel/x_player_armor': `39833||2535a983f0fd2bd347abf60cb63557672da96498`
        },
        packageUpdateCooldowns: {}
      },
      nowMs
    );
    expect(swBatch.notifications.length).toBe(0);
  });

  it('still emits a single accurate notification when a package genuinely publishes a recent update (<12h)', async () => {
    const pwaService = TestBed.inject(PwaService);
    const settingsService = TestBed.inject(SettingsService);
    settingsService.notificationsEnabled.set(true);
    settingsService.notifyPackageUpdates.set(true);

    const nowMs = Date.now();
    const baselineSeededAt = nowMs - 2 * 3600 * 1000;
    const prevIso = new Date(nowMs - 48 * 3600 * 1000).toISOString();
    const recentIso = new Date(nowMs - 5 * 60 * 1000).toISOString();
    localStorage.setItem('lh_notif_baseline_seeded_at_v1', String(baselineSeededAt));

    const prevPkg = {
      id: 'SaKeL/x_player_armor',
      author: 'SaKeL',
      name: 'x_player_armor',
      title: 'X Player Armor',
      type: 'mod',
      release_id: 39833,
      latest_commit_sha: '0c62c67cacc4',
      updated_at: prevIso
    };
    const nextPkg = {
      id: 'SaKeL/x_player_armor',
      author: 'SaKeL',
      name: 'x_player_armor',
      title: 'X Player Armor',
      type: 'mod',
      release_id: 40100,
      latest_commit_sha: '9999999999999999999999999999999999999999',
      updated_at: recentIso
    };

    await pwaService.checkAndNotifyUpdatedPackages([prevPkg], { isBaselineSeedAllowed: true });

    const sentForeground: any[] = [];
    pwaService.sendNativeNotification = async (payload: any) => {
      sentForeground.push(payload);
      return true;
    };

    const fgNotified = await pwaService.checkAndNotifyUpdatedPackages([nextPkg], {
      isBaselineSeedAllowed: false
    });
    expect(fgNotified).toBe(1);
    expect(sentForeground.length).toBe(1);
    expect(sentForeground[0].title).toContain('X Player Armor');
    expect(sentForeground[0].body).toContain('9999999');

    const swBatch = evaluateCatalogNotificationsBatch(
      { packages: [nextPkg] },
      {
        prefs: {
          notificationsEnabled: true,
          notifyPackageUpdates: true,
          notifyNewGitPackages: true,
          notifyNewReviews: true
        },
        baselineSeededAt,
        knownPackageVersions: {
          'sakel/x_player_armor': computePackageVersionStamp(prevPkg)
        },
        packageUpdateCooldowns: {}
      },
      nowMs
    );
    expect(swBatch.notifications.length).toBe(1);
    expect(swBatch.notifications[0].title).toBe(sentForeground[0].title);
    expect(swBatch.notifications[0].body).toBe(sentForeground[0].body);
  });

  it('fetches exact GitHub commit Atom timestamps by SHA or slashed branch without returning unrelated commit dates', async () => {
    const requestedUrls: string[] = [];
    const targetSha = '0c62c67cacc4b2f3b8438237540e692206f29413';

    globalThis.fetch = vi.fn(async (input: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      requestedUrls.push(url);
      if (url === `https://github.com/sakel-hub/x_player_armor/commits/${targetSha}.atom`) {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>tag:github.com,2008:Grit::Commit/${targetSha}</id>
    <updated>2026-11-18T15:37:51Z</updated>
  </entry>
</feed>`,
          { status: 200 }
        );
      }
      if (url === 'https://github.com/sakel-hub/x_player_armor/commits/deadbeefdeadbeef.atom') {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>tag:github.com,2008:Grit::Commit/1111111111111111111111111111111111111111</id>
    <updated>2026-11-29T10:00:00Z</updated>
  </entry>
</feed>`,
          { status: 200 }
        );
      }
      if (url === 'https://github.com/sakel-hub/x_player_armor/commits/release/v2.atom') {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>tag:github.com,2008:Grit::Commit/2222222222222222222222222222222222222222</id>
    <updated>2026-11-20T08:15:00Z</updated>
  </entry>
</feed>`,
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    }) as any;

    const exactTs = await fetchGitCommitTimestampIso(
      'https://github.com/sakel-hub/x_player_armor',
      'master',
      targetSha
    );
    expect(exactTs).toBe('2026-11-18T15:37:51.000Z');

    const unmatchedTs = await fetchGitCommitTimestampIso(
      'https://github.com/sakel-hub/x_player_armor',
      'master',
      'deadbeefdeadbeef'
    );
    expect(unmatchedTs).toBeNull();

    const branchTs = await fetchGitCommitTimestampIso(
      'https://github.com/sakel-hub/x_player_armor',
      'release/v2',
      null
    );
    expect(branchTs).toBe('2026-11-20T08:15:00.000Z');
    expect(requestedUrls).toContain('https://github.com/sakel-hub/x_player_armor/commits/release/v2.atom');
  });

  it('does not break early on unsorted Smart HTTP tags before enriching the newest release date', async () => {
    (globalThis as any).caches = undefined;

    const pktLine = (line: string) =>
      `${(line.length + 4).toString(16).padStart(4, '0')}${line}`;
    // Deliberately put older tag `1.0.0` before `2.0.6` in Smart HTTP order
    const infoRefsPayload =
      pktLine('# service=git-upload-pack\n') +
      '0000' +
      pktLine('1111111111111111111111111111111111111111 refs/tags/1.0.0\n') +
      pktLine('0c62c67cacc4b2f3b8438237540e692206f29413 refs/tags/2.0.6\n') +
      '0000';

    const releasesAtomXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <updated>2026-11-18T15:37:51Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/sakel-hub/x_player_armor/releases/tag/2.0.6"/>
    <title>2.0.6</title>
  </entry>
</feed>`;

    const tagsAtomOnlyOlder = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <updated>2026-10-01T00:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/sakel-hub/x_player_armor/releases/tag/1.0.0"/>
    <title>1.0.0</title>
  </entry>
</feed>`;

    globalThis.fetch = vi.fn(async (input: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url.includes('info/refs?service=git-upload-pack')) {
        return new Response(infoRefsPayload, { status: 200 });
      }
      if (url.includes('api.github.com/repos/sakel-hub/x_player_armor/releases')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('github.com/sakel-hub/x_player_armor/tags.atom')) {
        return new Response(tagsAtomOnlyOlder, { status: 200 });
      }
      if (url.includes('github.com/sakel-hub/x_player_armor/releases.atom')) {
        return new Response(releasesAtomXml, { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as any;

    const discovered = await fetchGitRepoReleasesAndTags(
      'https://github.com/sakel-hub/x_player_armor',
      'SaKeL',
      'x_player_armor',
      '5.10',
      true
    );

    expect(discovered[0].tag_name).toBe('2.0.6');
    expect(discovered[0].released_at).toBe('2026-11-18T15:37:51Z');
  });
});
