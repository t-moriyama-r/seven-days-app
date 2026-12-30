import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { AGE_REJECT, isOpen, LIMITS, URGENT } from '../core/config.ts';
import { randomId } from '../core/crypto.ts';
import { all, audit, dropFiles, lastBeat, one, queueAge, readFile, run, sendNow, st, willDrop, STILL } from '../core/db.ts';
import type { AppEnv, C, Deps } from '../core/deps.ts';
import { findByEmail, findByName, foundMember, type Found } from '../core/find.ts';
import { checkMessage, KINDS, norm, type Word } from '../core/moderation.ts';
import { signup, signupText } from '../core/signup.ts';
import { STOP_MINOR, STOP_QUIET, STOP_REASONS } from '../core/stop.ts';
import { dayLabel, isAdult, jstDay, normalizeEmail, pick, plain, text, timeLabel, validDate } from '../core/util.ts';
import { startOpened, stuckCount, stuckText, waiting } from '../core/waitlist.ts';
import { addWord, badWord, NORMAL, readWords, removeWord, stopsNormal, wordsText } from '../core/words.ts';
import { ban, banLeft, daysLeft, reportsOn, restore, stopFound, stopMinor, stoppedMember, stoppedMembers, suspendPerson, type Stopped } from '../week/match.ts';
import { newsText } from '../week/news.ts';
import { leftLabel } from '../week/rules.ts';
import { Empty, Flash, Options, Page } from '../views/ui.tsx';
import { requests } from './requests.tsx';

