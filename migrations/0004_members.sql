ALTER TABLE users ADD COLUMN minor_at INTEGER;   -- 18歳未満と分かって止めた時刻。この印がある人の停止は解けない
ALTER TABLE audit_log ADD COLUMN note TEXT;      -- 停止を解いた理由。会員の情報は書かない
