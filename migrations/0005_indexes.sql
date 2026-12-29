-- 会員が増えても、読む行を増やさないための索引。索引は書き込みを重くするので、期限の索引は、期限が入っている行だけを持つ

-- さがす: 新しい人から順にたどり、見つかったところで止まる。運営の「はじめ」の人数も、これで数える
CREATE INDEX users_search ON users (gender, created_at DESC, id) WHERE status='active' AND age_status='approved';

-- 5分ごとの定期処理: 期限が来た行だけを読む
CREATE INDEX matches_warn ON matches (warned_at, expires_at) WHERE ended_at IS NULL AND warned_at IS NULL;
CREATE INDEX matches_ended ON matches (ended_at) WHERE ended_at IS NOT NULL;
CREATE INDEX users_left ON users (left_at) WHERE left_at IS NOT NULL;
CREATE INDEX users_suspended ON users (suspended_at) WHERE suspended_at IS NOT NULL;
CREATE INDEX users_unfinished ON users (seen_at) WHERE status='active' AND age_status IN ('none','rejected');
CREATE INDEX pairs_a_until ON pairs (a_until) WHERE a_until IS NOT NULL;
CREATE INDEX pairs_b_until ON pairs (b_until) WHERE b_until IS NOT NULL;
CREATE INDEX blocks_from_until ON blocks (from_until) WHERE from_until IS NOT NULL;
CREATE INDEX blocks_to_until ON blocks (to_until) WHERE to_until IS NOT NULL;
CREATE INDEX banned_until ON banned (until);
CREATE INDEX sessions_expires ON sessions (expires_at);
CREATE INDEX rate_limits_expires ON rate_limits (expires_at);
CREATE INDEX audit_log_at ON audit_log (at);
CREATE INDEX reports_closed ON reports (status, closed_at);

-- 運営の画面: 待っているものだけを読む
CREATE INDEX photos_open ON photos (created_at) WHERE status='pending';
CREATE INDEX reports_list ON reports (status, created_at);

-- 登録と退会: 本人の行だけを読む
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX age_checks_user ON age_checks (user_id);
CREATE INDEX passes_to ON passes (to_id);
CREATE INDEX pairs_b ON pairs (b_key);
CREATE INDEX blocks_to ON blocks (to_key);
