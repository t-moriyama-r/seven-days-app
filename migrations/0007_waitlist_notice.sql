-- 待っている人に、地域が開いたことを知らせるための列。送れたら行ごと消し、送れない間は残す
ALTER TABLE waitlist ADD COLUMN notice_id TEXT;   -- メール会社に渡す番号。同じ人に2回届くのを防ぐ
ALTER TABLE waitlist ADD COLUMN first_at INTEGER; -- その番号で最初に送ろうとした時刻。メール会社が番号を覚えている24時間だけ、同じ番号でやり直す
ALTER TABLE waitlist ADD COLUMN tries INTEGER NOT NULL DEFAULT 0; -- 運営が始めてから試した回数。始め直すと0に戻り、1回は試すまで止めない
ALTER TABLE waitlist ADD COLUMN next_at INTEGER;  -- 次に試す時刻。NULL なら、まだ始めていないか、送れずに止まっている
CREATE INDEX waitlist_next ON waitlist (next_at) WHERE next_at IS NOT NULL;
CREATE INDEX waitlist_stuck ON waitlist (notice_id) WHERE next_at IS NULL AND notice_id IS NOT NULL;
