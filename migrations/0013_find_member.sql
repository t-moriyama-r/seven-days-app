-- 運営が、通報がなくても会員を探して止めるための索引
-- ニックネームの始まりで探す。同じ名前が何人いても、出す分だけを読む
CREATE INDEX profiles_nickname ON profiles (nickname COLLATE NOCASE, user_id);
-- 探して止めたときの理由を、止めている会員の画面に出す。ほかの記録は入れないので、書く行は増えない
CREATE INDEX audit_log_found ON audit_log (target, at) WHERE action='member_stop';
