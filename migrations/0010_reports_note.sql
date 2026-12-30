-- 通報に付ける、運営だけのメモ(暗号化)。通報の行にあるので、通報が消えるときに一緒に消える
ALTER TABLE reports ADD COLUMN note_enc TEXT;
ALTER TABLE reports ADD COLUMN note_at INTEGER; -- 最後に書いた時刻。ほかの人が先に書きかえていないかを見るためにも使う
-- 同じ人への通報を数える
CREATE INDEX reports_target ON reports (target_key, status);
