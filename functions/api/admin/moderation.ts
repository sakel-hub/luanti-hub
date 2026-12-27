// Admin & Author Moderation Queue, Communication, Pagination & 404 Live Re-Check Endpoint
import {
  verifySessionToken,
  parseCookies,
  checkIsAdmin,
  verifyStrictPackageAuthorOwnership,
  verifySameOriginMutation
} from '../auth/lib/session';
import {
  ensureModerationColumns,
  ensureExtendedPackageColumns,
  fetchUpstreamJsonCached,
  fetchWithAnubisSupport,
  autoResolveBrokenRepoReport,
  invalidateEdgeCacheKeys,
  sanitizePublicErrorMessage,
  buildPackageCacheInvalidationKeys,
  BOOT_CATALOG_EDGE_CACHE_KEY
} from '../lib/upstream';
import {
  isUntrustedTunnelOrPrivateHost,
  detectGitProviderFromUrl
} from '../../../src/app/core/config/git-providers.config';

interface Env {
  DB?: any;
  SESSION_SECRET?: string;
  ADMIN_USERS?: string;
}

export async function probePackageGitOnline(
  db: any,
  packageId: string
): Promise<{ online: boolean; checkedUrl: string }> {
  const [rawAuthor, rawName] = packageId.split('/');
  const author = (rawAuthor || '').trim();
  const name = (rawName || '').trim();

  let repoUrl = '';
  if (db) {
    try {
      const pkgRow = await db.prepare(
        `SELECT repo_url FROM packages WHERE LOWER(id) = LOWER(?) LIMIT 1`
      ).bind(packageId).first();
      if (pkgRow?.repo_url) {
        repoUrl = String(pkgRow.repo_url).trim();
      }
    } catch {
      // ignore
    }
  }

  if (!repoUrl && author && name) {
    const upstream = await fetchUpstreamJsonCached<any>(
      `/packages/${encodeURIComponent(author)}/${encodeURIComponent(name)}/`,
      120
    );
    const upstreamRepo = upstream?.repo || upstream?.repo_url;
    if (upstreamRepo) {
      repoUrl = String(upstreamRepo).trim();
    }
  }

  const candidateUrls: string[] = [];
  if (repoUrl) {
    candidateUrls.push(repoUrl.replace(/\.git$/i, '').replace(/\/+$/, ''));
  }
  if (author && name) {
    candidateUrls.push(
      `https://codeberg.org/${author}/${name}`,
      `https://github.com/${author}/${name}`,
      `https://gitlab.com/${author}/${name}`
    );
  }

  const uniqueUrls = Array.from(new Set(candidateUrls)).filter(
    u => /^https?:\/\//i.test(u) && !isUntrustedTunnelOrPrivateHost(u)
  );
  for (const url of uniqueUrls) {
    const signal = AbortSignal.timeout(2500);
    try {
      const res = await fetchWithAnubisSupport(url, {
        method: 'HEAD',
        redirect: 'follow',
        signal,
        headers: {
          'User-Agent': 'LuantiHub/1.0 (+https://luantihub.org)'
        }
      });
      if (res.ok) {
        return { online: true, checkedUrl: url };
      }
      if (res.status === 405 || res.status === 403 || res.status === 501) {
        const getRes = await fetchWithAnubisSupport(url, {
          method: 'GET',
          redirect: 'follow',
          signal,
          headers: {
            'User-Agent': 'LuantiHub/1.0 (+https://luantihub.org)'
          }
        });
        if (getRes.ok) {
          return { online: true, checkedUrl: url };
        }
      }
    } catch {
      // Try next candidate
    }
  }

  return {
    online: false,
    checkedUrl: uniqueUrls[0] || `https://github.com/${packageId}`
  };
}

