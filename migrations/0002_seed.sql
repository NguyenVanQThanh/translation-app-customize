-- createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
-- 0002_seed: starter mindmap topics, sample vocab (WordNet-style EN-EN + VI), sample exercises & one IELTS listening test.

-- Root topics first (children reference parents by name to satisfy the FK).
INSERT INTO topics (name, parent_id, icon, color, sort_order) VALUES
  ('IELTS Preparation', NULL, '🎯', '#4f8cff', 1),
  ('Daily Conversation', NULL, '💬', '#22b573', 2),
  ('Travel', NULL, '✈️', '#f2a33c', 3)
ON CONFLICT DO NOTHING;

INSERT INTO topics (name, parent_id, icon, color, sort_order) VALUES
  ('Reading', (SELECT id FROM topics WHERE name = 'IELTS Preparation'), '📖', '#4f8cff', 1),
  ('Listening', (SELECT id FROM topics WHERE name = 'IELTS Preparation'), '🎧', '#4f8cff', 2),
  ('At the restaurant', (SELECT id FROM topics WHERE name = 'Daily Conversation'), '🍽️', '#22b573', 1),
  ('At the airport', (SELECT id FROM topics WHERE name = 'Travel'), '🛫', '#f2a33c', 1)
ON CONFLICT DO NOTHING;

INSERT INTO topic_links (from_topic, to_topic, relation)
SELECT r.id, l.id, 'practiced together'
FROM topics r, topics l
WHERE r.name = 'Reading' AND l.name = 'Listening'
ON CONFLICT DO NOTHING;
INSERT INTO topic_links (from_topic, to_topic, relation)
SELECT c.id, p.id, 'context'
FROM topics c JOIN topics p ON p.name = CASE c.name WHEN 'At the restaurant' THEN 'Daily Conversation' ELSE 'Travel' END
WHERE c.name IN ('At the restaurant', 'At the airport')
ON CONFLICT DO NOTHING;

INSERT INTO vocab (headword, lemma, pos, pronunciation, definition_en, translation_vi, example_en, example_vi) VALUES
  ('order', 'order', 'verb', '/ˈɔːdə(r)/', 'to ask for food or drink in a restaurant', 'đặt (món)', 'I would like to order a pizza.', 'Tôi muốn đặt một cái pizza.'),
  ('bill', 'bill', 'noun', '/bɪl/', 'a piece of paper that shows how much you must pay', 'hóa đơn', 'Could we have the bill, please?', 'Làm ơn cho xin hóa đơn được không?'),
  ('delicious', 'delicious', 'adjective', '/dɪˈlɪʃəs/', 'very tasty', 'ngon', 'The soup was delicious.', 'Món súp rất ngon.'),
  ('flight', 'flight', 'noun', '/flaɪt/', 'a journey by air', 'chuyến bay', 'Our flight departs at 9 a.m.', 'Chuyến bay của chúng tôi khởi hành lúc 9 giờ sáng.'),
  ('luggage', 'luggage', 'noun', '/ˈlʌɡɪdʒ/', 'bags you carry when travelling', 'hành lý', 'How much luggage can I take?', 'Tôi được mang bao nhiêu hành lý?')
ON CONFLICT DO NOTHING;

INSERT INTO vocab_topics (vocab_id, topic_id)
SELECT v.id, t.id FROM vocab v, topics t
WHERE (v.headword IN ('order','bill','delicious') AND t.name = 'At the restaurant')
   OR (v.headword IN ('flight','luggage') AND t.name = 'At the airport');

-- Sample exercises (one per type); topic referenced by name.
INSERT INTO exercises (topic_id, type, title, payload)
SELECT t.id, 'fill_full_word', 'Restaurant: fill the full word', '{"prompt":"I would like to _____ a pizza.","answer":"order","hint":"verb: ask for food"}'
FROM topics t WHERE t.name = 'At the restaurant';
INSERT INTO exercises (topic_id, type, title, payload)
SELECT t.id, 'fill_blank', 'Restaurant: fill in the blank', '{"sentence":"Could we have the _____, please?","answer":"bill","options":["bill","menu","table"]}'
FROM topics t WHERE t.name = 'At the restaurant';
INSERT INTO exercises (topic_id, type, title, payload)
SELECT t.id, 'translate_sentence', 'Translate to Vietnamese', '{"sentence":"The soup was delicious.","answer":"Món súp rất ngon."}'
FROM topics t WHERE t.name = 'Daily Conversation';
INSERT INTO exercises (topic_id, type, title, payload)
SELECT t.id, 'ai_conversation', 'AI conversation: ordering food', '{"scenario":"Practice ordering food at a restaurant in English"}'
FROM topics t WHERE t.name = 'IELTS Preparation';
INSERT INTO exercises (topic_id, type, title, payload)
SELECT t.id, 'ielts_reading', 'IELTS Reading sample (self-written)', '{"passages":["The Industrial Revolution began in Britain in the late 18th century..."],"questions":[{"q":"Where did the Industrial Revolution begin?","a":"Britain"}]}'
FROM topics t WHERE t.name = 'Reading';
INSERT INTO exercises (topic_id, type, title, payload)
SELECT t.id, 'ielts_listening', 'IELTS Listening sample part 1 (self-written)', '{"audio_url":null,"parts":[{"part":1,"transcript":"A: Good morning, can I help you? B: Yes, I would like to book a table for two.","questions":[{"q":"How many people?","a":"2"}]}]}'
FROM topics t WHERE t.name = 'Listening';

-- One self-written IELTS listening test (format-accurate, no copyrighted content)
INSERT INTO ielts_tests (skill, title, audio_url, parts, duration_min) VALUES
  ('listening', 'IELTS Listening Practice Test 1 (self-written)', NULL,
   '[{"part":1,"title":"A conversation at a travel agency","transcript":"A: Hello, how can I help you? B: I want to book a flight to Hanoi.","questions":[{"type":"short_answer","q":"Where does the customer want to fly?","answer":"Hanoi"}]}]',
   30),
  ('reading', 'IELTS Reading Practice Passage 1 (self-written)', NULL,
   '[{"part":1,"passage":"Tourism has grown rapidly in many countries. While it brings jobs and income, it can also damage local cultures and environments if not managed well.","questions":[{"type":"true_false_not_given","q":"Tourism always benefits local cultures.","answer":"FALSE"}]}]',
   60);
