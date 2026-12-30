-- マッチと新しいメッセージのお知らせ。1人に、種類ごとに1行だけ。送るか、本人がチャットの一覧を見たら消す。相手も文面も書かず、送るときに、いまの様子から文を作る
CREATE TABLE news_queue (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('match','talk')),
  id TEXT NOT NULL,                    -- メール会社にも渡し、同じお知らせが2回届くのを防ぐ
  since INTEGER NOT NULL,              -- 知らせることが起きた時刻
  next_at INTEGER NOT NULL,            -- 次に試す時刻。送り始める前に先へ延ばすので、送っている途中の印にもなる
  until INTEGER NOT NULL,              -- この時刻を過ぎたら、送らずに消す
  tries INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, kind)
) WITHOUT ROWID;
ALTER TABLE users ADD COLUMN news INTEGER NOT NULL DEFAULT 1;     -- マッチと新しいメッセージを、メールで知らせるか。本人がマイページで決める
ALTER TABLE users ADD COLUMN news_at INTEGER NOT NULL DEFAULT 0;  -- 最後に新しいメッセージを知らせた時刻。1日1回までにするために使う
