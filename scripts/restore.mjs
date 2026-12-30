import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
// 控えから戻すときの道具。手元のファイルを読んで比べるだけで、本番には触らない。使う順番は docs/backup.md
//   count <控え.sql> <戻したあと.sql>                 表ごとの件数を比べる
//   pack  <控え.sql>                                  長い行を分けて、読み込める形に書き直す
//   fix   <戻す前.sql> <戻したあと.sql> <画像.json>   戻したことで復活したものを、消し直す文を出す
const [, , command, ...files] = process.argv;
const open = (file) => {
  if (readFileSync(file).subarray(0, 6).toString() === 'SQLite') return new DatabaseSync(file, { readOnly: true });
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false }); db.exec(readFileSync(file, 'utf8')); return db;
};
const stop = (why) => { console.error(`止めました: ${why}`); process.exit(1); };
const rows = (db, sql) => db.prepare(sql).all();
const tables = (db) => rows(db, "SELECT name, sql FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY rowid");
const columns = (db, t) => rows(db, `PRAGMA table_info(${t})`);
const lit = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replaceAll("'", "''")}'`);
const same = (cols, r) => cols.map((c) => `${c}=${lit(r[c])}`).join(' AND ');
/** 1行を入れる文。D1 は1文が100KBまでなので、長い値は分けて足す */
const PART = 30_000;
function insert(db, t, r) {
  const cols = columns(db, t), names = cols.map((c) => c.name), long = names.filter((c) => typeof r[c] === 'string' && r[c].length > PART), pk = cols.filter((c) => c.pk).map((c) => c.name), out = [];
  out.push(`INSERT OR REPLACE INTO ${t} (${names.join(',')}) VALUES (${names.map((c) => lit(long.includes(c) ? r[c].slice(0, PART) : r[c] ?? null)).join(',')});`);
  for (const c of long) for (let i = PART; i < r[c].length; i += PART) out.push(`UPDATE ${t} SET ${c}=${c}||${lit(r[c].slice(i, i + PART))} WHERE ${same(pk, r)};`);
  return out;
}

