-- お知らせの控えに、停止のお知らせの印を足す。印がある控えだけは、止めた人にも送る。列の決まりはあとから変えられないので、同じ名前で作り直して写す
ALTER TABLE mail_queue RENAME COLUMN kind TO old_kind;
ALTER TABLE mail_queue ADD COLUMN kind TEXT CHECK (kind IN ('age','stop')); -- age: 新しい結果が出たら、古いものを消す。stop: 止まっている間だけ送る
UPDATE mail_queue SET kind=old_kind;
ALTER TABLE mail_queue DROP COLUMN old_kind;