export const admin = new Hono<AppEnv>();
admin.use('*', async (c, next) => { const who = await c.get('deps').admin(c); if (!who) return c.notFound(); c.set('admin', who); return next(); });
const Adm = ({ title, on, children }: { title: string; on: string; children?: Child }) => <Page title={title} wide cls="adm"><header class="admhead"><b>運営</b><nav>{[['/admin', 'はじめ'], ['/admin/age', '年齢確認'], ['/admin/photos', '写真'], ['/admin/reports', '通報'], ['/admin/find', '会員を探す'], ['/admin/members', '止めている会員'], ['/admin/waitlist', '待っている人'], ['/admin/words', '止める言葉'], ['/admin/requests', '本人からの頼みごと'], ['/admin/signup', '新しい登録'], ['/admin/log', '操作の記録']].map(([h, t]) => <a href={h} class={h === on ? 'on' : ''}>{t}</a>)}</nav></header><main class="pad"><h1>{title}</h1>{children}</main></Page>;
const at = (ms: number) => `${dayLabel(ms)} ${timeLabel(ms)}`;
const PAGE = 50;
const skip = (p: string | undefined, size = PAGE) => (/^[1-9]\d{0,5}$/.test(p ?? '') ? Number(p) - 1 : 0) * size;
/** 1件多く読んで、続きがあるかを見る */
const Pager = ({ path, from, more, back = '新しいものへ', next = '古いものへ' }: { path: string; from: number; more: boolean; back?: string; next?: string }) => <div class="actions">{from ? <a class="btn line small" href={`${path}?p=${from / PAGE}`}>{back}</a> : null}{more ? <a class="btn line small" href={`${path}?p=${from / PAGE + 2}`}>{next}</a> : null}</div>;
admin.get('/', async (c) => {
  const d = c.get('deps'), n = await one<{ age: number; photo: number; report: number; f: number; m: number; wait: number }>(d, `SELECT (SELECT COUNT(*) FROM age_checks WHERE status='pending') AS age, (SELECT COUNT(*) FROM photos WHERE status='pending') AS photo, (SELECT COUNT(*) FROM reports WHERE status='open') AS report,
    (SELECT COUNT(*) FROM users WHERE status='active' AND age_status='approved' AND gender='f') AS f, (SELECT COUNT(*) FROM users WHERE status='active' AND age_status='approved' AND gender='m') AS m, (SELECT COUNT(*) FROM waitlist) AS wait`), stuck = await stuckCount(d);
  const rows = new Map<string, Record<string, number>>(); for (const r of await all<{ month: string; k: string; n: number }>(d, 'SELECT * FROM stats ORDER BY month DESC')) rows.set(r.month, { ...rows.get(r.month), [r.k]: r.n });
  const cron = await lastBeat(d), ran = cron.at === null ? 'まだ一度も終わっていません' : `最後に終わったのは${at(cron.at)}です`;
  return c.html(<Adm title="はじめ" on="/admin"><Flash text={cron.stopped ? `定期の片付けが${LIMITS.cronStopMinutes}分以上、最後まで動いていません。${ran}。Cloudflareの画面で、記録と、今日使った量を確かめてください。` : null} bad /><Flash text={stuck ? stuckText(stuck) : null} bad /><Flash text={wordsText(await readWords(d))} bad /><Flash text={signupText(await signup(d))} bad /><Flash text={await newsText(d)} bad /><div class="todo">{([['/admin/age', n!.age, '年齢確認', '72時間で画像が消えます'], ['/admin/photos', n!.photo, '写真', ''], ['/admin/reports', n!.report, '通報', '']] as const).map(([h, k, t, s]) => <a href={h} class={k ? 'has' : ''}><b>{k}</b><span>{t}<small>{s}</small></span></a>)}</div>
    <p>年齢確認を終えた会員は、女性{n!.f}人、男性{n!.m}人です。首都圏の外で待っている人は{n!.wait}人です。</p>{cron.stopped ? null : <p class="note">定期の片付けは動いています。{ran}。</p>}
    <h2>マッチの行方</h2><p class="note">件数だけを、マッチした月ごとに数えています。だれのことかは記録していません。</p>
    <div class="scroll" role="region" aria-label="マッチの行方" tabindex={0}><table><thead><tr><th>月</th><th>マッチ</th><th>2人とも送信</th><th>「会った」</th><th>会った割合</th><th>7日で消えた</th><th>途中で終了</th></tr></thead><tbody>{[...rows].map(([m, r]) => <tr><td>{m}</td><td>{r.matched ?? 0}</td><td>{r.talked ?? 0}</td><td>{r.kept ?? 0}</td><td>{r.matched ? `${Math.round(((r.kept ?? 0) / r.matched) * 100)}%` : ''}</td><td>{r.expired ?? 0}</td><td>{r.ended ?? 0}</td></tr>)}</tbody></table></div></Adm>);
});
admin.get('/age', async (c) => {
  const d = c.get('deps'), list = await all<{ id: string; doc_type: string; submitted_at: number; birth_year: number }>(d, "SELECT a.id,a.doc_type,a.submitted_at,u.birth_year FROM age_checks a JOIN users u ON u.id=a.user_id WHERE a.status='pending' ORDER BY a.submitted_at LIMIT 10");
  return c.html(<Adm title="年齢確認" on="/admin/age"><Flash text={c.req.query('e')} bad />{list.length ? list.map((a) => <article class="case"><img src={`/admin/age/${a.id}/image`} alt="送られた書類の画像" /><div><p>{a.doc_type}、{at(a.submitted_at)}に受付</p><p>申告した生まれた年: {a.birth_year}年</p>
    <form class="form" method="post" action={`/admin/age/${a.id}`}><label>書類の生年月日<input type="date" name="birth" required /></label><button class="btn" name="do" value="ok">確認できた</button></form>
    <form class="form" method="post" action={`/admin/age/${a.id}`}><Options name="reason" all={AGE_REJECT} empty="理由を選ぶ" /><button class="btn line" name="do" value="no">送り直してもらう</button></form>
    <form method="post" action={`/admin/age/${a.id}`} data-confirm="書類で18歳未満と確かめましたか。利用を止め、メールアドレスなどの情報を消して、本人にメールで1回だけ知らせます。元に戻せません。"><input type="hidden" name="do" value="minor" /><button class="btn line wide">18歳未満なので、止めて情報を消す</button></form></div></article>) : <Empty title="待っている人はいません" />}</Adm>);
});
admin.get('/age/:id/image', async (c) => { const d = c.get('deps'), a = await one<{ file_key: string }>(d, "SELECT file_key FROM age_checks WHERE id=? AND status='pending'", c.req.param('id')), b = a && (await readFile(d, a.file_key)); if (!b) return c.notFound(); await audit(d, c.get('admin'), 'age_image', c.req.param('id')); return c.body(b, 200, { 'Content-Type': 'image/jpeg' }); });
admin.post('/age/:id', async (c) => {
  const d = c.get('deps'), id = c.req.param('id'), f = await c.req.parseBody(), a = await one<{ user_id: string; person_key: string; file_key: string; birth_year: number }>(d, "SELECT a.user_id,u.person_key,a.file_key,u.birth_year FROM age_checks a JOIN users u ON u.id=a.user_id WHERE a.id=? AND a.status='pending'", id), back = (e: string) => c.redirect('/admin/age?e=' + encodeURIComponent(e), 303);
  if (!a) return back('ほかの人が先に処理しました。');
  const birth = String(f.birth ?? ''); let reason: string | null = null;
  if (f.do === 'ok') {
    if (!validDate(birth)) return back('生年月日を入れてください。');
    if (Number(birth.slice(0, 4)) !== a.birth_year) return back('申告した年と違います。書類で18歳未満と分かるときは「18歳未満なので、止めて情報を消す」を、それ以外は「送り直してもらう」を選んでください。');
    if (!isAdult(birth, d.now())) { await stopMinor(d, a.person_key, { by: c.get('admin'), why: STOP_MINOR }, a.user_id); return back('18歳未満のため、利用を止めて、情報を消しました。'); }
    if (!(await d.files.get(a.file_key))) return back('画像がまだ読めません。1分ほど待って、もう一度お試しください。');
  } else if (f.do === 'minor') { await stopMinor(d, a.person_key, { by: c.get('admin'), why: STOP_MINOR }, a.user_id); return back('18歳未満のため、利用を止めて、情報を消しました。');
  } else if (!(reason = pick(AGE_REJECT, f.reason))) return back('理由を選んでください。');
  const ok = f.do === 'ok', done = ok ? 'approved' : 'rejected', note = randomId();
  // 画像を読む間に、ほかの人が処理したか、本人が退会したかもしれない。まだ待っているときだけ反映し、最後の文で閉じる
  const closed = (await d.db.batch([...willDrop(d, [a.file_key]),
    ...await queueAge(d, a.user_id, 'お知らせがあります', ok ? '年齢の確認が終わりました。ログインしてご利用ください。' : '年齢を確認できませんでした。ログインして、理由をご確認ください。', note, STILL, id),
    st(d, "UPDATE users SET age_status=?1, seen_at=?2 WHERE id=(SELECT user_id FROM age_checks WHERE id=?3 AND status='pending')", done, d.now(), id),
    st(d, "UPDATE age_checks SET status=?, reason=?, file_key=NULL, doc_type='' WHERE id=? AND status='pending'", done, reason, id)])).at(-1)!.meta.changes;
  await dropFiles(d, [a.file_key]); if (!closed) return back('ほかの人が先に処理しました。');
  await audit(d, c.get('admin'), 'age_' + done, a.user_id);
  await sendNow(d, note);
  return c.redirect('/admin/age', 303);
});
admin.get('/photos', async (c) => { const list = await all<{ user_id: string; file_key: string; nickname: string }>(c.get('deps'), "SELECT f.user_id,f.file_key,p.nickname FROM photos f JOIN profiles p ON p.user_id=f.user_id WHERE f.status='pending' ORDER BY f.created_at LIMIT 20");
  return c.html(<Adm title="写真" on="/admin/photos">{list.length ? <div class="photos">{list.map((p) => <form class="form case col" method="post" action={`/admin/photos/${p.user_id}`}><img src={`/admin/photos/${p.user_id}`} alt={`${p.nickname}さんの写真`} /><b>{p.nickname}</b><input type="hidden" name="seen" value={p.file_key} /><button class="btn" name="do" value="ok">公開する</button><button class="btn line" name="do" value="no">公開しない</button></form>)}</div> : <Empty title="待っている写真はありません" />}</Adm>); });
