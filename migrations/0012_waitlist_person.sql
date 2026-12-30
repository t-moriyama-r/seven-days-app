-- 待っている人にも、同じ人を見分ける値を持たせる。利用を止めたときに、待っている情報も一緒に消すため
-- 前からある行は、だれのものかを計算できない。まだ公開しておらず、本物の人はいないので、行ごと作り直す
DROP TABLE waitlist;
CREATE TABLE waitlist (
  email_hash TEXT PRIMARY KEY,
  person_key TEXT NOT NULL,            -- users と同じ、照合用の値
  email_enc TEXT NOT NULL, area TEXT NOT NULL, created_at INTEGER NOT NULL,
  notice_id TEXT, first_at INTEGER, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER -- 0007 と同じ
);
CREATE INDEX waitlist_person ON waitlist (person_key);
CREATE INDEX waitlist_next ON waitlist (next_at) WHERE next_at IS NOT NULL;
CREATE INDEX waitlist_stuck ON waitlist (notice_id) WHERE next_at IS NULL AND notice_id IS NOT NULL;
