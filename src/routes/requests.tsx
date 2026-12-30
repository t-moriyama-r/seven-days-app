import { Hono } from 'hono';
import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import { config, DAY, LEGAL, LIMITS } from '../core/config.ts';
import { audit } from '../core/db.ts';
import type { AppEnv, C } from '../core/deps.ts';
import { setSignup, signup, signupText } from '../core/signup.ts';
import { jstDay, normalizeEmail, timeLabel } from '../core/util.ts';
import { erasable, erase, find, ownData, reopen, sameEmail, seal, TICKET_MINUTES, type Found, type Own } from '../week/requests.ts';
import { KEEP_MS } from '../week/rules.ts';
import { Flash } from '../views/ui.tsx';
// 本人から頼まれた、情報の取り出しと削除。新しい登録の切り替えもここに置く。運営の入口の内側に付ける

const at = (ms: number) => `${jstDay(ms)} ${timeLabel(ms)}`, KEEP = KEEP_MS / DAY;
const AGE: Record<string, string> = { none: 'まだ送っていない', pending: '書類を確認中', approved: '確認済み', rejected: '確認できなかった' }, PHOTO: Record<string, string> = { pending: '確認中', approved: '公開中', rejected: '公開しなかった' };
const Rows = ({ all }: { all: [string, Child][] }) => <dl>{all.filter(([, v]) => v !== null && v !== '').map(([k, v]) => <><dt>{k}</dt><dd>{v}</dd></>)}</dl>;
/** 本人に渡すファイル。1つで開けるように、見た目も写真も中に入れる。止めていることと、受けた通報があることは、書かずに運営の画面だけに出す */
const File = ({ own, now }: { own: Own; now: number }) => <>{raw('<!DOCTYPE html>')}<html lang="ja"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>お預かりしている情報</title>
  <style>{raw('body{font-family:sans-serif;line-height:1.7;max-width:720px;margin:0 auto;padding:24px 16px}h2{margin-top:32px;font-size:18px}dt{font-size:13px;color:#555;margin-top:10px}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}img{max-width:240px}')}</style></head><body>
  <h1>お預かりしている情報</h1><p>「{config.serviceName}」が、あなたについて持っている情報です。{at(now)}(日本時間)に取り出しました。</p>
  {own.users.map((u) => <><h2>{u.left_at ? '情報を消した登録' : '登録'}</h2><Rows all={[
    ['メールアドレス', u.email], ['性別', u.gender && { f: '女性', m: '男性' }[u.gender]], ['生まれた年', u.birth_year && `${u.birth_year}年`], ['住んでいる地域', u.area], ['ニックネーム', u.nickname], ['仕事', u.job], ['自己紹介', u.about],
    ['写真', u.photo && <>{PHOTO[u.photo]}<br />{u.picture ? <img src={`data:image/jpeg;base64,${u.picture}`} alt="あなたの写真" /> : '画像を読めませんでした。'}</>], ['年齢の確認', u.left_at ? null : `${AGE[u.age_status]}${u.reason ? `(${u.reason})` : ''}`],
    ['マッチとメッセージのメールのお知らせ', u.left_at ? null : u.news ? '受け取る' : '止めている'], ['登録した日時', at(u.created_at)], ['規約に同意した日時', u.agreed_at && `${at(u.agreed_at)}(規約の番号 ${u.agreed_terms})`], ['最後にログインしたか、年齢の確認が動いた日時', u.seen_at ? at(u.seen_at) : null], ['情報を消した日時', u.left_at && at(u.left_at)],
    ['送ったいいね', u.left_at ? null : `${u.likes}件`], ['見送った相手', u.left_at ? null : `${u.passes}人`], ['続いているマッチ', u.left_at ? null : `${u.live}件`], [`終わって${KEEP}日以内のマッチ`, `${u.ended}件`], ['あなたが送り、まだ残っているメッセージ', `${u.sent}通`]]} /></>)}
  {own.wait ? <><h2>始まるのを待っている地域</h2><Rows all={[['メールアドレス', own.wait.email], ['地域', own.wait.area], ['受け付けた日時', at(own.wait.created_at)]]} /></> : null}
  {own.blocks ? <><h2>ブロックした相手</h2><p>{own.blocks}人</p></> : null}
  {own.reports.length ? <><h2>あなたが送った通報</h2>{own.reports.map((r) => <Rows all={[['送った日時', at(r.created_at)], ['理由', r.category], ['くわしい内容', r.text], ['会話', r.talk ? '添えた' : '添えていない']]} />)}</> : null}
  <h2>入れていないもの</h2><p>次のものは、あるかどうかにかかわらず入れていません。</p><ul><li>相手の名前や、だれのことかが分かる情報、相手が書いた文</li><li>いいね、見送り、マッチ、メッセージの日時と、「会った」の記録、どこまで読んだか</li><li>終わったマッチの記録に写してある、あなたのニックネーム</li><li>メッセージの本文。続いているチャットは、アプリの画面で読めます。終わったマッチのものは、通報に備えて暗号化して残し、マッチが終わってから{KEEP}日で消します</li><li>年齢を確かめる書類の画像。確かめたらすぐ、長くても{LIMITS.ageImageHours}時間で消します</li><li>確認を待っている書類の種類と送った日時、写真を送った日時</li><li>ログインの期限、確認コード、送る前のお知らせ、最後にメッセージのお知らせを送った日時</li><li>ほかの方からの通報、あなたが送った通報への対応、利用の停止、運営者のメモと操作の記録に関わること</li><li>同じ人を見分けるための、元に戻せない値と、短い間だけ持つ操作の回数</li></ul></body></html></>;

