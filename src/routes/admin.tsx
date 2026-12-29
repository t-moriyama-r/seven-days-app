import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { AGE_REJECT } from '../core/config.ts';
import { randomId } from '../core/crypto.ts';
import { all, audit, dropFiles, one, queueAge, readFile, run, sendNow, st, willDrop } from '../core/db.ts';
import type { AppEnv } from '../core/deps.ts';
import { dayLabel, isAdult, pick, timeLabel, validDate } from '../core/util.ts';
import { removeMinor, suspendPerson } from '../week/match.ts';
import { Empty, Flash, Options, Page } from '../views/ui.tsx';

export const admin = new Hono<AppEnv>();
admin.use('*', async (c, next) => { const who = await c.get('deps').admin(c); if (!who) return c.notFound(); c.set('admin', who); return next(); });
const Adm = ({ title, on, children }: { title: string; on: string; children?: Child }) => <Page title={title} wide cls="adm"><header class="admhead"><b>運営</b><nav>{[['/admin', 'はじめ'], ['/admin/age', '年齢確認'], ['/admin/photos', '写真'], ['/admin/reports', '通報']].map(([h, t]) => <a href={h} class={h === on ? 'on' : ''}>{t}</a>)}</nav></header><main class="pad"><h1>{title}</h1>{children}</main></Page>;
const at = (ms: number) => `${dayLabel(ms)} ${timeLabel(ms)}`;
admin.get('/', async (c) => {
  const d = c.get('deps'), n = await one<{ age: number; photo: number; report: number; f: number; m: number; wait: number }>(d, `SELECT (SELECT COUNT(*) FROM age_checks WHERE status='pending') AS age, (SELECT COUNT(*) FROM photos WHERE status='pending') AS photo, (SELECT COUNT(*) FROM reports WHERE status='open') AS report,
    (SELECT COUNT(*) FROM users WHERE status='active' AND age_status='approved' AND gender='f') AS f, (SELECT COUNT(*) FROM users WHERE status='active' AND age_status='approved' AND gender='m') AS m, (SELECT COUNT(*) FROM waitlist) AS wait`);
  const rows = new Map<string, Record<string, number>>(); for (const r of await all<{ month: string; k: string; n: number }>(d, 'SELECT * FROM stats ORDER BY month DESC')) rows.set(r.month, { ...rows.get(r.month), [r.k]: r.n });
  return c.html(<Adm title="はじめ" on="/admin"><div class="todo">{([['/admin/age', n!.age, '年齢確認', '72時間で画像が消えます'], ['/admin/photos', n!.photo, '写真', ''], ['/admin/reports', n!.report, '通報', '']] as const).map(([h, k, t, s]) => <a href={h} class={k ? 'has' : ''}><b>{k}</b><span>{t}<small>{s}</small></span></a>)}</div>
    <p>年齢確認を終えた会員は、女性{n!.f}人、男性{n!.m}人です。首都圏の外で待っている人は{n!.wait}人です。</p>
    <h2>マッチの行方</h2><p class="note">件数だけを、マッチした月ごとに数えています。だれのことかは記録していません。</p>
    <div class="scroll" role="region" aria-label="マッチの行方" tabindex={0}><table><thead><tr><th>月</th><th>マッチ</th><th>2人とも送信</th><th>「会った」</th><th>会った割合</th><th>7日で消えた</th><th>途中で終了</th></tr></thead><tbody>{[...rows].map(([m, r]) => <tr><td>{m}</td><td>{r.matched ?? 0}</td><td>{r.talked ?? 0}</td><td>{r.kept ?? 0}</td><td>{r.matched ? `${Math.round(((r.kept ?? 0) / r.matched) * 100)}%` : ''}</td><td>{r.expired ?? 0}</td><td>{r.ended ?? 0}</td></tr>)}</tbody></table></div></Adm>);
});
admin.get('/age', async (c) => {
  const d = c.get('deps'), list = await all<{ id: string; doc_type: string; submitted_at: number; birth_year: number }>(d, "SELECT a.id,a.doc_type,a.submitted_at,u.birth_year FROM age_checks a JOIN users u ON u.id=a.user_id WHERE a.status='pending' ORDER BY a.submitted_at LIMIT 10");
  return c.html(<Adm title="年齢確認" on="/admin/age"><Flash text={c.req.query('e')} bad />{list.length ? list.map((a) => <article class="case"><img src={`/admin/age/${a.id}/image`} alt="送られた書類の画像" /><div><p>{a.doc_type}、{at(a.submitted_at)}に受付</p><p>申告した生まれた年: {a.birth_year}年</p>
    <form class="form" method="post" action={`/admin/age/${a.id}`}><label>書類の生年月日<input type="date" name="birth" required /></label><button class="btn" name="do" value="ok">確認できた</button></form>
    <form class="form" method="post" action={`/admin/age/${a.id}`}><Options name="reason" all={AGE_REJECT} empty="理由を選ぶ" /><button class="btn line" name="do" value="no">送り直してもらう</button></form></div></article>) : <Empty title="待っている人はいません" />}</Adm>);
});
admin.get('/age/:id/image', async (c) => { const d = c.get('deps'), a = await one<{ file_key: string }>(d, "SELECT file_key FROM age_checks WHERE id=? AND status='pending'", c.req.param('id')), b = a && (await readFile(d, a.file_key)); if (!b) return c.notFound(); await audit(d, c.get('admin'), 'age_image', c.req.param('id')); return c.body(b, 200, { 'Content-Type': 'image/jpeg' }); });
admin.post('/age/:id', async (c) => {
  const d = c.get('deps'), id = c.req.param('id'), f = await c.req.parseBody(), a = await one<{ user_id: string; person_key: string; file_key: string; birth_year: number }>(d, "SELECT a.user_id,u.person_key,a.file_key,u.birth_year FROM age_checks a JOIN users u ON u.id=a.user_id WHERE a.id=? AND a.status='pending'", id), back = (e: string) => c.redirect('/admin/age?e=' + encodeURIComponent(e), 303);
  if (!a) return back('ほかの人が先に処理しました。');
  const birth = String(f.birth ?? ''); let reason: string | null = null;
  if (f.do === 'ok') {
    if (!validDate(birth)) return back('生年月日を入れてください。');
    if (!(await d.files.get(a.file_key))) return back('画像がまだ読めません。1分ほど待って、もう一度お試しください。');
    if (Number(birth.slice(0, 4)) !== a.birth_year) return back('申告した年と違います。違うときは「送り直してもらう」を選んでください。');
    if (!isAdult(birth, d.now())) { await removeMinor(d, a.person_key); await audit(d, c.get('admin'), 'age_minor', a.user_id); return back('18歳未満のため、利用を止めて、情報を消しました。'); }
  } else if (!(reason = pick(AGE_REJECT, f.reason))) return back('理由を選んでください。');
  const ok = f.do === 'ok', done = ok ? 'approved' : 'rejected', note = randomId();
  await d.db.batch([...willDrop(d, [a.file_key]), st(d, 'UPDATE age_checks SET status=?, reason=?, file_key=NULL WHERE id=?', done, reason, id), st(d, 'UPDATE users SET age_status=?, seen_at=? WHERE id=?', done, d.now(), a.user_id),
    ...await queueAge(d, a.user_id, 'お知らせがあります', ok ? '年齢の確認が終わりました。ログインしてご利用ください。' : '年齢を確認できませんでした。ログインして、理由をご確認ください。', note)]);
  await dropFiles(d, [a.file_key]); await audit(d, c.get('admin'), 'age_' + done, a.user_id);
  await sendNow(d, note);
  return c.redirect('/admin/age', 303);
});
admin.get('/photos', async (c) => { const list = await all<{ user_id: string; file_key: string; nickname: string }>(c.get('deps'), "SELECT f.user_id,f.file_key,p.nickname FROM photos f JOIN profiles p ON p.user_id=f.user_id WHERE f.status='pending' ORDER BY f.created_at LIMIT 20");
  return c.html(<Adm title="写真" on="/admin/photos">{list.length ? <div class="photos">{list.map((p) => <form class="form case col" method="post" action={`/admin/photos/${p.user_id}`}><img src={`/admin/photos/${p.user_id}`} alt={`${p.nickname}さんの写真`} /><b>{p.nickname}</b><input type="hidden" name="seen" value={p.file_key} /><button class="btn" name="do" value="ok">公開する</button><button class="btn line" name="do" value="no">公開しない</button></form>)}</div> : <Empty title="待っている写真はありません" />}</Adm>); });
