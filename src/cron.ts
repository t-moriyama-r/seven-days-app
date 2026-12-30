import { DAY, HOUR, LIMITS, URGENT } from './core/config.ts';
import { all, beat, dropFiles, one, OPERATOR_SUBJECT, queueAge, queueMail, rateLimit, run, sealMail, sendMails, st, tellOperator, URGENT_SUBJECT, willDrop, STILL } from './core/db.ts';
import type { Deps } from './core/deps.ts';
import { sendOpened, tellStuck } from './core/waitlist.ts';
import { leave, purge, settle } from './week/match.ts';
import { sendNews } from './week/news.ts';
import { WARN_MS } from './week/rules.ts';

/** 数分ごとに動かす。画面は期限の時刻で自分で消えるので、これが遅れても7日より長くは見えない */
export async function housekeeping(d: Deps): Promise<void> {
  const now = d.now(), failed: string[] = [];
  // 1つが失敗しても、ほかの消す処理は続ける
  const step = async (name: string, fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { failed.push(name); console.error(`housekeeping ${name} ${(e as Error).name}`); } };
  await step('settle', () => settle(d));
  await step('purge', () => purge(d));
  await step('warn', async () => {
    // 残り24時間のお知らせ。控えるのと印を付けるのを同じまとまりで行うので、2回は控えず、途中で落ちても抜けない
    const due = 'SELECT id FROM matches WHERE ended_at IS NULL AND warned_at IS NULL AND expires_at>?1 AND expires_at<=?2 ORDER BY expires_at LIMIT ?3', p = [now, now + WARN_MS, LIMITS.mailsPerRun / 2];
    await d.db.batch([
      st(d, `INSERT INTO mail_queue (id,user_id,match_id,body_enc,next_at,created_at) SELECT lower(hex(randomblob(16))), u.id, m.id, ?4, ?1, ?1 FROM matches m JOIN users u ON u.id IN (m.a_id,m.b_id) WHERE m.id IN (${due})`, ...p, await sealMail(d, 'お知らせがあります', 'もうすぐ消えるマッチがあります。残りは24時間を切りました。\nログインしてご確認ください。')),
      st(d, `UPDATE matches SET warned_at=?1 WHERE id IN (${due})`, ...p),
    ]);
  });
  await step('age', async () => {
    // 72時間たっても確かめていない書類の画像は消して、送り直してもらう
    for (const a of await all<{ id: string; user_id: string; file_key: string }>(d, "SELECT id,user_id,file_key FROM age_checks WHERE status='pending' AND submitted_at<=? LIMIT 5", now - LIMITS.ageImageHours * HOUR)) {
      await d.db.batch([
        ...await queueAge(d, a.user_id, 'お手続きのお願い', '年齢確認が間に合いませんでした。お手数ですが、もう一度画像を送ってください。', undefined, STILL, a.id),
        ...willDrop(d, [a.file_key]), st(d, "UPDATE users SET age_status='none', seen_at=?2 WHERE id=(SELECT user_id FROM age_checks WHERE id=?1 AND status='pending')", a.id, now), st(d, "UPDATE age_checks SET status='expired', file_key=NULL, doc_type='' WHERE id=? AND status='pending'", a.id)]);
      await dropFiles(d, [a.file_key]);
    }
  });
  await step('files', async () => {
    for (const f of await all<{ k: string }>(d, 'SELECT k FROM file_drafts WHERE at<? LIMIT 20', now - HOUR)) {
      if ((await all(d, 'SELECT 1 FROM photos WHERE file_key=?1 UNION SELECT 1 FROM age_checks WHERE file_key=?1', f.k)).length) await run(d, 'DELETE FROM file_drafts WHERE k=?', f.k);
      else if (!(await dropFiles(d, [f.k]))) await run(d, 'UPDATE file_drafts SET misses=misses+1 WHERE k=?', f.k);
    }
    // 一時的な失敗は次の回で消える。続けて消せないものが残っていれば、この片付けは失敗とする
    if (await one(d, 'SELECT 1 FROM file_drafts WHERE misses>=? LIMIT 1', LIMITS.fileMisses)) throw new Error('files left');
  });
  await step('people', async () => {
    // 止めてから90日たった人と、登録の途中で30日たった人の情報を消す
    for (const u of await all<{ id: string }>(d, "SELECT id FROM users WHERE (status='suspended' AND suspended_at<=?1) OR (status='active' AND age_status IN ('none','rejected') AND seen_at<=?2 AND created_at<=?2) LIMIT 10", now - LIMITS.suspendedDays * DAY, now - LIMITS.abandonedDays * DAY)) await leave(d, u.id, false);
  });
  await step('remind', async () => {
    // 見落としを防ぐため、残っている間は半日ごとに運営へ知らせる。急ぐ通報があるときは別に数えるので、ほかの知らせを出したばかりでも遅れない
    const wait = (await one<{ age: number; rep: number; hot: number }>(d, "SELECT (SELECT COUNT(*) FROM age_checks WHERE status='pending' AND submitted_at<=?1) AS age, COUNT(*) AS rep, COALESCE(SUM(category IN (SELECT value FROM json_each(?2))),0) AS hot FROM reports WHERE status='open' AND created_at<=?1", now - LIMITS.remindAfterHours * HOUR, JSON.stringify(URGENT)))!;
    if ((wait.age || wait.rep) && (await rateLimit(d, wait.hot ? 'tell:hot' : 'tell:rest', 1, LIMITS.remindEveryHours * HOUR))) await d.db.batch([await queueMail(d, null, wait.hot ? URGENT_SUBJECT : OPERATOR_SUBJECT, `確かめていないものが残っています。年齢確認${wait.age}件、通報${wait.rep}件${wait.hot ? `(急ぎ${wait.hot}件)` : ''}です。`),
      ...(wait.hot ? [st(d, "INSERT OR REPLACE INTO rate_limits (k,n,expires_at) VALUES ('tell:rest',1,?)", now + LIMITS.remindEveryHours * HOUR)] : [])]); // ふつうの残りも一緒に知らせたので、そこから半日は重ねて送らない
    await tellStuck(d);
  });
  await step('expire', () => d.db.batch([
    ...['sessions', 'login_codes', 'rate_limits'].map((t) => st(d, `DELETE FROM ${t} WHERE expires_at<=?`, now)),
    st(d, "DELETE FROM reports WHERE status='closed' AND closed_at<=?", now - LIMITS.reportDays * DAY),
    st(d, 'DELETE FROM audit_log WHERE at<=?', now - LIMITS.auditDays * DAY),
    st(d, 'DELETE FROM mail_queue WHERE created_at<=?', now - LIMITS.mailHours * HOUR),
  ]));
  let left = 0;
  await step('mail', async () => { left = LIMITS.mailsPerRun - 1 - (await sendMails(d, LIMITS.mailsPerRun - 1)); }); // 1件は、下の失敗の知らせのために空けておく
  await step('news', async () => { left -= await sendNews(d, left); });
  await step('open', () => sendOpened(d, Math.min(left, LIMITS.openMailsPerRun))); // 会員あてのお知らせが残した分だけを使う
  if (failed.length) {
    if (await rateLimit(d, 'tell:failed', 1, LIMITS.remindEveryHours * HOUR).catch(() => true)) await tellOperator(d, `定期の片付けの一部が失敗しました(${failed.join('、')})。記録を確かめてください。`);
    throw new Error('housekeeping failed: ' + failed.join(','));
  }
  await beat(d);
}
