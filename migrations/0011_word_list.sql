-- 送る前に止める言葉のうち、運営が画面から足した分。1通送るたびに読むので、何個あっても1行で済むように、まとめて持つ
CREATE TABLE word_list (id INTEGER PRIMARY KEY CHECK (id=1), list TEXT NOT NULL); -- [[文字をそろえた言葉, 種類, 足した時刻], ...]
INSERT INTO word_list (id,list) VALUES (1,'[]');