admin.get('/photos/:id', async (c) => { const d = c.get('deps'), p = await one<{ file_key: string }>(d, 'SELECT file_key FROM photos WHERE user_id=?', c.req.param('id')), b = p && (await readFile(d, p.file_key)); return b ? c.body(b, 200, { 'Content-Type': 'image/jpeg' }) : c.notFound(); });
// 見ていた写真だけを公開する。確かめる間に差し替わったら何もしない
admin.post('/photos/:id', async (c) => { const d = c.get('deps'), f = await c.req.parseBody(); await run(d, "UPDATE photos SET status=? WHERE user_id=? AND file_key=? AND status='pending'", f.do === 'ok' ? 'approved' : 'rejected', c.req.param('id'), String(f.seen ?? '')); await audit(d, c.get('admin'), 'photo_' + f.do, c.req.param('id')); return c.redirect('/admin/photos', 303); });
interface Rep { id: string; target_key: string; target_name: string; category: string; detail_enc: string | null; evidence_enc: string | null; status: string; action: string | null; created_at: number; banned: number; active: number }
const REP = "SELECT r.*, EXISTS (SELECT 1 FROM banned b WHERE b.person_key=r.target_key) AS banned, EXISTS (SELECT 1 FROM users u WHERE u.person_key=r.target_key AND u.status='active') AS active FROM reports r";
admin.get('/reports', async (c) => { const list = await all<Rep>(c.get('deps'), `${REP} ORDER BY r.status DESC, r.created_at DESC LIMIT 50`);
  return c.html(<Adm title="通報" on="/admin/reports">{list.length ? <ul class="plain">{list.map((r) => <li><div><b>{r.target_name}さんについて</b><small>{r.category}、{at(r.created_at)}</small></div><a class="btn line small" href={`/admin/reports/${r.id}`}>{r.status === 'open' ? '確かめる' : r.action}</a></li>)}</ul> : <Empty title="通報はありません" />}</Adm>); });
