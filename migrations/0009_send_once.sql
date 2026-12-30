-- 同じ送信が2回届いても、1通だけ残すための印。画面ごとの番号と本文から作る照合用の値で、会話と一緒に消える
ALTER TABLE messages ADD COLUMN once TEXT;
CREATE UNIQUE INDEX messages_once ON messages (match_id, once) WHERE once IS NOT NULL;