function count(a, b) {
  const n = (db, t) => (tables(db).some((x) => x.name === t) ? rows(db, `SELECT COUNT(*) AS n FROM ${t}`)[0].n : 'なし');
  for (const t of new Set([...tables(a), ...tables(b)].map((x) => x.name))) { const x = n(a, t), y = n(b, t); console.log(`${x === y ? '同じ' : '違う'} ${t} ${x} ${y}`); if (x !== y) process.exitCode = 1; }
}
function pack(db) {
  console.log('PRAGMA defer_foreign_keys=TRUE;');
  for (const t of tables(db)) { console.log(t.sql + ';'); for (const r of rows(db, `SELECT * FROM ${t.name}`)) console.log(insert(db, t.name, r).join('\n')); }
  for (const x of rows(db, "SELECT sql FROM sqlite_schema WHERE type<>'table' AND sql IS NOT NULL")) console.log(x.sql + ';');
}
/** そのデータに残っている、いちばん新しい時刻。先の予定の時刻と、だれも使っていなくても進む定期処理の時刻は数えない */
const last = (db) => Math.max(0, ...tables(db).filter((t) => t.name !== 'cron_beat').flatMap((t) => columns(db, t.name).filter((c) => c.type === 'INTEGER' && /^at$|_at$/.test(c.name) && !/^(expires|next)_at$/.test(c.name)).map((c) => rows(db, `SELECT MAX(${c.name}) AS t FROM ${t.name}`)[0].t ?? 0)));
/** どの now.sql で当て直したかの印。当て直すと戻したデータに残るので、2回目からは時刻を比べない */
const markOf = (file) => 'restore:' + createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 32), marked = (db, k) => rows(db, `SELECT 1 FROM rate_limits WHERE k=${lit(k)}`).length > 0;
/** 当て直したあとに片付けを動かし、もう一度これを動かす。すべて0件になったら終わり */
function fix(now, back, have, mark, backMark) {
  const applied = marked(back, mark);
  if (marked(now, backMark)) stop('now.sql と back.sql が逆です。');
  if (!applied && last(now) <= last(back)) stop('now.sql に、back.sql より新しい記録がありません。戻したあとに取り直したか、2つのファイルが逆です。');
  const by = (db, t, k = 'id') => new Map(rows(db, `SELECT * FROM ${t}`).map((r) => [r[k], r])), all = (t) => rows(back, `SELECT * FROM ${t}`);
  const users = by(now, 'users'), matches = by(now, 'matches'), waits = new Map([...by(now, 'waitlist', 'email_hash')].map(([k, w]) => [k, { ...w, next_at: null }])), waiting = by(back, 'waitlist', 'email_hash'), reports = by(back, 'reports'), known = by(back, 'users');
  const was = (r) => users.get(r.id), unsure = all('users').filter((u) => u.gender && u.status !== 'left' && !was(u)); // 退会しても行は30日残る。登録が済んだ人の行がないのは、失われたとき
  if (unsure.length) stop(`退会したか確かめられない人 ${unsure.length}人。now.sql から会員の行が失われています。`);
  const sameMatch = (test) => all('matches').map((m) => [m, matches.get(m.id)]).filter(([m, x]) => x && m.ended_at === null && test(m, x));
  const missing = (t, ok = () => true) => { const pk = columns(back, t).filter((c) => c.pk).map((c) => c.name), seen = new Set(all(t).map((r) => same(pk, r))); return rows(now, `SELECT * FROM ${t}`).filter((r) => !seen.has(same(pk, r)) && ok(r)).map((r) => insert(back, t, r)); };
  // 控えのあとに登録した人とのマッチは戻せない。まだ続いていた2人は、登録し直したときに、また会えるようにしておく
  const both = (m) => known.has(m.a_id) && known.has(m.b_id), again = new Set([...matches.values()].filter((m) => m.ended_at === null && !both(m)).map((m) => [was({ id: m.a_id }).person_key, was({ id: m.b_id }).person_key].sort().join()));
  // 基本の情報の前に行ごと消えた人は、首都圏の外で待つことにした人
  const gone = (u) => u.status !== 'left' && (was(u)?.status ?? 'left') === 'left', photos = all('photos');
  if (!have.size && photos.some((x) => !gone(known.get(x.user_id)))) stop('写真の行があるのに、画像の一覧が空です。');
  // 停止を解いた人は、解いた記録で見分ける。記録がないのに止まっていない行は、壊れたものかもしれないので使わない
  const lifts = rows(now, "SELECT target, at FROM audit_log WHERE action='member_restore'").filter((x) => known.get(x.target)?.suspended_at < x.at), lifted = (u) => u.status === 'suspended' && was(u)?.status === 'active' && lifts.some((x) => x.target === u.id);
  const stopped = (u) => (was(u)?.status === 'suspended' || u.status === 'suspended') && !lifted(u), bans = by(back, 'banned', 'person_key'), barred = by(now, 'banned', 'person_key');
  // 退会か停止になった人の年齢確認は、お知らせが出ないように、先に閉じておく
  const quiet = all('age_checks').filter((a) => a.status === 'pending' && (gone(known.get(a.user_id)) || (stopped(known.get(a.user_id)) && !have.has(a.file_key)))), closing = new Set(quiet.map((a) => a.id));
  const checks = all('age_checks').filter((a) => a.file_key && !closing.has(a.id)), images = [...photos, ...checks], used = new Set(images.map((x) => x.file_key)), lost = (list) => list.filter((x) => !have.has(x.file_key));
  const read = (db, t) => (tables(db).some((x) => x.name === t) ? rows(db, `SELECT * FROM ${t}`) : null), old = read(back, 'word_list'), entry = read(back, 'signup');
  // いまの一覧がこわれているときは、控えの方を残す
  const sound = (w) => { try { const list = JSON.parse(w.list); return Array.isArray(list) && list.every((x) => Array.isArray(x) && typeof x[0] === 'string' && x[0].trim() && typeof x[1] === 'string' && typeof x[2] === 'number'); } catch { return false; } };
  const groups = {
    // 止めてから90日たった人と同じ扱いにすると、定期の片付けが、退会のときと同じように情報と画像を消す
    '退会した人': all('users').filter(gone).map((u) => `UPDATE users SET status='suspended', suspended_at=0 WHERE id=${lit(u.id)};`),
    '退会した時刻': all('users').filter((u) => u.status === 'left' && was(u)?.status === 'left' && was(u).left_at !== u.left_at).map((u) => `UPDATE users SET left_at=${was(u).left_at} WHERE id=${lit(u.id)};`),
    '運営が止めた人': all('users').filter((u) => was(u)?.status === 'suspended' && u.suspended_at !== was(u).suspended_at).map((u) => `UPDATE users SET status='suspended', suspended_at=${was(u).suspended_at} WHERE id=${lit(u.id)};`),
    '停止を解いた人': all('users').filter(lifted).map((u) => `UPDATE users SET status='active', suspended_at=NULL, seen_at=${was(u).seen_at} WHERE id=${lit(u.id)};`),
    '停止を解いた人の、登録を断る印': [...new Set(lifts.map((x) => known.get(x.target).person_key))].filter((k) => bans.has(k) && !barred.has(k)).map((k) => `DELETE FROM banned WHERE person_key=${lit(k)};`),
    // minor_at、agreed_terms、news、mail_queue、news_queue、word_list、signup は、あるときだけ合わせる
    '18歳未満と分かった印': all('users').filter((u) => 'minor_at' in u && was(u)?.minor_at && u.minor_at !== was(u).minor_at).map((u) => `UPDATE users SET minor_at=${was(u).minor_at} WHERE id=${lit(u.id)};`),
    '規約への同意': all('users').filter((u) => u.gender && !gone(u) && was(u)?.agreed_terms > u.agreed_terms).map((u) => `UPDATE users SET agreed_terms=${was(u).agreed_terms}, agreed_at=${lit(was(u).agreed_at)} WHERE id=${lit(u.id)};`),
    'メールのお知らせの設定': all('users').filter((u) => 'news' in u && !gone(u) && was(u)?.news !== undefined && (u.news !== was(u).news || u.news_at !== was(u).news_at)).map((u) => `UPDATE users SET news=${was(u).news}, news_at=${was(u).news_at} WHERE id=${lit(u.id)};`),
    '途中で終わったマッチ': sameMatch((_, x) => x.ended_at !== null && x.end_reason !== 'expired').map(([m, x]) => `UPDATE matches SET ended_at=${x.ended_at}, end_reason=${lit(x.end_reason)} WHERE id=${lit(m.id)};`),
    '2人とも「会った」を押したマッチ': sameMatch((m, x) => x.kept_at !== null && x.ended_at === null && m.kept_at === null).map(([m, x]) => `UPDATE matches SET a_met_at=${x.a_met_at}, b_met_at=${x.b_met_at}, kept_at=${x.kept_at}, expires_at=NULL WHERE id=${lit(m.id)};`),
    '控えのあとのマッチ': missing('matches', both), // 会話は戻らないが、残り時間は続く
    '登録を断る人': [...barred.values()].filter((r) => bans.get(r.person_key)?.until !== r.until).map((r) => insert(back, 'banned', r)), 'ブロック': missing('blocks'), '一度マッチした2人': missing('pairs', (r) => !again.has(`${r.a_key},${r.b_key}`)), '運営の記録': missing('audit_log'),
    // 控えのあとに登録した人の行はないので、だれのことかは照合用の値だけで持つ
    '通報': rows(now, 'SELECT * FROM reports').filter((r) => { const x = reports.get(r.id); return !x || ['status', 'action', 'closed_at', 'note_enc'].some((c) => (x[c] ?? null) !== (r[c] ?? null)); }).map((r) => insert(back, 'reports', { ...r, reporter_id: known.has(r.reporter_id) ? r.reporter_id : null, target_id: known.has(r.target_id) ? r.target_id : null })),
    '新しい登録の停止': (entry && read(now, 'signup') || []).filter((s) => entry[0]?.stopped !== s.stopped || entry[0].at !== s.at).map((s) => insert(back, 'signup', s)),
    '止める言葉': (old && read(now, 'word_list') || []).filter((w) => sound(w) && old[0]?.list !== w.list).map((w) => insert(back, 'word_list', w)),
    // 片付けの間に知らせを送ると、もう送った人を待つ人に戻してしまう。送る時刻を外して、止めておく
    '首都圏の外で待つ人': [...[...waits.values()].filter((w) => columns(back, 'waitlist').some((c) => (w[c.name] ?? null) !== (waiting.get(w.email_hash)?.[c.name] ?? null))).map((w) => insert(back, 'waitlist', w)), ...all('waitlist').filter((w) => !waits.has(w.email_hash)).map((w) => `DELETE FROM waitlist WHERE email_hash=${lit(w.email_hash)};`)],
    'ログイン': ['sessions', 'login_codes'].filter((t) => all(t).length).map((t) => `DELETE FROM ${t};`),
    '送る前のお知らせ': applied ? [] : ['mail_queue', 'news_queue'].filter((n) => tables(back).some((t) => t.name === n) && all(n).length).map((n) => `DELETE FROM ${n};`), // もう送ったものや、終わったことの知らせが混ざる
    // 止めた理由は、まだ届いていない。送り終わったあとで写し直さないように、最初の1回だけにする
    'まだ送れていない停止のお知らせ': applied || ![now, back].every((db) => tables(db).some((t) => t.name === 'mail_queue')) ? [] : rows(now, 'SELECT * FROM mail_queue').filter((m) => m.kind === 'stop' && known.has(m.user_id) && was({ id: m.user_id })?.status === 'suspended').map((m) => insert(back, 'mail_queue', m)),
    '退会か停止になった人の年齢確認': quiet.map((a) => `UPDATE age_checks SET status='expired', file_key=NULL, doc_type='' WHERE id=${lit(a.id)}; UPDATE users SET age_status='none' WHERE id=${lit(a.user_id)} AND age_status='pending';`),
    '画像がない写真': lost(photos).map((x) => `DELETE FROM photos WHERE file_key=${lit(x.file_key)};`),
    '画像がない年齢確認': lost(checks).map((x) => `UPDATE age_checks SET submitted_at=0 WHERE id=${lit(x.id)};`), // 72時間たったものと同じに扱われ、送り直してもらう
    'どこからも使われない画像': [...have].filter((k) => !used.has(k)).map((k) => `INSERT OR REPLACE INTO file_drafts (k,at) VALUES (${lit(k)},0);`), // 定期の片付けが消す
  };
  for (const [name, list] of Object.entries(groups)) { console.error(`${name} ${list.length}`); if (list.length) console.log([`-- ${name}`, ...list.flat()].join('\n')); }
  // 途中までしか当たらなかったときに付かないよう、最後に書く。30日たつと定期の片付けが消す
  if (!applied && Object.values(groups).some((list) => list.length)) console.log(`-- 当て直した印(消さない)\nINSERT INTO rate_limits (k,n,expires_at) VALUES (${lit(mark)},1,MAX(unixepoch()*1000,${last(now)})+30*86400000);`);
}

if (command === 'count' && files.length === 2) count(...files.map(open));
else if (command === 'pack' && files.length === 1) pack(open(files[0]));
else if (command === 'fix' && files.length === 3) fix(open(files[0]), open(files[1]), new Set(JSON.parse(readFileSync(files[2], 'utf8')).map((x) => x.name)), markOf(files[0]), markOf(files[1]));
else { console.error('使い方は docs/backup.md を見てください'); process.exitCode = 2; }
