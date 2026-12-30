import { all, one } from './db.ts';
import type { Deps } from './deps.ts';
import { FROM } from './people.ts';
// 運営が、通報がなくても会員を探す。会話、書類、メールアドレスは読み出さない
export interface Found {
  id: string; person_key: string; status: 'active' | 'suspended' | 'left'; age_status: string; minor_at: number | null; area: string | null; created_at: number;
  nickname: string | null; job: string | null; about: string | null; photo: 'pending' | 'approved' | 'rejected' | null; n: number; open: number; banned: number;
}
/** 通報は、登録し直しても変わらない照合用の値で数える */
const FOUND = `SELECT u.id, u.person_key, u.status, u.age_status, u.minor_at, u.area, u.created_at, p.nickname, p.job, p.about, (SELECT f.status FROM photos f WHERE f.user_id=u.id) AS photo,
  (SELECT COUNT(*) FROM reports r WHERE r.target_key=u.person_key) AS n, (SELECT COUNT(*) FROM reports r WHERE r.target_key=u.person_key AND r.status='open') AS open, EXISTS (SELECT 1 FROM banned b WHERE b.person_key=u.person_key) AS banned`;
/** ニックネームの始まりが同じ人。英字の大文字と小文字は区別しない。索引 profiles_nickname の順に、出す分だけを読む */
export const findByName = (d: Deps, name: string, limit: number, from: number) => all<Found>(d, `${FOUND} FROM (SELECT user_id FROM profiles WHERE nickname COLLATE NOCASE>=?1 AND nickname COLLATE NOCASE<?2 ORDER BY nickname COLLATE NOCASE, user_id LIMIT ?3 OFFSET ?4) x
  CROSS JOIN users u ON u.id=x.user_id CROSS JOIN profiles p ON p.user_id=u.id ORDER BY p.nickname COLLATE NOCASE, u.id`, name, name + '\u{10ffff}', limit, from);
/** そのアドレスで、いま登録している人。アドレスは照合用の値にして比べる */
export const findByEmail = async (d: Deps, email: string) => all<Found>(d, `${FOUND} ${FROM} WHERE u.email_hash=?`, await d.keys.hash('email', email));
/** 会員1人。退会して登録し直していれば、いまの登録を返す */
export const foundMember = (d: Deps, id: string) => one<Found>(d, `${FOUND} ${FROM} WHERE u.person_key=(SELECT person_key FROM users WHERE id=?1) ORDER BY u.status='left', u.id<>?1 LIMIT 1`, id);
