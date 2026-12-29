import { DAY, HOUR } from '../core/config.ts';
// 7日で消える決まり。時間はすべてここにある
export const MATCH_MS = 7 * DAY;
export const WARN_MS = 24 * HOUR;
/** 消えた会話を、通報のために裏側に残す長さ */
export const KEEP_MS = 30 * DAY;

/** SQL: まだ生きているマッチ。ちょうど期限の時刻には、もう消えている */
export const alive = (now: string) => `m.ended_at IS NULL AND (m.expires_at IS NULL OR m.expires_at>${now})`;
/** SQL: 終わった時刻。定期処理が動く前でも、期限を過ぎていれば終わりとして扱う */
export const endedAt = (now: string) => `COALESCE(m.ended_at, CASE WHEN m.expires_at<=${now} THEN m.expires_at END)`;

export function leftLabel(ms: number): string {
  if (ms <= 0) return '終わり';
  const min = Math.ceil(ms / 60000), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return d ? `${d}日${h % 24 ? `と${h % 24}時間` : ''}` : h ? `${h}時間` : `${min}分`;
}
export const leftShort = (ms: number) => (ms >= DAY ? `${Math.floor(ms / DAY)}日` : leftLabel(ms));
export const leftPercent = (ms: number) => Math.max(0, Math.min(100, (ms / MATCH_MS) * 100));