admin.get('/photos/:id', async (c) => { const d = c.get('deps'), p = await one<{ file_key: string }>(d, 'SELECT file_key FROM photos WHERE user_id=?', c.req.param('id')), b = p && (await readFile(d, p.file_key)); return b ? c.body(b, 200, { 'Content-Type': 'image/jpeg' }) : c.notFound(); });
// 見ていた写真だけを公開する。確かめる間に差し替わったら何もしない
admin.post('/photos/:id', async (c) => { const d = c.get('deps'), f = await c.req.parseBody(); await run(d, "UPDATE photos SET status=? WHERE user_id=? AND file_key=? AND status='pending'", f.do === 'ok' ? 'approved' : 'rejected', c.req.param('id'), String(f.seen ?? '')); await audit(d, c.get('admin'), 'photo_' + f.do, c.req.param('id')); return c.redirect('/admin/photos', 303); });
interface Rep { id: string; target_key: string; target_name: string; category: string; detail_enc: string | null; evidence_enc: string | null; note_enc: string | null; note_at: number | null; status: string; action: string | null; created_at: number; closed_at: number | null; banned: number; active: number; known: number; n: number; open: number; people: number; nameless: number }
/** 同じ人への通報は、登録し直しても変わらない照合用の値で数える。people は通報した人の数で、登録し直した人は1人と数える。nameless は、退会して情報が消え、だれか分からない通報の数 */
const REP = `SELECT r.*, EXISTS (SELECT 1 FROM banned b WHERE b.person_key=r.target_key) AS banned, EXISTS (SELECT 1 FROM users u WHERE u.person_key=r.target_key AND u.status='active') AS active, EXISTS (SELECT 1 FROM users u WHERE u.person_key=r.target_key) AS known,
  (SELECT COUNT(*) FROM reports x WHERE x.target_key=r.target_key) AS n, (SELECT COUNT(*) FROM reports x WHERE x.target_key=r.target_key AND x.status='open') AS open,
  (SELECT COUNT(DISTINCT u.person_key) FROM reports x JOIN users u ON u.id=x.reporter_id WHERE x.target_key=r.target_key) AS people, (SELECT COUNT(*) FROM reports x WHERE x.target_key=r.target_key AND x.reporter_id IS NULL) AS nameless FROM reports r`;
const byWhom = (r: Pick<Rep, 'people' | 'nameless'>) => `通報した人は${Math.max(r.people, 1)}人${r.nameless ? '以上' : ''}`;
const GONE = `処理してから${LIMITS.reportDays}日たった通報は消えるので、件数に入りません。`;
const halted = (r: Rep) => !!r.banned && !r.active; // 止める途中で失敗して、まだ使えているなら、もう一度止められるようにする
const MINOR = '18歳未満のため止めた';
/** 18歳未満として止められるか。終わった通報では、会員の行が残っていて、まだそうしていないときだけ */
const canMinor = (r: Rep) => r.status === 'open' || (!!r.known && r.action !== MINOR);
/** 受付からの時間。分より下は切り捨てる */
const waited = (r: { created_at: number }, now: number) => { const ms = now - r.created_at; return ms < 60_000 ? '1分未満' : leftLabel(ms - (ms % 60_000)); };
type Listed = Pick<Rep, 'id' | 'target_name' | 'category' | 'created_at' | 'n' | 'open' | 'people' | 'nameless'> & { urgent: number; noted: number };
/** 未対応の通報。急ぐものが先で、同じ重さの中では、待っている時間の長い順。会話の入った重い列は読まない */
const waitingReports = (d: Deps, limit: number, from: number) => all<Listed>(d, `WITH l AS (SELECT id, target_key, target_name, category, created_at, note_enc IS NOT NULL AS noted, category IN (SELECT value FROM json_each(?1)) AS urgent FROM reports WHERE status='open' ORDER BY urgent DESC, created_at, id LIMIT ?2 OFFSET ?3)
  SELECT l.*, c.n, c.open, c.people, c.nameless FROM l JOIN (SELECT x.target_key, COUNT(*) AS n, SUM(x.status='open') AS open, COUNT(DISTINCT u.person_key) AS people, SUM(x.reporter_id IS NULL) AS nameless FROM reports x LEFT JOIN users u ON u.id=x.reporter_id WHERE x.target_key IN (SELECT target_key FROM l) GROUP BY x.target_key) c ON c.target_key=l.target_key ORDER BY urgent DESC, created_at, id`, JSON.stringify(URGENT), limit, from);
