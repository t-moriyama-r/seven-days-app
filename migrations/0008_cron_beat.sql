-- 定期処理が、最後に最後まで動いた時刻。1行だけを書きかえる。行がなければ、まだ一度も終わっていない
CREATE TABLE cron_beat (id INTEGER PRIMARY KEY CHECK (id=1), at INTEGER NOT NULL);
-- 片付けが、その画像を消せなかった回数。続けて消せないときに気づくために数える
ALTER TABLE file_drafts ADD COLUMN misses INTEGER NOT NULL DEFAULT 0;