admin.get('/reports/:id', async (c) => {
  const d = c.get('deps'), r = await one<Rep>(d, `${REP} WHERE r.id=?`, c.req.param('id')); if (!r) return c.notFound(); await audit(d, c.get('admin'), 'report_open', r.id);
  const talk = r.evidence_enc ? (JSON.parse(await d.keys.open('evidence:' + r.id, r.evidence_enc)) as { by: string; at: number; text: string }[]) : null;
  return c.html(<Adm title={`${r.target_name}さんへの通報`} on="/admin/reports"><p>{r.category}、{at(r.created_at)}</p>{r.detail_enc ? <p class="box">{await d.keys.open('report:' + r.id, r.detail_enc)}</p> : null}
    <h2>添えられた会話</h2>{talk ? <ul class="evidence">{talk.map((m) => <li class={m.by === '相手' ? 'target' : ''}><small>{m.by} {at(m.at)}</small><p>{m.text}</p></li>)}</ul> : <p class="note">会話は添えられていません。</p>}
    {r.status === 'open' ? <form class="actions" method="post" action={`/admin/reports/${r.id}`}>{r.banned ? <><span class="note">この会員はもう止まっています。</span><button class="btn line" name="do" value="done">確認済みにする</button></> : <button class="btn line" name="do" value="none">問題なし</button>}{r.banned ? null : <button class="btn danger" name="do" value="stop">{r.active ? 'この会員を止める' : '退会した相手が登録し直せないようにする'}</button>}</form> : <p>処理済み: {r.action}</p>}{r.status === 'open' ? <form class="actions" method="post" action={`/admin/reports/${r.id}`} data-confirm={`${r.target_name}さんを18歳未満として止め、メールアドレスやプロフィールを消しますか。元に戻せません。`}><input type="hidden" name="do" value="minor" /><button class="btn line">18歳未満なので、止めて情報を消す</button></form> : null}</Adm>);
});
admin.post('/reports/:id', async (c) => {
  const d = c.get('deps'), f = await c.req.parseBody(), r = await one<Rep>(d, `${REP} WHERE r.id=? AND r.status='open'`, c.req.param('id')); if (!r) return c.redirect('/admin/reports', 303);
  const act = ({ none: '問題なし', done: 'すでに止めていた', stop: '利用を止めた', minor: '18歳未満のため止めた' } as Record<string, string>)[String(f.do)]; if (!act) return c.redirect(`/admin/reports/${r.id}`, 303);
  if (f.do === 'stop') await suspendPerson(d, r.target_key); if (f.do === 'minor') await removeMinor(d, r.target_key);
  await run(d, "UPDATE reports SET status='closed', action=?, closed_at=? WHERE id=?", act, d.now(), r.id); await audit(d, c.get('admin'), 'report_' + f.do, r.id);
  return c.redirect('/admin/reports', 303);
});