admin.get('/reports', async (c) => {
  const d = c.get('deps'), from = skip(c.req.query('p')), list = await waitingReports(d, PAGE + 1, from); if (from && !list.length) return c.redirect('/admin/reports', 303);
  return c.html(<Adm title="通報" on="/admin/reports"><p class="note">まだ対応していない通報です。「{URGENT.join('」と「')}」を上に出し、それぞれ、待っている時間の長い順に並べます。{GONE}<a href="/admin/reports/done">処理済みの通報</a></p>
    {list.length ? <ul class="plain">{list.slice(0, PAGE).map((r) => <li><div><b>{r.urgent ? <span class="hot">急ぎ </span> : null}{r.target_name}さんについて</b><small>{r.category}、受付から{waited(r, d.now())}{r.n > 1 ? `、この人への通報は${r.n}件(未対応${r.open}件)、${byWhom(r)}` : ''}{r.noted ? '、メモあり' : ''}</small></div><a class="btn line small" href={`/admin/reports/${r.id}`}>確かめる</a></li>)}</ul> : <Empty title="未対応の通報はありません" />}<Pager path="/admin/reports" from={from} more={list.length > PAGE} back={`前の${PAGE}件`} next={`次の${PAGE}件`} /></Adm>);
});
admin.get('/reports/done', async (c) => {
  const from = skip(c.req.query('p')), list = await all<Rep>(c.get('deps'), "SELECT id, target_name, category, action, closed_at FROM reports WHERE status='closed' ORDER BY closed_at DESC, id LIMIT ? OFFSET ?", PAGE + 1, from);
  return c.html(<Adm title="処理済みの通報" on="/admin/reports"><p class="note">処理したのが新しい順です。{LIMITS.reportDays}日で消えます。<a href="/admin/reports">未対応の通報</a></p>
    {list.length ? <ul class="plain">{list.slice(0, PAGE).map((r) => <li><div><b>{r.target_name}さんについて</b><small>{r.category}、{at(r.closed_at!)}に処理</small></div><a class="btn line small" href={`/admin/reports/${r.id}`}>{r.action}</a></li>)}</ul> : <Empty title="処理済みの通報はありません" />}<Pager path="/admin/reports/done" from={from} more={list.length > PAGE} /></Adm>);
});
/** 止めたことを本人に知らせられるか。先に止めた人のお知らせが、まだ送れていないときも聞く */
const canTell = async (d: Deps, active: boolean, key: string) => active || !!(await one(d, "SELECT 1 FROM mail_queue q JOIN users u ON u.id=q.user_id WHERE u.person_key=? AND u.status='suspended' AND q.kind='stop'", key));
/** 18歳未満と分かった人を止めるところ。通報と、会員を探した画面で同じ */
const Minor = ({ to, name, tells, children }: { to: string; name: string; tells: boolean; children?: Child }) => <><h2>18歳未満と分かったとき</h2><form class="form" method="post" action={to} data-confirm={`${name}を18歳未満として止め、メールアドレスやプロフィールを消しますか。元に戻せません。`}><input type="hidden" name="do" value="minor" />{children}{tells ? <><p class="note">情報を消したあと、18歳未満のため止めたことを、本人にメールで1回だけ知らせます。</p><label class="agree"><input type="checkbox" name="quiet" value="1" /><span>{STOP_QUIET}</span></label></> : null}<button class="btn line">18歳未満なので、止めて情報を消す</button></form></>;
const LATE = 'ほかの人が先に処理しました。いまの結果を確かめてから、もう一度選んでください。';
/** 通報の中身。draft は、保存できなかった書きかけのメモ */
async function Report(c: C, id: string, error?: string, draft?: string) {
  const d = c.get('deps'), r = await one<Rep>(d, `${REP} WHERE r.id=?`, id); if (!r) return c.notFound(); await audit(d, c.get('admin'), 'report_open', r.id);
  const talk = r.evidence_enc ? (JSON.parse(await d.keys.open('evidence:' + r.id, r.evidence_enc)) as { by: string; at: number; text: string }[]) : null, note = r.note_enc ? await d.keys.open('report_note:' + r.id, r.note_enc) : '';
  const open = r.status === 'open', to = `/admin/reports/${r.id}`, seen = open ? null : <input type="hidden" name="seen" value={r.closed_at!} />; // 終わった通報からも止められる。seen は、見ていた結果の時刻
  return c.html(<Adm title={`${r.target_name}さんへの通報`} on="/admin/reports"><Flash text={c.req.query('ok') ? 'メモを保存しました。' : null} /><Flash text={error} bad /><p>{r.category}、{at(r.created_at)}に受付{r.status === 'open' ? `(受付から${waited(r, d.now())})` : ''}</p>
    <p>{r.n > 1 ? `この人への通報は、これを入れて${r.n}件です。${r.open ? `うち${r.open}件は、まだ対応していません。` : 'すべて対応しています。'}${byWhom(r)}です。同じメールアドレスで登録し直していても、合わせて数えます。` : 'この人への通報は、これだけです。'}{GONE}</p>{r.detail_enc ? <p class="box">{await d.keys.open('report:' + r.id, r.detail_enc)}</p> : null}
    <h2>添えられた会話</h2>{talk ? <ul class="evidence">{talk.map((m) => <li class={m.by === '相手' ? 'target' : ''}><small>{m.by} {at(m.at)}</small><p>{m.text}</p></li>)}</ul> : <p class="note">会話は添えられていません。</p>}
    <h2>運営だけのメモ</h2>{draft === undefined ? null : <p class="box">{note || 'いまのメモはありません。'}</p>}<form class="form" method="post" action={`/admin/reports/${r.id}/note`}><input type="hidden" name="seen" value={r.note_at ?? ''} /><textarea name="note" rows={4} maxlength={LIMITS.noteLength} aria-label="運営だけのメモ">{draft ?? note}</textarea><p class="note">会員には見えません。対応を選ぶ前に保存してください。この通報と一緒に、対応が終わってから{LIMITS.reportDays}日で消えます。{r.note_at ? `最後に書いたのは${at(r.note_at)}です。` : ''}</p><button class="btn line">メモを保存する</button></form>
    <h2>対応</h2>
    {r.status === 'open' ? <form class="actions" method="post" action={`/admin/reports/${r.id}`}>{halted(r) ? <><span class="note">この会員はもう止まっています。</span><button class="btn line" name="do" value="done">確認済みにする</button></> : <button class="btn line" name="do" value="none">問題なし</button>}</form> : <><p>処理済み: {r.action}</p>{canMinor(r) || !halted(r) ? <p class="note">あとから分かったことがあれば、ここからも止められます。この通報の結果も書きかわります。</p> : null}</>}
    {!halted(r) ? <form class="form" method="post" action={to}>{seen}{r.active ? <><label for="why">本人に知らせる理由</label><Options name="why" all={[...STOP_REASONS, STOP_QUIET]} /><p class="note">選んだ理由だけをメールで知らせます。通報があったことは書きません。だれが通報したか分かりそうなときや、仕返しのおそれがあるときは、「本人に知らせない」を選んでください。</p></> : null}<button class="btn danger" name="do" value="stop">{r.active ? 'この会員を止める' : '退会した相手が登録し直せないようにする'}</button></form> : null}
    {canMinor(r) ? <Minor to={to} name={`${r.target_name}さん`} tells={await canTell(d, !!r.active, r.target_key)}>{seen}</Minor> : null}</Adm>);
}
admin.get('/reports/:id', (c) => Report(c, c.req.param('id'), c.req.query('e')));
/** メモを書く。開いたあとに、ほかの人が書きかえていたら、上書きせずに両方を見せる。操作の記録には、書いたことだけを残す */
admin.post('/reports/:id/note', async (c) => {
  const d = c.get('deps'), id = c.req.param('id'), f = await c.req.parseBody(), note = text(f.note, LIMITS.noteLength), due = 'id=?1 AND note_at IS ?2', p = [id, Number(f.seen) || null, d.now()] as const;
  const r = await d.db.batch([st(d, `INSERT INTO audit_log (actor,action,target,at) SELECT ?4,'report_note',id,?3 FROM reports WHERE ${due}`, ...p, c.get('admin')), st(d, `UPDATE reports SET note_enc=?4, note_at=?3 WHERE ${due}`, ...p, note ? await d.keys.seal('report_note:' + id, note) : null)]);
  return r[1]!.meta.changes ? c.redirect(`/admin/reports/${id}?ok=1`, 303) : Report(c, id, 'ほかの人が先にメモを書きかえました。上のメモと合わせて、もう一度保存してください。', note);
});
admin.post('/reports/:id', async (c) => {
  const d = c.get('deps'), f = await c.req.parseBody(), halt = f.do === 'stop' || f.do === 'minor', seen = halt ? Number(f.seen) || null : null; // 終わった通報は、見ていた結果のままのときだけ、あとから止められる
  const r = await one<Rep>(d, `${REP} WHERE r.id=?1 AND (r.status='open' OR r.closed_at=?2)`, c.req.param('id'), seen); if (!r || (f.do === 'minor' && !canMinor(r))) return c.redirect(halt ? `/admin/reports/${encodeURIComponent(c.req.param('id'))}?e=${encodeURIComponent(LATE)}` : '/admin/reports', 303);
  const act = ({ none: '問題なし', done: 'すでに止めていた', stop: '利用を止めた', minor: MINOR } as Record<string, string>)[String(f.do)]; if (!act) return c.redirect(`/admin/reports/${r.id}`, 303);
  const why = f.do === 'minor' ? (f.quiet ? STOP_QUIET : STOP_MINOR) : pick([...STOP_REASONS, STOP_QUIET], f.why), tell = { by: c.get('admin'), why: why === STOP_QUIET ? null : why };
  // 画面を開いたあとで登録し直していたら、理由を選んでもらう。使っている登録がなければ、断る印だけを書く
  if (f.do === 'stop' && !why && (r.active || !(await ban(d, r.target_key, true)))) return c.redirect(`/admin/reports/${r.id}?e=${encodeURIComponent('本人に知らせる理由を選んでください。')}`, 303);
  if (f.do === 'stop' && why) await suspendPerson(d, r.target_key, tell); if (f.do === 'minor') await stopMinor(d, r.target_key, tell);
  // 閉じるのと同じまとまりで記録するので、同時に押しても1件になる。止めたことは、ほかの人が先に「問題なし」などで閉じていても残す。18歳未満で止めたことは、いつも残す。停止を解いたあとで、終わった通報からもう一度止めたときは、時刻を新しくして1回だけ残す
  const due = "id=?1 AND (status='open' OR (?4='report_minor' AND action<>?2) OR (?4='report_stop' AND (action IN ('問題なし','すでに止めていた') OR (action=?2 AND closed_at=?5 AND closed_at<?3))))", p = [r.id, act, d.now(), 'report_' + f.do, seen] as const;
  await d.db.batch([st(d, `INSERT INTO audit_log (actor,action,target,at) SELECT ?6,?4,id,?3 FROM reports WHERE ${due}`, ...p, c.get('admin')), st(d, `UPDATE reports SET status='closed', action=?2, closed_at=?3 WHERE ${due}`, ...p)]);
  return c.redirect(r.status === 'open' ? '/admin/reports' : '/admin/reports/done', 303);
});