type Shell = (p: { title: string; on: string; children?: Child }) => Child;
export function requests(Adm: Shell) {
  const app = new Hono<AppEnv>(), ON = '/admin/requests';
  const back = (c: C, e: string) => c.redirect(`${ON}?e=${encodeURIComponent(e)}`, 303), CHANGED = '時間がたったか、情報が変わりました。もう一度探してください。';
  const Ticket = ({ to, ticket, children }: { to: string; ticket: string; children?: Child }) => <form class="form" method="post" action={`${ON}/${to}`}><input type="hidden" name="ticket" value={ticket} />{children}</form>;
  /** 探した人が、いまどうなっているか。本人に伝えてよいとは限らないことも、ここには出す */
  const State = ({ f }: { f: Found }) => <ul class="notes">
    {f.status === 'active' ? <li>使っている登録があります。</li> : f.asked.stopped !== null ? <li>{f.name ? `${f.name}さんの` : ''}利用を止めています({f.asked.stopped ? `${at(f.asked.stopped)}から` : '情報を消している途中です'})。</li> : f.status === 'left' ? <li>退会したか、情報を消した登録があります。</li> : null}{f.hushed ? <li><b>18歳未満として止めた。本人に知らせていない</b></li> : null}
    {f.asked.wait !== null ? <li>首都圏の外で待っています({at(f.asked.wait)}から)。</li> : null}{f.barred ? <li>登録し直しを断る値があります({at(f.barred)}まで)。</li> : null}{f.reports ? <li>この人への通報が{f.reports}件あります(未対応{f.open}件)。</li> : null}</ul>;
  /** 情報を消したあとも残るもの。日数は、定期処理が消す時期と同じ */
  const Rest = ({ f }: { f: Found }) => <><p class="note">次のものは、あれば、それぞれの時期まで残ります。</p><ul class="notes">{f.barred ? <li>登録し直しを断る値({at(f.barred)}まで)。同じアドレスでは登録できません。</li> : null}
    <li>マッチの記録(ニックネーム、日時、「会った」)とメッセージは、マッチが終わってから{KEEP}日。</li><li>登録、同意、最後のログインなどの時刻は、情報を消してから{KEEP}日。</li><li>一度マッチした相手とブロックした相手に出さないための値は、情報を消してから、長くても{LIMITS.personKeyDays / 365}年。</li>
    <li>この人への通報と、この人が送った通報は、対応が終わってから{LIMITS.reportDays}日。ニックネーム、通報の文、添えられた会話、運営者のメモが入っています。</li><li>操作の回数など、短い間だけ持つ値は、長くても2日。</li><li>操作の記録は、止めた理由も含めて{LIMITS.auditDays / 365}年。アドレスは入っていません。</li>{LEGAL.backupDays ? <li>故障に備えた控えには、最長で{LEGAL.backupDays}日。</li> : null}</ul></>;
  app.get('/requests', (c) => c.html(<Adm title="本人からの頼みごと" on={ON}><Flash text={c.req.query('ok') ? '消しました。本人に、消したことと、残るものを知らせてください。' : null} /><Flash text={c.req.query('e')} bad />
    <p class="note">自分の情報を見たい、消したいと頼まれたときに使います。登録したメールアドレスから届いたことを、先に確かめてください。探したこと、取り出したこと、消したことは、操作の記録に残ります。アドレスは記録に残りません。</p>
    <form class="form" method="post" action={ON}><label for="email">頼んできたメールアドレス</label><input id="email" name="email" type="email" autocomplete="off" required /><p class="note">すべて同じアドレスの人だけを探します。</p><button class="btn">探す</button></form></Adm>));
  app.post('/requests', async (c) => {
    const d = c.get('deps'), email = normalizeEmail((await c.req.parseBody()).email); if (!email) return back(c, 'メールアドレスの形を確かめてください。');
    const f = await find(d, email), { asked } = f, ticket = await seal(d, asked); await audit(d, c.get('admin'), 'request_find', asked.id);
    const rest = [f.barred && '登録し直しを断る値', f.reports && `この人への通報${f.reports}件`, f.apart && '一度マッチした相手とブロックした相手に出さないための値'].filter(Boolean).join('、');
    if (!asked.id && asked.wait === null) return back(c, rest ? `渡せる情報も、消せる情報もありません。残っているのは、${rest}です。` : 'このアドレスの情報はありません。');
    return c.html(<Adm title="見つかった情報" on={ON}><State f={f} /><p class="note">ここには、本人に知らせていないことが出ている場合があります。そのまま返事に書かないでください。この画面は{TICKET_MINUTES}分で使えなくなります。</p>
      <h2>本人に渡す</h2><p>本人の登録の情報と、本人が書いたプロフィールと通報を、1つのファイルにします。相手が分かるもの、メッセージの本文、受けた通報、利用の停止のことは入りません。</p><Ticket to="file" ticket={ticket}><button class="btn">ファイルに取り出す</button></Ticket><p class="note">ファイルにはアドレスと写真が入ります。本人に送ったら、手元のファイルを消してください。</p>
      <h2>消す</h2>{erasable(f) ? <Ticket to="delete" ticket={ticket}><button class="btn line">消す内容を確かめる</button></Ticket> : null}{f.status === 'active' ? <p class="note">使っている登録は、ここからは消せません。マイページから退会してもらってください。</p> : f.status === 'left' && !erasable(f) ? <><p>もう情報を消しているので、ここから消せるものはありません。</p><Rest f={f} /></> : null}</Adm>);
  });
  app.post('/requests/file', async (c) => {
    const d = c.get('deps'), f = await reopen(d, (await c.req.parseBody()).ticket); if (!f) return back(c, CHANGED);
    await audit(d, c.get('admin'), 'request_file', f.asked.id); const own = await ownData(d, f.asked), now = d.now();
    c.header('Content-Disposition', `attachment; filename="my-data-${jstDay(now)}.html"`); return c.html(<File own={own} now={now} />);
  });
  app.post('/requests/delete', async (c) => {
    const d = c.get('deps'), form = await c.req.parseBody(), f = await reopen(d, form.ticket); if (!f || !erasable(f)) return back(c, CHANGED);
    const go = form.do === 'delete', same = go && (await sameEmail(d, f.asked, form.email)); // 入れたアドレスは、比べるだけで、画面にも記録にも出さない
    if (same && form.sure === '1') return (await erase(d, f.asked, c.get('admin'))) ? c.redirect(`${ON}?ok=1`, 303) : back(c, CHANGED);
    const { stopped, wait } = f.asked;
    return c.html(<Adm title="消す内容を確かめる" on={ON}><Flash text={!go ? null : same ? '確かめたら、チェックを入れてください。' : 'アドレスが、探したときのものと違います。本人から届いたメールを見て、入れ直してください。何度も違うときは、別の人を開いているかもしれません。探すところからやり直してください。'} bad /><State f={f} />
      <Flash text={stopped !== null && f.open ? `この人への通報が${f.open}件、まだ対応していません。消すと、プロフィールと写真は見られなくなります。先に通報を確かめてください。` : null} bad /><Flash text={stopped !== null && f.unsent ? '止めたことのお知らせが、まだ送れていません。消すと送られません。' : null} bad />
      <h2>すぐに消えるもの</h2><ul class="notes">{wait !== null ? <li>待っている地域とメールアドレス</li> : null}{stopped !== null ? <><li>メールアドレス、性別、生まれた年、都道府県、プロフィール、写真、年齢の確認の結果と、確かめる前の書類</li><li>見送りの記録、送る前のお知らせ</li></> : null}</ul>
      <h2>残るもの</h2><Rest f={f} />
      <p class="note">警察からの照会や、もめごとに関わる情報は、弁護士に確かめるまで消さないでください。</p>
      <form class="form" method="post" action={`${ON}/delete`} data-confirm={`${stopped !== null ? `${f.name ? `${f.name}さん` : 'この会員'}の情報を消しますか。停止も解けなくなります。` : 'この人の、待っている情報を消しますか。'}元に戻せません。`}><input type="hidden" name="ticket" value={String(form.ticket)} /><input type="hidden" name="do" value="delete" /><label for="email">頼んできたメールアドレスをもう一度</label><input id="email" name="email" type="email" autocomplete="off" required /><p class="note">取り違えを防ぐため、探したときのアドレスと比べます。</p><label class="agree"><input type="checkbox" name="sure" value="1" required /><span>登録したメールアドレスから、消すように頼まれたことを確かめました。</span></label><button class="btn danger">消す</button></form><p class="note"><a href={ON}>消さずに戻る</a></p></Adm>, go ? 400 : 200);
  });

  // ---- 新しい登録の切り替え ----
  const Turn = ({ to, label, cls }: { to: string; label: string; cls: string }) => <form method="post" action="/admin/signup" data-confirm={`${label}と、すぐに効きます。進みますか。`}><input type="hidden" name="do" value={to} /><button class={cls}>{label}</button></form>;
  app.get('/signup', async (c) => {
    const s = await signup(c.get('deps'));
    return c.html(<Adm title="新しい登録" on="/admin/signup"><Flash text={c.req.query('ok') ? '切り替えました。すぐに効いています。' : null} /><Flash text={s.lost ? signupText(s) : null} bad /><p><b>{s.stopped ? '止めています' : '受け付けています'}</b>{s.at ? `(${at(s.at)}から)` : ''}</p>
      <ul class="notes"><li>止めると、登録していない人には確認コードを送りません。ログインの画面に、いまは受け付けていないことを出します。</li><li>いまいる会員は、ログインも利用も続けられます。一度ログインして、登録の途中になっている人も、続きができます。</li><li>首都圏の外で待つ人の受け付けも止まります。登録の途中の人だけは、待つ方も選べます。地域が開いたことを知らせるメールは、受け付けを始めるまで送りません。</li></ul>
      {s.stopped ? null : <Turn to="stop" label="新しい登録を止める" cls="btn danger" />}{s.stopped || s.lost ? <Turn to="start" label="新しい登録の受け付けを始める" cls="btn" /> : null}</Adm>);
  });
  app.post('/signup', async (c) => {
    const to = (await c.req.parseBody()).do; if (to === 'stop' || to === 'start') await setSignup(c.get('deps'), to === 'stop', c.get('admin'));
    return c.redirect('/admin/signup?ok=1', 303);
  });
  return app;
}
