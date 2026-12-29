-- お知らせのメールの控え。送ったら消し、送れなければ間をあけてやり直す。長くても24時間で消す。宛先は書かず、送るときに users から読む
CREATE TABLE mail_queue (
  id TEXT PRIMARY KEY,                 -- メール会社にも渡し、同じお知らせが2回届くのを防ぐ
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,     -- NULL なら運営あて
  match_id TEXT REFERENCES matches(id) ON DELETE CASCADE,  -- あれば、そのマッチの時計が動いている間だけ送る
  kind TEXT CHECK (kind IN ('age')),   -- 年齢確認のお知らせの印。新しい結果が出たら、古いものを消す
  body_enc TEXT NOT NULL,              -- 題と文面(暗号化)
  tries INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,            -- 次に試す時刻。送り始める前に先へ延ばすので、送っている途中の印にもなる
  created_at INTEGER NOT NULL
);
CREATE INDEX mail_queue_next ON mail_queue (next_at);
