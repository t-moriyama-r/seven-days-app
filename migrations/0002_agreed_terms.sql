-- 同意した規約の番号。src/core/terms.ts の番号より小さい人には、次に開いたときに同意し直してもらう。同意した時刻は agreed_at
ALTER TABLE users ADD COLUMN agreed_terms INTEGER NOT NULL DEFAULT 0;
