-- 定期処理が、最後に最後まで動いた時刻。1行だけを書きかえる。行がなければ、まだ一度も終わっていない
CREATE TABLE cron_beat (id INTEGER PRIMARY KEY CHECK (id=1), at INTEGER NOT NULL);