// ---- 止めている会員と、操作の記録。会話、書類、メールアドレスは、ここでは読み出さない ----
const nameOf = (m: Pick<Stopped, 'nickname'>) => (m.nickname ? `${m.nickname}さん` : 'プロフィールのない会員');
const Why = ({ m, now }: { m: Stopped; now: number }) => <>{at(m.suspended_at)}に停止、理由は{m.found ? `「${m.found}」(会員を探して停止)` : m.category ? `「${m.category}」の通報` : '記録なし'}、あと{daysLeft(m, now)}日で情報が消えます</>;
admin.get('/members', async (c) => {
  const d = c.get('deps'), from = skip(c.req.query('p')), list = await stoppedMembers(d, PAGE + 1, from);
  return c.html(<Adm title="止めている会員" on="/admin/members"><Flash text={c.req.query('ok') ? '停止を解きました。' : null} /><Flash text={c.req.query('e')} bad /><p class="note">18歳未満として止めた人は、ここには出ません。停止も解けません。</p>
    {list.length ? <ul class="plain">{list.slice(0, PAGE).map((m) => <li><div><b>{nameOf(m)}</b><small><Why m={m} now={d.now()} /></small></div><a class="btn line small" href={`/admin/members/${m.id}`}>停止を解く</a></li>)}</ul> : <Empty title="止めている会員はいません" />}<Pager path="/admin/members" from={from} more={list.length > PAGE} /></Adm>);
});
admin.get('/members/:id', async (c) => {
  const d = c.get('deps'), m = await stoppedMember(d, c.req.param('id')); if (!m) return c.notFound();
  const { n, open } = await reportsOn(d, m.id), others = n - (!m.found && m.category ? 1 : 0); // 止めた理由の通報は、上に出しているので数えない
  return c.html(<Adm title={`${nameOf(m)}の停止を解く`} on="/admin/members"><Flash text={c.req.query('e')} bad /><p><Why m={m} now={d.now()} />。</p><p>{others ? `ほかの通報が${others}件あります。${open ? `うち${open}件は、まだ確かめていません。` : 'すべて確かめています。'}` : 'ほかの通報はありません。'}{GONE}</p><p class="note">解くと、同じメールアドレスでまた使えます。停止で終わったマッチは戻りません。</p>
    <form class="form" method="post" action={`/admin/members/${m.id}`} data-confirm={`${nameOf(m)}の停止を解きますか。また使えるようになります。`}><label for="why">停止を解く理由</label><input id="why" name="why" maxlength={200} required /><p class="note">理由は操作の記録に1年残ります。ニックネーム、連絡先、会話の中身など、会員の情報は書かないでください。</p><button class="btn">停止を解く</button></form><p class="note"><a href={`/admin/find/${m.id}`}>18歳未満と分かったとき</a></p></Adm>);
});
admin.post('/members/:id', async (c) => {
  const d = c.get('deps'), id = c.req.param('id'), why = String((await c.req.parseBody()).why ?? '').trim().slice(0, 200), back = (to: string, e: string) => c.redirect(`${to}?e=${encodeURIComponent(e)}`, 303);
  if (!why) return back(`/admin/members/${encodeURIComponent(id)}`, '理由を書いてください。');
  return (await restore(d, id, c.get('admin'), why)) ? c.redirect('/admin/members?ok=1', 303) : back('/admin/members', 'この会員の停止は解けません。ほかの人が先に処理したか、期限が過ぎています。');
});
// ---- 通報がなくても、会員を探して止める。会話、書類、メールアドレスは出さない。探す言葉は、アドレスの欄にも操作の記録にも残さない ----
const FIND = 20, PICTURE = { pending: '確認待ちの写真', approved: null, rejected: '公開していない写真' };
const stateOf = (m: Found) => (m.status === 'suspended' ? '止めている' : m.status === 'left' ? '退会した' : m.age_status === 'approved' ? '使っている' : '登録の途中');
const countOf = (m: Found) => (m.n ? `通報${m.n}件(未対応${m.open}件)` : '通報なし');
const Person = ({ m, children }: { m: Found; children?: Child }) => <article class="case person">{m.photo ? <div><img src={`/admin/photos/${m.id}`} alt={`${nameOf(m)}の写真`} loading="lazy" />{PICTURE[m.photo] ? <small>{PICTURE[m.photo]}</small> : null}</div> : <p class="note">写真なし</p>}
  <div><p><b>{nameOf(m)}</b><small>{[stateOf(m), m.area, `${jstDay(m.created_at).replaceAll('-', '/')}に登録`, countOf(m)].filter(Boolean).join('、')}</small></p>{m.job ? <p>{m.job}</p> : null}{m.about ? <p class="box">{m.about}</p> : null}{children}</div></article>;
