import { one, st } from './db.ts';
import type { Deps } from './deps.ts';
// 新しい登録を受け付けるかの切り替え。いまいる会員と、登録の途中の人(一度でもログインした人)には関わらない
export const CLOSED = 'いまは、新しい登録を受け付けていません。';
/** lost は、設定を読めなかったか。at は最後に切り替えた時刻で、まだなければ 0 */
export interface Signup { stopped: boolean; at: number; lost: boolean }
/** 1行だけを読む。読めないときは受け付ける。ふだんは受け付けているもので、設定だけがこわれたときに、だれも登録できなくなるのを防ぐ。そのことは運営の画面に赤く出す */
export async function signup(d: Deps): Promise<Signup> {
  try { const r = (await one<{ stopped: number; at: number }>(d, 'SELECT stopped, at FROM signup'))!; return { stopped: r.stopped === 1, at: r.at, lost: false }; } catch { console.error('signup setting failed'); return { stopped: false, at: 0, lost: true }; }
}
/** 運営の「はじめ」に出す文。受け付けていれば null */
export const signupText = (s: Signup) => (s.lost ? '新しい登録を止める設定を読めません。止めていても、登録を受け付けています。「新しい登録」の画面で、もう一度選んでください。' : s.stopped ? '新しい登録を止めています。' : null);
/** 切り替える。記録も同じまとまりで書く。もうそうなっているときは何もしない。設定の行がなくなっていれば作り直す。返す値は、切り替えたか */
export async function setSignup(d: Deps, stopped: boolean, actor: string): Promise<boolean> {
  const due = 'NOT EXISTS (SELECT 1 FROM signup WHERE stopped=?1)', on = Number(stopped);
  return (await d.db.batch([st(d, `INSERT INTO audit_log (actor,action,at) SELECT ?3,?4,?2 WHERE ${due}`, on, d.now(), actor, stopped ? 'signup_stop' : 'signup_start'), st(d, `INSERT OR REPLACE INTO signup (id,stopped,at) SELECT 1,?1,?2 WHERE ${due}`, on, d.now())]))[1]!.meta.changes > 0;
}