export async function autoHealOpenSystemBrokenReports(db: any): Promise<number> {
  if (!db) return 0;
  let healedCount = 0;
  try {
    const openAutoBrokenRes = await db.prepare(`
      SELECT DISTINCT package_id
      FROM moderation_reports
      WHERE status = 'open'
        AND reason = 'broken'
        AND reporter_user_id IN ('system-git-monitor', 'system-git-sync')
      ORDER BY created_at DESC
      LIMIT 5
    `).all();
    const rows = openAutoBrokenRes?.results || [];
    for (const row of rows) {
      const pkgId = String(row?.package_id || '').trim();
      if (!pkgId) continue;
      const probe = await probePackageGitOnline(db, pkgId);
      if (probe.online) {
        const resolved = await autoResolveBrokenRepoReport(
          db,
          pkgId,
          `Automated live re-check confirmed repository (${probe.checkedUrl}) is online (HTTP 200 OK).`
        );
        if (resolved) {
          healedCount++;
        }
      }
    }
  } catch {
    // Non-fatal background auto-heal
  }
  return healedCount;
}

let lastAdminAutoHealTs = 0;

export async function onRequestGet(context: { request: Request; env: Env }) {
  const { request, env } = context;

  if (!env.DB) {
    return Response.json({
      reports: [],
      moderatedPackages: [],
      delistedPackages: [],
      registeredMembers: [],
      registeredMembersCount: 0,
      openCount: 0,
      closedCount: 0,
      total: 0,
      page: 1,
      pageSize: 10,
      totalPages: 1
    });
  }

  const cookies = parseCookies(request);
  const sessionToken = cookies['lh_session'];
  if (!sessionToken) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const userId = await verifySessionToken(sessionToken, env.SESSION_SECRET);
  if (!userId) {
    return Response.json({ error: 'Invalid session' }, { status: 401 });
  }

  await ensureModerationColumns(env.DB);

  const currentUser = await env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(userId).first();
  const idRes = await env.DB.prepare(
    `SELECT provider, provider_username as username, verified FROM user_identities WHERE user_id = ?`
  ).bind(userId).all();
  const identities = idRes.results || [];

  const url = new URL(request.url);
  const isMineOnly = url.searchParams.get('mine') === '1';

  // Mode A: Reporter / Package Author fetching their own submitted reports & package alerts (Paginated)
  if (isMineOnly) {
    try {
      const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
      const pageSize = Math.min(25, Math.max(1, parseInt(url.searchParams.get('limit') || '5', 10) || 5));
      const offset = (page - 1) * pageSize;

      const verifiedHandles = identities
        .filter((i: any) => Boolean(i.verified))
        .map((i: any) => String(i.username || '').toLowerCase())
        .filter(Boolean);
      const authorHandles = Array.from(new Set(verifiedHandles));

      const authorClause = authorHandles.length > 0
        ? `OR LOWER(SUBSTR(r.package_id, 1, INSTR(r.package_id, '/') - 1)) IN (${authorHandles.map(() => '?').join(', ')})`
        : '';

      const totalRes = await env.DB.prepare(`
        SELECT COUNT(*) AS cnt
        FROM moderation_reports r
        WHERE r.reporter_user_id = ? ${authorClause}
      `).bind(userId, ...authorHandles).first();
      const total = Number(totalRes?.cnt || 0);
      const totalPages = Math.max(1, Math.ceil(total / pageSize));

      const myReportsRes = await env.DB.prepare(`
        SELECT
          r.id,
          r.package_id,
          r.reporter_user_id,
          r.reason,
          r.details,
          r.status,
          r.resolution_note,
          r.resolved_by,
          r.resolved_at,
          r.created_at,
          COALESCE(r.updated_at, r.resolved_at, r.created_at) AS updated_at,
          p.title AS package_title,
          p.status AS package_status,
          u.username AS reporter_username
        FROM moderation_reports r
        LEFT JOIN packages p ON LOWER(p.id) = LOWER(r.package_id)
        LEFT JOIN users u ON u.id = r.reporter_user_id
        WHERE r.reporter_user_id = ? ${authorClause}
        ORDER BY CASE WHEN r.status = 'open' THEN 0 ELSE 1 END, COALESCE(r.updated_at, r.created_at) DESC
        LIMIT ? OFFSET ?
      `).bind(userId, ...authorHandles, pageSize, offset).all();

      return Response.json(
        {
          reports: myReportsRes.results || [],
          total,
          page,
          pageSize,
          totalPages
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } catch (err: any) {
      return Response.json({
        reports: [],
        total: 0,
        page: 1,
        pageSize: 5,
        totalPages: 1,
        error: sanitizePublicErrorMessage(err, 'Could not load moderation reports.')
      });
    }
  }

  // Mode B: Admin Paginated Moderation Queue
  if (!checkIsAdmin(currentUser, identities, env.ADMIN_USERS)) {
    return Response.json({ error: 'Admin privileges required.' }, { status: 403 });
  }

  try {
    const statusFilter = (url.searchParams.get('status') || 'open').toLowerCase();
    const reasonFilter = (url.searchParams.get('reason') || 'all').toLowerCase();
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
    const pageSize = Math.min(25, Math.max(1, parseInt(url.searchParams.get('limit') || '10', 10) || 10));
    const offset = (page - 1) * pageSize;

    // Only auto-heal broken system reports on Admin page 1 with a 5-minute isolate cooldown
    const now = Date.now();
    if (page === 1 && statusFilter === 'open' && now - lastAdminAutoHealTs > 300_000) {
      lastAdminAutoHealTs = now;
      await autoHealOpenSystemBrokenReports(env.DB);
    }

    // 1. Global Open vs Closed Counters
    const countsRes = await env.DB.prepare(`
      SELECT
        SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_cnt,
        SUM(CASE WHEN status IN ('resolved', 'dismissed') THEN 1 ELSE 0 END) AS closed_cnt
      FROM moderation_reports
    `).first();
    const openCount = Number(countsRes?.open_cnt || 0);
    const closedCount = Number(countsRes?.closed_cnt || 0);

    // 2. Build Filtered Query + Total Count for Pagination
    const whereClauses: string[] = [];
    const bindParams: any[] = [];

    if (statusFilter === 'open') {
      whereClauses.push(`r.status = 'open'`);
    } else if (statusFilter === 'closed' || statusFilter === 'resolved' || statusFilter === 'dismissed') {
      whereClauses.push(`r.status IN ('resolved', 'dismissed')`);
    }

    if (reasonFilter && reasonFilter !== 'all') {
      whereClauses.push(`r.reason = ?`);
      bindParams.push(reasonFilter);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const totalRow = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM moderation_reports r ${whereSql}`
    ).bind(...bindParams).first();
    const total = Number(totalRow?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    const reportsRes = await env.DB.prepare(`
      SELECT
        r.id,
        r.package_id,
        r.reporter_user_id,
        r.reason,
        r.details,
        r.status,
        r.resolution_note,
        r.resolved_by,
        r.resolved_at,
        r.created_at,
        COALESCE(r.updated_at, r.resolved_at, r.created_at) AS updated_at,
        p.title AS package_title,
        p.status AS package_status,
        u.username AS reporter_username
      FROM moderation_reports r
      LEFT JOIN packages p ON LOWER(p.id) = LOWER(r.package_id)
      LEFT JOIN users u ON u.id = r.reporter_user_id
      ${whereSql}
      ORDER BY CASE WHEN r.status = 'open' THEN 0 ELSE 1 END, r.created_at DESC
      LIMIT ? OFFSET ?
    `).bind(...bindParams, pageSize, offset).all();

    const moderatedRes = await env.DB.prepare(`
      SELECT id, author_name AS author, name, title, type, status, status_reason AS moderation_reason, status_reason, flagged_at, updated_at
      FROM packages
      WHERE status IN ('flagged', 'delisted')
      ORDER BY updated_at DESC
    `).all();

    let registeredMembers: Array<{
      id: string;
      username: string;
      display_name?: string;
      avatar_url?: string;
      role: string;
      created_at: string;
      identities: Array<{ provider: string; username: string; verified: boolean }>;
    }> = [];
    let registeredMembersCount = 0;

    try {
      const membersCountRow = await env.DB.prepare(`
        SELECT COUNT(*) AS cnt
        FROM users u
        WHERE u.id NOT LIKE 'anon_%' AND u.id NOT LIKE 'ext_%'
      `).first();
      registeredMembersCount = Number(membersCountRow?.cnt || 0);

      const membersRes = await env.DB.prepare(`
        SELECT
          u.id,
          u.username,
          u.display_name,
          u.avatar_url,
          u.role,
          u.created_at,
          GROUP_CONCAT(ui.provider || ':' || ui.provider_username || ':' || COALESCE(ui.verified, 0), '|') AS raw_identities
        FROM users u
        LEFT JOIN user_identities ui ON ui.user_id = u.id
        WHERE u.id NOT LIKE 'anon_%' AND u.id NOT LIKE 'ext_%'
        GROUP BY u.id
        ORDER BY u.created_at DESC
        LIMIT 50
      `).all();

      registeredMembers = (membersRes?.results || []).map((row: any) => {
        const rawIdentities = String(row?.raw_identities || '').trim();
        const identities = rawIdentities
          ? rawIdentities
              .split('|')
              .map(entry => {
                const parts = entry.split(':');
                const provider = (parts[0] || '').trim();
                const verified = parts[parts.length - 1] === '1';
                const username = parts.slice(1, -1).join(':').trim();
                return provider && username ? { provider, username, verified } : null;
              })
              .filter(
                (item): item is { provider: string; username: string; verified: boolean } => Boolean(item)
              )
          : [];
        return {
          id: String(row?.id || ''),
          username: String(row?.username || ''),
          display_name: row?.display_name ? String(row.display_name) : undefined,
          avatar_url: row?.avatar_url ? String(row.avatar_url) : undefined,
          role: String(row?.role || 'user'),
          created_at: String(row?.created_at || ''),
          identities
        };
      });
    } catch {
      // Non-fatal if user_identities table is unavailable in minimal test databases
    }

    return Response.json({
      reports: reportsRes.results || [],
      moderatedPackages: moderatedRes.results || [],
      delistedPackages: moderatedRes.results || [],
      registeredMembers,
      registeredMembersCount,
      openCount,
      closedCount,
      total,
      page,
      pageSize,
      totalPages
    }, {
      headers: { 'Cache-Control': 'no-store' }
    });
  } catch (err: any) {
    return Response.json({
      reports: [],
      moderatedPackages: [],
      delistedPackages: [],
      registeredMembers: [],
      registeredMembersCount: 0,
      openCount: 0,
      closedCount: 0,
      total: 0,
      page: 1,
      pageSize: 10,
      totalPages: 1,
      error: sanitizePublicErrorMessage(err, 'Could not load moderation queue.')
    });
  }
}

export async function onRequestPost(context: { request: Request; env: Env }) {
  const csrfBlock = verifySameOriginMutation(context.request);
  if (csrfBlock) return csrfBlock;

  try {
    const { request, env } = context;

    if (!env.DB) {
      return Response.json({ error: 'Database binding not available.' }, { status: 503 });
    }

    const cookies = parseCookies(request);
    const sessionToken = cookies['lh_session'];
    if (!sessionToken) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = await verifySessionToken(sessionToken, env.SESSION_SECRET);
    if (!userId) {
      return Response.json({ error: 'Invalid session' }, { status: 401 });
    }

    await ensureModerationColumns(env.DB);
    await ensureExtendedPackageColumns(env.DB);

  const currentUser = await env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(userId).first();
  const idRes = await env.DB.prepare(
    `SELECT provider, provider_username as username, verified FROM user_identities WHERE user_id = ?`
  ).bind(userId).all();
  const identities = idRes.results || [];
  const isAdmin = checkIsAdmin(currentUser, identities, env.ADMIN_USERS);
  const actorUsername = currentUser?.username || 'moderator';

  const body = await request.json() as {
    action: 'dismiss' | 'resolve' | 'reopen' | 'reply' | 'recheck' | 'dismiss_all_broken' | 'clear_closed';
    reportId?: number | string;
    note?: string;
  };

  // Bulk Actions (Admin Only)
  if (body.action === 'dismiss_all_broken') {
    if (!isAdmin) {
      return Response.json({ error: 'Admin privileges required.' }, { status: 403 });
    }
    const res = await env.DB.prepare(`
      UPDATE moderation_reports
      SET status = 'dismissed',
          resolution_note = COALESCE(?, 'Bulk dismissed automated 404 reports.'),
          resolved_by = ?,
          resolved_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE status = 'open' AND reason = 'broken'
    `).bind(body.note?.trim() || null, actorUsername).run();

    return Response.json({
      success: true,
      updatedCount: Number(res?.meta?.changes || 0),
      message: 'All open broken-URL reports have been dismissed.'
    });
  }

  if (body.action === 'clear_closed') {
    if (!isAdmin) {
      return Response.json({ error: 'Admin privileges required.' }, { status: 403 });
    }
    const res = await env.DB.prepare(`
      DELETE FROM moderation_reports WHERE status IN ('resolved', 'dismissed')
    `).run();

    return Response.json({
      success: true,
      deletedCount: Number(res?.meta?.changes || 0),
      message: 'Cleared resolved and dismissed moderation history.'
    });
  }

  // Single-Report Actions
  if (!body.reportId) {
    return Response.json({ error: 'reportId is required.' }, { status: 400 });
  }

  const reportRow = await env.DB.prepare(
    `SELECT * FROM moderation_reports WHERE id = ? LIMIT 1`
  ).bind(body.reportId).first();

  if (!reportRow) {
    return Response.json({ error: 'Moderation report not found.' }, { status: 404 });
  }

  const pkgOwnerPrefix = String(reportRow.package_id || '').split('/')[0]?.toLowerCase() || '';
  const pkgRow = reportRow.package_id
    ? await env.DB.prepare(
        `SELECT id, author_id, author_name, provider, repo_url FROM packages WHERE LOWER(id) = LOWER(?) LIMIT 1`
      )
        .bind(String(reportRow.package_id))
        .first()
        .catch(() => null)
    : null;
  const isPackageAuthor = verifyStrictPackageAuthorOwnership(
    currentUser || (userId ? { id: userId } : null),
    identities,
    pkgRow || (pkgOwnerPrefix ? { author_name: pkgOwnerPrefix } : null),
    pkgOwnerPrefix
  );
  const isReporter = Boolean(reportRow.reporter_user_id && String(reportRow.reporter_user_id) === String(userId));

  // Action: Live Re-Check 404 Repository URL
  if (body.action === 'recheck') {
    if (!isAdmin && !isPackageAuthor && !isReporter) {
      return Response.json({ error: 'Forbidden' }, { status: 403 });
    }
    const probe = await probePackageGitOnline(env.DB, String(reportRow.package_id));
    if (probe.online) {
      const autoNote = `Repository verified online (HTTP 200 at ${probe.checkedUrl}). Report automatically resolved.`;
      await env.DB.prepare(`
        UPDATE moderation_reports
        SET status = 'resolved',
            resolution_note = ?,
            resolved_by = ?,
            resolved_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).bind(autoNote, actorUsername, reportRow.id).run();

      return Response.json({
        success: true,
        online: true,
        status: 'resolved',
        resolution_note: autoNote,
        message: autoNote
      });
    }

    const stillDownNote = body.note?.trim()
      ? body.note.trim()
      : `Re-checked ${probe.checkedUrl} — repository still returns HTTP 404.`;
    await env.DB.prepare(`
      UPDATE moderation_reports
      SET resolution_note = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).bind(stillDownNote, reportRow.id).run();

    return Response.json({
      success: true,
      online: false,
      status: reportRow.status,
      resolution_note: stillDownNote,
      message: stillDownNote
    });
  }

  // Action: Reply / Add Communication Note (Admin, Package Author, or Reporter)
  if (body.action === 'reply') {
    if (!isAdmin && !isPackageAuthor && !isReporter) {
      return Response.json({ error: 'Forbidden' }, { status: 403 });
    }
    const cleanNote = (body.note || '').trim();
    if (!cleanNote) {
      return Response.json({ error: 'Note message cannot be empty.' }, { status: 400 });
    }

    const roleTag = isAdmin ? 'Moderator' : isPackageAuthor ? 'Author' : 'Reporter';
    const formattedEntry = `[${roleTag} @${actorUsername}]: ${cleanNote}`;
    const combinedNote = reportRow.resolution_note
      ? `${reportRow.resolution_note}\n${formattedEntry}`
      : formattedEntry;

    await env.DB.prepare(`
      UPDATE moderation_reports
      SET resolution_note = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).bind(combinedNote.slice(0, 2000), reportRow.id).run();

    return Response.json({
      success: true,
      status: reportRow.status,
      resolution_note: combinedNote.slice(0, 2000),
      message: 'Note added to moderation report.'
    });
  }

  // Action: Resolve, Dismiss, or Reopen Report (Admin or Package Author for broken reports)
  if (!isAdmin && !(isPackageAuthor && reportRow.reason === 'broken')) {
    return Response.json({ error: 'Admin privileges required to change report status.' }, { status: 403 });
  }

  const nextStatus =
    body.action === 'dismiss'
      ? 'dismissed'
      : body.action === 'reopen'
        ? 'open'
        : 'resolved';

  const cleanNote = (body.note || '').trim();
  const formattedNote = cleanNote
    ? (reportRow.resolution_note
        ? `${reportRow.resolution_note}\n[Moderator @${actorUsername}]: ${cleanNote}`
        : `[Moderator @${actorUsername}]: ${cleanNote}`)
    : (reportRow.resolution_note || (nextStatus === 'dismissed' ? 'Dismissed by moderator.' : 'Resolved by moderator.'));

  await env.DB.prepare(`
    UPDATE moderation_reports
    SET status = ?,
        resolution_note = ?,
        resolved_by = ?,
        resolved_at = CASE WHEN ? = 'open' THEN NULL ELSE CURRENT_TIMESTAMP END,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).bind(
    nextStatus,
    formattedNote.slice(0, 2000),
    nextStatus === 'open' ? null : actorUsername,
    nextStatus,
    reportRow.id
  ).run();

  // If an admin resolves a [CLAIM_PACKAGE:<packageId>:<claimantUserId>] report,
  // grant verified author ownership of that package to the claimant!
  let packageClaimApproved = false;
  const claimMatch = String(reportRow.details || '').match(/^\[CLAIM_PACKAGE:([^:\]]+):([^:\]]+)\]/i);
  if (
    isAdmin &&
    nextStatus === 'resolved' &&
    String(reportRow.reason || '') === 'other' &&
    claimMatch &&
    claimMatch[1] &&
    claimMatch[2]
  ) {
    const claimedPkgId = claimMatch[1].trim();
    const claimantUserId = claimMatch[2].trim();
    const matchesReportRow =
      claimedPkgId.toLowerCase() === String(reportRow.package_id || '').trim().toLowerCase() &&
      claimantUserId === String(reportRow.reporter_user_id || '').trim();
    if (matchesReportRow) {
      const claimRes = await env.DB.prepare(`
        UPDATE packages
        SET author_id = ?,
            status = CASE
              WHEN status = 'flagged' AND status_reason LIKE '[ADMIN] Pending repository ownership%' THEN 'active'
              ELSE status
            END,
            status_reason = CASE
              WHEN status = 'flagged' AND status_reason LIKE '[ADMIN] Pending repository ownership%' THEN NULL
              ELSE status_reason
            END,
            flagged_at = CASE
              WHEN status = 'flagged' AND status_reason LIKE '[ADMIN] Pending repository ownership%' THEN NULL
              ELSE flagged_at
            END,
            updated_at = CURRENT_TIMESTAMP
        WHERE LOWER(id) = LOWER(?)
      `).bind(claimantUserId, claimedPkgId).run().catch(() => null);
      let claimChanges = Number(claimRes?.meta?.changes || 0);
      const [pkgAuthor, pkgName] = claimedPkgId.split('/');
      if (claimChanges === 0 && pkgAuthor && pkgName) {
        const existingClaimTarget = await env.DB.prepare(
          `SELECT id FROM packages WHERE LOWER(id) = LOWER(?) LIMIT 1`
        )
          .bind(claimedPkgId)
          .first()
          .catch(() => null);
        if (!existingClaimTarget?.id) {
          const upstreamCdb = await fetchUpstreamJsonCached<any>(
            `/packages/${encodeURIComponent(pkgAuthor)}/${encodeURIComponent(pkgName)}/`,
            600
          ).catch(() => null);
          const detailsRepoMatch = String(reportRow.details || '').match(/\((https:\/\/[^\s)]+)\)/i);
          const detailsRepoUrl =
            detailsRepoMatch?.[1] && !isUntrustedTunnelOrPrivateHost(detailsRepoMatch[1])
              ? detailsRepoMatch[1].trim()
              : '';
          const seedTitle = upstreamCdb?.title || pkgName;
          const seedType =
            upstreamCdb?.type && ['mod', 'game', 'txp', 'modpack'].includes(String(upstreamCdb.type))
              ? String(upstreamCdb.type)
              : 'mod';
          const seedShortDesc = upstreamCdb?.short_desc || upstreamCdb?.short_description || '';
          const seedRepoUrl = upstreamCdb?.repo || upstreamCdb?.repo_url || detailsRepoUrl || '';
          const detectedForge = seedRepoUrl ? detectGitProviderFromUrl(seedRepoUrl) : null;
          const seedProvider = upstreamCdb ? 'contentdb' : (detectedForge?.provider || 'custom');
          const seedLicense = upstreamCdb?.license || 'MIT';
          const seedMediaLicense = upstreamCdb?.media_license || seedLicense;
          if (upstreamCdb || seedRepoUrl) {
            const seedRes = await env.DB.prepare(`
              INSERT OR IGNORE INTO packages (
                id, author_id, author_name, name, title, type, short_desc,
                repo_url, provider, license, media_license, score, status
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'active')
            `)
              .bind(
                claimedPkgId,
                claimantUserId,
                pkgAuthor,
                pkgName,
                seedTitle,
                seedType,
                seedShortDesc,
                seedRepoUrl,
                seedProvider,
                seedLicense,
                seedMediaLicense
              )
              .run()
              .catch(() => null);
            claimChanges = Number(seedRes?.meta?.changes || 0);
          }
        }
      }
      if (claimChanges > 0) {
        packageClaimApproved = true;
        await invalidateEdgeCacheKeys(
          pkgAuthor && pkgName
            ? buildPackageCacheInvalidationKeys(pkgAuthor, pkgName, {
                includeBootCatalog: true,
                includeAuthorProfile: true
              })
            : [BOOT_CATALOG_EDGE_CACHE_KEY]
        );
      }
    }
  }

  // If an admin dismisses an Automated Content Safety Hold report (false positive),
  // automatically approve and publish the held package (`status = 'active'`)!
  let packageApprovedAndPublished = false;
  if (isAdmin && nextStatus === 'dismissed' && reportRow.package_id) {
    const pkgId = String(reportRow.package_id);
    const approveRes = await env.DB.prepare(`
      UPDATE packages
      SET status = 'active',
          status_reason = NULL,
          flagged_at = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE LOWER(id) = LOWER(?)
        AND status = 'flagged'
        AND (status_reason LIKE '[ADMIN] Automated Content Safety%' OR ? = 'system-content-guard')
    `).bind(pkgId, String(reportRow.reporter_user_id || '')).run().catch(() => null);

    if (Number(approveRes?.meta?.changes || 0) > 0) {
      packageApprovedAndPublished = true;
      const [pkgAuthor, pkgName] = pkgId.split('/');
      await invalidateEdgeCacheKeys(
        pkgAuthor && pkgName
          ? buildPackageCacheInvalidationKeys(pkgAuthor, pkgName, {
              includeBootCatalog: true,
              includeAuthorProfile: true
            })
          : [BOOT_CATALOG_EDGE_CACHE_KEY]
      );
    }
  }

    return Response.json({
      success: true,
      status: nextStatus,
      packageApproved: packageApprovedAndPublished || packageClaimApproved,
      resolution_note: formattedNote.slice(0, 2000),
      message: packageClaimApproved
        ? `Report #${reportRow.id} resolved and package ownership granted to claimant.`
        : packageApprovedAndPublished
          ? `Report #${reportRow.id} dismissed and package '${reportRow.package_id}' approved for the public catalog.`
          : `Report #${reportRow.id} marked as ${nextStatus}.`
    });
  } catch (err: any) {
    return Response.json(
      { error: sanitizePublicErrorMessage(err, 'Could not process moderation action.') },
      { status: 500 }
    );
  }
}