/** 探す画面。result は、探したあとだけ。name は、続きを出すために、ニックネームで探したときだけ持つ */
const Find = ({ error, ok, result }: { error?: string | null; ok?: boolean; result?: { list: Found[]; name: string | null; from: number } }) => <Adm title="会員を探す" on="/admin/find"><Flash text={ok ? '止めました。' : null} /><Flash text={error} bad />
  <p class="note">通報がなくても、規約に反する使い方を知ったときに、会員を探して止められます。会話、書類、メールアドレスは見られません。探したことは操作の記録に残りますが、入れた言葉は残りません。</p>
  <form class="form" method="post" action="/admin/find" autocomplete="off"><label for="name">ニックネーム</label><input id="name" name="name" maxlength={254} value={result?.name ?? ''} required /><p class="note">はじめの数文字でも探せます。ひらがなとカタカナ、全角と半角は区別します。</p><button class="btn">ニックネームで探す</button></form>
  <form class="form" method="post" action="/admin/find" autocomplete="off"><label for="email">メールアドレス</label><input id="email" name="email" type="email" maxlength={254} required /><p class="note">すべて同じときだけ見つかります。入れたアドレスは、画面にも記録にも残しません。</p><button class="btn">メールアドレスで探す</button></form>
  {result ? <><h2>見つかった会員</h2>{result.list.length ? result.list.slice(0, FIND).map((m) => <Person m={m}><p><a class="btn line small" href={`/admin/find/${m.id}`}>確かめる</a></p></Person>) : <Empty title="見つかりません" />}
    {result.name === null ? null : <form class="actions" method="post" action="/admin/find"><input type="hidden" name="name" value={result.name} />{result.from ? <button class="btn line small" name="p" value={result.from / FIND}>前の{FIND}人</button> : null}{result.list.length > FIND ? <button class="btn line small" name="p" value={result.from / FIND + 2}>次の{FIND}人</button> : null}</form>}</> : null}</Adm>;
