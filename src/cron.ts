import { DAY, HOUR, LIMITS } from './core/config.ts';
import { userById } from './core/auth.ts';
import { all, dropFiles, mail, one, rateLimit, run, st, tellOperator, willDrop } from './core/db.ts';
import type { Deps } from './core/deps.ts';
import { leave, purge, settle } from './week/match.ts';
import { WARN_MS } from './week/rules.ts';

/** 数分ごとに動かす。画面は期限の時刻で自分で消えるので、これが遅れても7日より長くは見えない */
export async function housekeeping(d: Deps): Promise<void> {
  const now = d.now(), failed: string[] = [];
  // 1つが失敗しても、ほかの消す処理は続ける
  const step = async (name: string, fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { failed.push(name); console.error(`housekeeping ${name} ${(e as Error).name}`); } };
  await step('settle', () => settle(d));
  await step('purge', () => purge(d));
  await step('warn', async () => {
    // 残り24時間のお知らせ。先に印を付けるので、2回は送らない
    const due = await all<{ id: string; a_id: string; b_id: string }>(d, 'UPDATE matches SET warned_at=?1 WHERE id IN (SELECT id FROM matches WHERE ended_at IS NULL AND warned_at IS NULL AND expires_at>?1 AND expires_at<=?2 ORDER BY expires_at LIMIT ?3) RETURNING id, a_id, b_id', now, now + WARN_MS, LIMITS.mailsPerRun / 2);
    for (const m of due) for (const id of [m.a_id, m.b_id]) { const u = await userById(d, id); if (u) await mail(d, u, 'お知らせがあります', 'もうすぐ消えるマッチがあります。残りは24時間を切りました。\nログインしてご確認ください。'); }
  });
  await step('age', async () => {
    // 72時間たっても確かめていない書類の画像は消して、送り直してもらう
    for (const a of await all<{ id: string; user_id: string; file_key: string }>(d, "SELECT id,user_id,file_key FROM age_checks WHERE status='pending' AND submitted_at<=? LIMIT 5", now - LIMITS.ageImageHours * HOUR)) {
      await d.db.batch([...willDrop(d, [a.file_key]), st(d, "UPDATE age_checks SET status='expired', file_key=NULL, doc_type='' WHERE id=?", a.id), st(d, "UPDATE users SET age_status='none', seen_at=?2 WHERE id=?1 AND age_status='pending'", a.user_id, now)]);
      await dropFiles(d, [a.file_key]);
      const u = await userById(d, a.user_id); if (u) await mail(d, u, 'お手続きのお願い', '年齢確認が間に合いませんでした。お手数ですが、もう一度画像を送ってください。');
    }
  });
  await step('files', async () => {
    for (const f of await all<{ k: string }>(d, 'SELECT k FROM file_drafts WHERE at<? LIMIT 20', now - HOUR)) {
      if (!(await all(d, 'SELECT 1 FROM photos WHERE file_key=?1 UNION SELECT 1 FROM age_checks WHERE file_key=?1', f.k)).length) await dropFiles(d, [f.k]); else await run(d, 'DELETE FROM file_drafts WHERE k=?', f.k);
    }
  });
  await step('people', async () => {
    // 止めてから90日たった人と、登録の途中で30日たった人の情報を消す
    for (const u of await all<{ id: string }>(d, "SELECT id FROM users WHERE (status='suspended' AND suspended_at<=?1) OR (status='active' AND age_status IN ('none','rejected') AND seen_at<=?2 AND created_at<=?2) LIMIT 10", now - LIMITS.suspendedDays * DAY, now - LIMITS.abandonedDays * DAY)) await leave(d, u.id, false);
  });
  await step('remind', async () => {
    // 見落としを防ぐため、残っている間は半日ごとに運営へ知らせる
    const wait = (await one<{ age: number; rep: number }>(d, "SELECT (SELECT COUNT(*) FROM age_checks WHERE status='pending' AND submitted_at<=?1) AS age, (SELECT COUNT(*) FROM reports WHERE status='open' AND created_at<=?1) AS rep", now - 6 * HOUR))!;
    if ((wait.age || wait.rep) && (await rateLimit(d, 'tell:rest', 1, 12 * HOUR))) await tellOperator(d, `確かめていないものが残っています。年齢確認${wait.age}件、通報${wait.rep}件です。`);
  });
  await step('expire', () => d.db.batch([
    ...['sessions', 'login_codes', 'rate_limits'].map((t) => st(d, `DELETE FROM ${t} WHERE expires_at<=?`, now)),
    st(d, "DELETE FROM reports WHERE status='closed' AND closed_at<=?", now - LIMITS.reportDays * DAY),
    st(d, 'DELETE FROM audit_log WHERE at<=?', now - LIMITS.auditDays * DAY),
  ]));
  if (failed.length) {
    if (await rateLimit(d, 'tell:failed', 1, 12 * HOUR).catch(() => true)) await tellOperator(d, `定期の片付けの一部が失敗しました(${failed.join('、')})。記録を確かめてください。`);
    throw new Error('housekeeping failed: ' + failed.join(','));
  }
}
