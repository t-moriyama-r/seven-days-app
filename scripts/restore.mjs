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
/** 当て直したあとに片付けを動かし、もう一度これを動かす。すべて0件になったら終わり */
function fix(now, back, have) {
  const by = (db, t, k = 'id') => new Map(rows(db, `SELECT * FROM ${t}`).map((r) => [r[k], r])), all = (t) => rows(back, `SELECT * FROM ${t}`);
  const users = by(now, 'users'), matches = by(now, 'matches'), waits = by(now, 'waitlist', 'email_hash'), reports = by(back, 'reports'), known = by(back, 'users');
  const was = (r) => users.get(r.id), sameMatch = (test) => all('matches').map((m) => [m, matches.get(m.id)]).filter(([m, x]) => x && m.ended_at === null && test(m, x));
  const missing = (t, ok = () => true) => { const pk = columns(back, t).filter((c) => c.pk).map((c) => c.name), seen = new Set(all(t).map((r) => same(pk, r))); return rows(now, `SELECT * FROM ${t}`).filter((r) => !seen.has(same(pk, r)) && ok(r)).map((r) => insert(back, t, r)); };
  // 控えのあとに登録した人とのマッチは戻せない。まだ続いていた2人は、登録し直したときに、また会えるようにしておく
  const both = (m) => known.has(m.a_id) && known.has(m.b_id), again = new Set([...matches.values()].filter((m) => m.ended_at === null && !both(m)).map((m) => [was({ id: m.a_id }).person_key, was({ id: m.b_id }).person_key].sort().join()));
  const images = [...all('photos'), ...all('age_checks').filter((a) => a.file_key)], used = new Set(images.map((x) => x.file_key)), lost = (t) => all(t).filter((x) => x.file_key && !have.has(x.file_key));
  const groups = {
    // 止めてから90日たった人と同じ扱いにすると、定期の片付けが、退会のときと同じように情報と画像を消す。基本の情報の前に行ごと消えた人は、首都圏の外で待つことにした人
    '退会した人': all('users').filter((u) => (was(u) ? was(u).status === 'left' : u.gender === null) && u.status !== 'left').map((u) => `UPDATE users SET status='suspended', suspended_at=0 WHERE id=${lit(u.id)};`),
    '退会した時刻': all('users').filter((u) => u.status === 'left' && was(u)?.status === 'left' && was(u).left_at !== u.left_at).map((u) => `UPDATE users SET left_at=${was(u).left_at} WHERE id=${lit(u.id)};`),
    '運営が止めた人': all('users').filter((u) => was(u)?.status === 'suspended' && u.status === 'active').map((u) => `UPDATE users SET status='suspended', suspended_at=${was(u).suspended_at} WHERE id=${lit(u.id)};`),
    '途中で終わったマッチ': sameMatch((_, x) => x.ended_at !== null && x.end_reason !== 'expired').map(([m, x]) => `UPDATE matches SET ended_at=${x.ended_at}, end_reason=${lit(x.end_reason)} WHERE id=${lit(m.id)};`),
    '2人とも「会った」を押したマッチ': sameMatch((m, x) => x.kept_at !== null && x.ended_at === null && m.kept_at === null).map(([m, x]) => `UPDATE matches SET a_met_at=${x.a_met_at}, b_met_at=${x.b_met_at}, kept_at=${x.kept_at}, expires_at=NULL WHERE id=${lit(m.id)};`),
    '控えのあとのマッチ': missing('matches', both), // 会話は戻らないが、残り時間は続く
    '登録を断る人': missing('banned'), 'ブロック': missing('blocks'), '一度マッチした2人': missing('pairs', (r) => !again.has(`${r.a_key},${r.b_key}`)), '運営の記録': missing('audit_log'),
    // 控えのあとに登録した人の行はないので、だれのことかは照合用の値だけで持つ
    '通報': rows(now, 'SELECT * FROM reports').filter((r) => reports.get(r.id)?.status !== r.status).map((r) => insert(back, 'reports', { ...r, reporter_id: known.has(r.reporter_id) ? r.reporter_id : null, target_id: known.has(r.target_id) ? r.target_id : null })),
    '首都圏の外で待つ人': [...missing('waitlist'), ...all('waitlist').filter((w) => !waits.has(w.email_hash)).map((w) => `DELETE FROM waitlist WHERE email_hash=${lit(w.email_hash)};`)],
    'ログイン': ['sessions', 'login_codes'].filter((t) => all(t).length).map((t) => `DELETE FROM ${t};`),
    '画像がない写真': lost('photos').map((x) => `DELETE FROM photos WHERE file_key=${lit(x.file_key)};`),
    '画像がない年齢確認': lost('age_checks').map((x) => `UPDATE age_checks SET submitted_at=0 WHERE id=${lit(x.id)};`), // 72時間たったものと同じに扱われ、送り直してもらう
    'どこからも使われない画像': [...have].filter((k) => !used.has(k)).map((k) => `INSERT OR REPLACE INTO file_drafts (k,at) VALUES (${lit(k)},0);`), // 定期の片付けが消す
  };
  for (const [name, list] of Object.entries(groups)) { console.error(`${name} ${list.length}`); if (list.length) console.log([`-- ${name}`, ...list.flat()].join('\n')); }
}

if (command === 'count' && files.length === 2) count(...files.map(open));
else if (command === 'pack' && files.length === 1) pack(open(files[0]));
else if (command === 'fix' && files.length === 3) fix(open(files[0]), open(files[1]), new Set(JSON.parse(readFileSync(files[2], 'utf8')).map((x) => x.name)));
else { console.error('使い方は docs/backup.md を見てください'); process.exitCode = 2; }
