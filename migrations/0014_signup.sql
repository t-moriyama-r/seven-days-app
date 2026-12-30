-- 新しい登録を受け付けているか。運営が画面から切り替える。1行だけを書きかえる
CREATE TABLE signup (id INTEGER PRIMARY KEY CHECK (id=1), stopped INTEGER NOT NULL CHECK (stopped IN (0,1)), at INTEGER NOT NULL); -- at は最後に切り替えた時刻。まだなければ 0
INSERT INTO signup (id,stopped,at) VALUES (1,0,0);