admin.get('/find', (c) => c.html(<Find ok={!!c.req.query('ok')} error={c.req.query('e')} />));
admin.post('/find', async (c) => {
  const d = c.get('deps'), f = await c.req.parseBody(), name = plain(f.name, 254), email = normalizeEmail(f.email ?? name), from = skip(String(f.p ?? ''), FIND); // ニックネームの欄にアドレスを入れたときも、アドレスとして探す。途中で切れたアドレスは断り、「@けん」のような名前は、そのまま探す
  if (!email && (!name || /[\w.%+-]@[\w-]{2,}/.test(name.normalize('NFKC')))) return c.html(<Find error={f.email !== undefined ? 'メールアドレスの形が正しくありません。' : name ? '「@」は入れずに、その前の文字だけで探してください。メールアドレスは、下の欄に入れてください。' : 'ニックネームを入れてください。'} />, 400);
  await audit(d, c.get('admin'), email ? 'find_email' : 'find_name');
  return c.html(<Find result={email ? { list: await findByEmail(d, email), name: null, from: 0 } : { list: await findByName(d, name, FIND + 1, from), name, from }} />);
});
admin.get('/find/:id', async (c) => {
  const d = c.get('deps'), m = await foundMember(d, c.req.param('id')); if (!m) return c.notFound(); await audit(d, c.get('admin'), 'member_open', m.id);
  const to = `/admin/find/${m.id}`, left = m.status === 'left';
  return c.html(<Adm title={left ? '退会した会員' : nameOf(m)} on="/admin/find"><Flash text={c.req.query('e')} bad />{m.id === c.req.param('id') ? null : <p class="note">この会員は、退会して登録し直しています。いまの登録を出しています。</p>}<Person m={m} />
    {m.open ? <p class="note">未対応の通報があります。止めたあとも残るので、<a href="/admin/reports">通報</a>から確かめてください。</p> : null}<p class="note">{GONE}</p>
    {m.status === 'suspended' ? <p>もう止めています。{(await stoppedMember(d, m.id)) ? <a href={`/admin/members/${m.id}`}>停止を解く画面</a> : 'まもなく情報が消えるので、停止は解けません。'}</p> : left && m.banned ? <p>同じメールアドレスでは、登録し直せません。</p> : <><h2>規約に反しているとき</h2><form class="form" method="post" action={to}><input type="hidden" name="do" value={left ? 'ban' : 'stop'} /><label for="why">止める理由</label><Options name="why" all={STOP_REASONS} />
      {left ? <p class="note">理由は、操作の記録に残します。退会しているので、本人には知らせません。</p> : <><p class="note">理由は、操作の記録に残し、本人にメールで知らせます。だれから聞いたか分かりそうなときや、仕返しのおそれがあるときは、下に印を付けてください。</p><label class="agree"><input type="checkbox" name="quiet" value="1" /><span>{STOP_QUIET}</span></label></>}
      <button class="btn danger">{left ? '退会した相手が登録し直せないようにする' : 'この会員を止める'}</button></form></>}
    {m.minor_at ? <p>18歳未満として止めました。</p> : <Minor to={to} name={left ? '退会した会員' : nameOf(m)} tells={await canTell(d, m.status === 'active', m.person_key)} />}</Adm>);
});
admin.post('/find/:id', async (c) => {
  const d = c.get('deps'), m = await foundMember(d, c.req.param('id')); if (!m) return c.notFound();
  const f = await c.req.parseBody(), by = c.get('admin'), why = pick(STOP_REASONS, f.why), quiet = !!f.quiet, back = (e: string) => c.redirect(`/admin/find/${m.id}?e=${encodeURIComponent(e)}`, 303);
  if (f.do === 'minor') { if (m.minor_at) return back(LATE); await stopMinor(d, m.person_key, { by, why: quiet ? null : STOP_MINOR }, m.id, 'member_minor'); }
  else if (!why) return back('止める理由を選んでください。');
  // 画面を開いたあとで、退会したか、登録し直したか、ほかの人が止めたときは、いまの様子を見せて選び直してもらう
  else if (f.do !== (m.status === 'left' ? 'ban' : m.status === 'active' ? 'stop' : '') || (f.do === 'ban' && !(await banLeft(d, m, by, why)))) return back('この会員の様子が、さきほどと変わっています。いまの様子を確かめてから、もう一度選んでください。');
  else if (f.do === 'stop') await stopFound(d, m, by, why, quiet);
  return c.redirect('/admin/find?ok=1', 303);
});
// ---- 首都圏の外で待っている人。人数だけを出し、メールアドレスは出さない ----
admin.get('/waitlist', async (c) => {
  const list = await waiting(c.get('deps'));
  return c.html(<Adm title="待っている人" on="/admin/waitlist"><Flash text={c.req.query('ok') ? '知らせ始めました。少しずつ送ります。' : null} /><Flash text={c.req.query('e')} bad />
    <p class="note">地域のすべての県で登録できるようになったら、メールで知らせます。1日に{LIMITS.openMailsPerDay}人までを、数分ごとに少しずつ送ります。送れた人の情報は、ここから消えます。</p>
    {list.length ? <ul class="plain">{list.map((w) => { const rest = w.n - w.sending; return <li><div><b>{w.area} {w.n}人</b><small>{[isOpen(w.area) ? '' : 'まだ登録できない県があります', w.sending ? `${w.sending}人に知らせている途中です` : '', w.stuck ? `${w.stuck}人は送れずに止まっています。${isOpen(w.area) ? 'メールの設定を確かめてから、もう一度始めてください' : ''}` : ''].filter(Boolean).join('。')}</small></div>
      {isOpen(w.area) && rest ? <form method="post" action="/admin/waitlist" data-confirm={`${w.area}の${rest}人に、登録できるようになったことをメールで知らせますか。始めると止められません。${w.stuck ? '止まっていた人には、まれに2回届くことがあります。' : ''}`}><input type="hidden" name="area" value={w.area} /><button class="btn line small">開いたことを知らせる</button></form> : null}</li>; })}</ul> : <Empty title="待っている人はいません" />}</Adm>);
});
admin.post('/waitlist', async (c) => {
  const area = String((await c.req.parseBody()).area ?? ''), back = (e: string) => c.redirect('/admin/waitlist?e=' + encodeURIComponent(e), 303);
  if (!isOpen(area)) return back('まだ登録できない県があるので、知らせられません。');
  if ((await signup(c.get('deps'))).stopped) return back('新しい登録を止めているので、知らせられません。受け付けを始めてから、もう一度お試しください。');
  return (await startOpened(c.get('deps'), area, c.get('admin'))) ? c.redirect('/admin/waitlist?ok=1', 303) : back('これから知らせる人はいません。ほかの人が先に始めたかもしれません。');
});
// ---- 送る前に止める言葉。試してから足す ----
interface Trial { raw: string; word: string; kind: string | null; examples: string; error: string | null }
const Tried = ({ t, list }: { t: Trial; list: Word[] }) => {
  const stops = stopsNormal(t.word), lines = t.examples.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 20), result = (x: string) => (checkMessage(x, list) ? 'いまも止まります' : norm(x).includes(t.word) ? '足すと止まります' : '止まりません');
  return <><h2>試した結果</h2><Flash text={t.error} bad />{t.word ? <><p>文字をそろえて「{t.word}」として比べます。ふつうの会話の例文{NORMAL.length}個のうち、止まるのは{stops.length}個です。</p>{stops.length ? <ul class="notes">{stops.map((x) => <li>{x}</li>)}</ul> : null}</> : null}
    {t.word && lines.length ? <ul class="plain">{lines.map((x) => <li><div>{x}</div><small>{result(x)}</small></li>)}</ul> : null}
    {t.error ? null : <form class="form" method="post" action="/admin/words" data-confirm={`「${t.word}」を足しますか。この言葉が入ったメッセージとプロフィールは、すぐに全員が送れなくなります。`}><input type="hidden" name="word" value={t.raw} /><input type="hidden" name="kind" value={t.kind!} /><input type="hidden" name="do" value="add" /><button class="btn">この言葉を足す</button></form>}</>;
};
async function Words(c: C, t?: Trial, status: 200 | 400 = 200) {
  const w = await readWords(c.get('deps')), { list } = w, ok = c.req.query('ok');
  return c.html(<Adm title="止める言葉" on="/admin/words"><Flash text={ok === 'add' ? '足しました。次の送信から止まります。' : ok === 'remove' ? '消しました。次の送信から止まりません。' : null} /><Flash text={c.req.query('e')} bad /><Flash text={wordsText(w)} bad />
    <p class="note">もとからある判定に、言葉を足せます。メッセージとプロフィールを送る前に確かめ、入っていたら止めます。会員には種類だけを伝え、どの言葉で止まったかは伝えません。規約で知らせている3つの種類のほかの目的では、足さないでください。会員の名前や連絡先も入れないでください。</p>
    <form class="form" method="post" action="/admin/words"><label for="word">足す言葉</label><input id="word" name="word" maxlength={LIMITS.wordLength} value={t?.raw ?? ''} required /><p class="note">空白と一部の記号を取り除き、全角と半角、大文字と小文字をそろえてから比べます。</p>
      <label for="kind">種類</label><Options name="kind" all={KINDS} value={t?.kind} /><label for="examples">試す例文(1行に1つ、20個まで、なくてもよい)</label><textarea id="examples" name="examples" rows={4} maxlength={2000}>{t?.examples}</textarea><p class="note">例文は保存しません。</p><button class="btn line">試す</button></form>
    {t ? <Tried t={t} list={list} /> : null}
    <h2>足した言葉{w.lost ? '' : ` ${list.length}個`}</h2>{w.lost ? null : list.length ? <ul class="plain">{list.toReversed().map(([w, kind, when]) => <li><div><b>{w}</b><small>{kind}、{at(when)}に追加</small></div><form method="post" action="/admin/words" data-confirm={`「${w}」を消しますか。この言葉が入ったメッセージを、すぐに送れるようになります。`}><input type="hidden" name="word" value={w} /><input type="hidden" name="do" value="remove" /><button class="btn line small">消す</button></form></li>)}</ul> : <Empty title="足した言葉はありません" />}</Adm>, status);
}
admin.get('/words', (c) => Words(c));
admin.post('/words', async (c) => {
  const d = c.get('deps'), f = await c.req.parseBody(), raw = text(f.word, 100), back = (q: string) => c.redirect('/admin/words?' + q, 303), changed = 'e=' + encodeURIComponent('ほかの人が先に変えました。下の一覧を確かめてください。');
  const w = await readWords(d); if (w.lost) return Words(c, undefined, 400);
  if (f.do === 'remove') return back((await removeWord(d, raw, c.get('admin'))) ? 'ok=remove' : changed);
  const word = norm(raw), kind = pick(KINDS, f.kind), error = badWord(word, w.list) ?? (kind ? null : '種類を選んでください。');
  if (f.do !== 'add' || error || !kind) return Words(c, { raw, word, kind, examples: text(f.examples, 2000), error }, f.do === 'add' ? 400 : 200);
  return back((await addWord(d, word, kind, c.get('admin'))) ? 'ok=add' : changed);
});
admin.route('/', requests(Adm));
const DID: Record<string, string> = {
  age_image: '書類の画像を開いた', age_approved: '年齢を確認した', age_rejected: '書類の送り直しを頼んだ', age_minor: '書類で18歳未満と分かり、止めて情報を消した', photo_ok: '写真を公開した', photo_no: '写真を公開しなかった',
  report_open: '通報を開いた', report_note: '通報のメモを書いた', report_none: '通報を問題なしにした', report_done: '通報を確認済みにした', report_stop: '通報を受けて利用を止めた', report_minor: '通報で18歳未満と分かり、止めて情報を消した', member_restore: '停止を解いた',
  find_name: '会員をニックネームで探した', find_email: '会員をメールアドレスで探した', member_open: '会員の画面を開いた', member_stop: '会員を探して、利用を止めた', member_minor: '会員を探し、18歳未満と分かって、止めて情報を消した',
  area_open: '待っている人に、地域が開いたことを知らせ始めた', word_add: '止める言葉を足した', word_remove: '止める言葉を消した',
  request_find: '頼みごとを受けて、登録があるかを調べた', request_file: '本人に渡す情報を取り出した', request_delete: '頼まれて、止めている会員の情報を消した', request_wait_delete: '頼まれて、待っている人の情報を消した', signup_stop: '新しい登録を止めた', signup_start: '新しい登録の受け付けを始めた',
  stop_told: '止めた理由を、本人あてのメールに書いた', stop_quiet: '止めたことを、本人に知らせなかった',
};
admin.get('/log', async (c) => {
  const from = skip(c.req.query('p')), list = await all<{ actor: string; action: string; target: string | null; at: number; note: string | null }>(c.get('deps'), 'SELECT * FROM audit_log ORDER BY seq DESC LIMIT ? OFFSET ?', PAGE + 1, from);
  return c.html(<Adm title="操作の記録" on="/admin/log"><p class="note">新しい順に{PAGE}件ずつ出します。1年で消えます。番号は、対象を見分けるための先頭の6文字です。</p>
    {list.length ? <ul class="plain">{list.slice(0, PAGE).map((r) => <li><div><b>{DID[r.action] ?? `そのほかの操作(${r.action})`}</b>{r.note ? <p>理由: {r.note}</p> : null}<small>{at(r.at)}、{r.actor.split('@')[0]}{r.target ? (/^(area|word)_/.test(r.action) ? `、${r.target}` : `、番号 ${r.target.slice(0, 6)}`) : ''}</small></div></li>)}</ul> : <Empty title="記録はありません" />}<Pager path="/admin/log" from={from} more={list.length > PAGE} /></Adm>);
});
