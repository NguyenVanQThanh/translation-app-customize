-- createdAt: 2026-12-15 | createdBy: Antigravity | updatedAt: 2026-12-15 | updatedBy: Antigravity
-- 0003_v1_fixes: deduplicate vocab + unique index, offline WordNet EN-EN table + seed, default settings.

-- 1. Deduplicate vocab rows by case-insensitive headword before creating unique index.
DELETE FROM vocab a
USING vocab b
WHERE a.id > b.id
  AND lower(a.headword) = lower(b.headword);

CREATE UNIQUE INDEX IF NOT EXISTS idx_vocab_headword_lower ON vocab (lower(headword));

-- 2. Offline WordNet-style EN-EN dictionary table (separate from user's personal vocab study list).
CREATE TABLE IF NOT EXISTS wordnet_entries (
    id            SERIAL PRIMARY KEY,
    headword      TEXT NOT NULL,
    lemma         TEXT NOT NULL,
    pos           TEXT NOT NULL,
    pronunciation TEXT,
    definition_en TEXT NOT NULL,
    synonyms      TEXT,
    antonyms      TEXT,
    example_en    TEXT,
    UNIQUE (headword, pos)
);
CREATE INDEX IF NOT EXISTS idx_wordnet_headword_lower ON wordnet_entries (lower(headword));
CREATE INDEX IF NOT EXISTS idx_wordnet_fts ON wordnet_entries
    USING gin(to_tsvector('english', coalesce(headword,'') || ' ' || coalesce(definition_en,'') || ' ' || coalesce(synonyms,'')));

INSERT INTO wordnet_entries (headword, lemma, pos, pronunciation, definition_en, synonyms, antonyms, example_en) VALUES
  ('order', 'order', 'verb', '/ˈɔːdə(r)/', 'To ask for food, drinks, or goods to be supplied.', 'request, command, book', 'cancel', 'I would like to order a coffee.'),
  ('bill', 'bill', 'noun', '/bɪl/', 'A printed or written statement of the money owed for goods or services.', 'invoice, check, tab', NULL, 'Could we have the bill, please?'),
  ('delicious', 'delicious', 'adjective', '/dɪˈlɪʃəs/', 'Highly pleasant to the taste.', 'tasty, savory, delectable', 'bland, unpalatable', 'The soup was delicious.'),
  ('flight', 'flight', 'noun', '/flaɪt/', 'The action or process of flying through the air; a journey made by air.', 'voyage, trip, aviation', NULL, 'Our flight departs at 9 a.m.'),
  ('luggage', 'luggage', 'noun', '/ˈlʌɡɪdʒ/', 'Suitcases or other bags in which to pack personal belongings for travelling.', 'baggage, suitcases, packs', NULL, 'How much luggage can I take?'),
  ('sustainable', 'sustainable', 'adjective', '/səˈsteɪnəbl/', 'Able to be maintained at a certain rate or level without depleting resources.', 'renewable, viable, eco-friendly', 'unsustainable', 'Cities need sustainable transport systems.'),
  ('mitigate', 'mitigate', 'verb', '/ˈmɪtɪɡeɪt/', 'To make less severe, serious, or painful.', 'alleviate, reduce, ease', 'aggravate, intensify', 'Green roofs help mitigate urban heat.'),
  ('ubiquitous', 'ubiquitous', 'adjective', '/juːˈbɪkwɪtəs/', 'Present, appearing, or found everywhere.', 'omnipresent, pervasive, universal', 'rare, scarce', 'Smartphones have become ubiquitous in daily life.'),
  ('pragmatic', 'pragmatic', 'adjective', '/præɡˈmætɪk/', 'Dealing with things sensibly and realistically in a practical way.', 'practical, realistic, sensible', 'idealistic, impractical', 'We took a pragmatic approach to the deadline.'),
  ('resilient', 'resilient', 'adjective', '/rɪˈzɪliənt/', 'Able to withstand or recover quickly from difficult conditions.', 'adaptable, tough, hardy', 'fragile, vulnerable', 'Local communities proved remarkably resilient.'),
  ('ambiguous', 'ambiguous', 'adjective', '/æmˈbɪɡjuəs/', 'Open to more than one interpretation; not having one obvious meaning.', 'unclear, vague, equivocal', 'clear, explicit', 'The policy wording was somewhat ambiguous.'),
  ('coherent', 'coherent', 'adjective', '/kəʊˈhɪərənt/', 'Logical and consistent; forming a unified whole.', 'logical, consistent, lucid', 'incoherent, disjointed', 'She presented a coherent argument in her essay.'),
  ('empirical', 'empirical', 'adjective', '/ɪmˈpɪrɪkl/', 'Based on observation or experience rather than theory or pure logic.', 'experimental, observed, factual', 'theoretical, hypothetical', 'There is strong empirical evidence for the trend.'),
  ('fluctuate', 'fluctuate', 'verb', '/ˈflʌktʃueɪt/', 'To rise and fall irregularly in number or amount.', 'vary, oscillate, shift', 'stabilize, plateau', 'Energy prices tend to fluctuate seasonally.'),
  ('inevitable', 'inevitable', 'adjective', '/ɪnˈevɪtəbl/', 'Certain to happen; unavoidable.', 'unavoidable, certain, inescapable', 'avoidable, preventable', 'Technological change is an inevitable part of growth.'),
  ('paradigm', 'paradigm', 'noun', '/ˈpærədaɪm/', 'A typical example, pattern, or model of something.', 'model, framework, archetype', NULL, 'Remote work created a new paradigm for offices.'),
  ('profound', 'profound', 'adjective', '/prəˈfaʊnd/', 'Very great or intense; having deep insight or understanding.', 'deep, intense, insightful', 'superficial, trivial', 'Reading had a profound impact on his vocabulary.'),
  ('subsequent', 'subsequent', 'adjective', '/ˈsʌbsɪkwənt/', 'Coming after something in time; following.', 'following, later, ensuing', 'previous, prior', 'Subsequent studies confirmed the initial findings.'),
  ('transient', 'transient', 'adjective', '/ˈtrænziənt/', 'Lasting only for a short time; impermanent.', 'temporary, brief, fleeting', 'permanent, enduring', 'The economic boost was only transient.'),
  ('viable', 'viable', 'adjective', '/ˈvaɪəbl/', 'Capable of working successfully; feasible.', 'feasible, workable, practical', 'unviable, impossible', 'Solar power is now a viable alternative.'),
  ('itinerary', 'itinerary', 'noun', '/aɪˈtɪnərəri/', 'A planned route or journey.', 'schedule, plan, route', NULL, 'Check the itinerary before leaving for the airport.'),
  ('accommodation', 'accommodation', 'noun', '/əˌkɒməˈdeɪʃn/', 'A room, group of rooms, or building in which someone may live or stay.', 'lodging, housing, quarters', NULL, 'We booked accommodation near the station.'),
  ('boarding', 'boarding', 'noun', '/ˈbɔːdɪŋ/', 'The process of getting onto a plane, ship, or train.', 'embarkation', 'disembarkation', 'Boarding begins thirty minutes before departure.'),
  ('reservation', 'reservation', 'noun', '/ˌrezəˈveɪʃn/', 'An arrangement whereby something, especially a seat or room, is booked in advance.', 'booking, appointment', 'cancellation', 'I have a dinner reservation for two.'),
  ('appetizer', 'appetizer', 'noun', '/ˈæpɪtaɪzə(r)/', 'A small dish of food or a drink taken before a meal to stimulate appetite.', 'starter, hors d''oeuvre', 'dessert', 'Would you like to order an appetizer first?'),
  ('translate', 'translate', 'verb', '/trænzˈleɪt/', 'To express the sense of words or text in another language.', 'interpret, render, convert', NULL, 'Can you translate this phrase into Vietnamese?'),
  ('vocabulary', 'vocabulary', 'noun', '/vəˈkæbjələri/', 'The body of words used in a particular language or known by an individual.', 'lexicon, terminology, words', NULL, 'Daily reading expands your active vocabulary.'),
  ('comprehension', 'comprehension', 'noun', '/ˌkɒmprɪˈhenʃn/', 'The ability to understand something.', 'understanding, grasp, mastery', 'misunderstanding', 'Listening comprehension improves with regular practice.'),
  ('fluency', 'fluency', 'noun', '/ˈfluːənsi/', 'The ability to speak or write a language easily and accurately.', 'proficiency, eloquence, ease', 'hesitation', 'Speaking daily builds conversational fluency.'),
  ('articulate', 'articulate', 'verb', '/ɑːˈtɪkjuleɪt/', 'To express an idea or feeling fluently and coherently.', 'express, voice, state', 'mumble', 'Try to articulate your opinion clearly.'),
  ('deteriorate', 'deteriorate', 'verb', '/dɪˈtɪəriəreɪt/', 'To become progressively worse.', 'worsen, decline, degrade', 'improve, recover', 'Air quality can deteriorate during winter.'),
  ('incentive', 'incentive', 'noun', '/ɪnˈsentɪv/', 'A thing that motivates or encourages someone to do something.', 'motivation, stimulus, inducement', 'deterrent', 'Tax breaks offer an incentive for clean energy.'),
  ('phenomenon', 'phenomenon', 'noun', '/fəˈnɒmɪnən/', 'A fact or situation that is observed to exist or happen.', 'occurrence, event, marvel', NULL, 'Urbanization is a global phenomenon.'),
  ('scrutinize', 'scrutinize', 'verb', '/ˈskruːtɪnaɪz/', 'To examine or inspect closely and thoroughly.', 'examine, inspect, analyze', 'glance, overlook', 'Reviewers scrutinize every claim in the paper.'),
  ('collaborate', 'collaborate', 'verb', '/kəˈlæbəreɪt/', 'To work jointly on an activity or project.', 'cooperate, team up, partner', 'compete', 'Engineers collaborate across time zones.')
ON CONFLICT (headword, pos) DO NOTHING;

-- 3. Default application settings.
INSERT INTO settings (key, value) VALUES
  ('chat_mode', '"mistral"'),
  ('mistral_model', '"mistral-small-latest"'),
  ('ollama_base_url', '"http://127.0.0.1:11434"'),
  ('ollama_model', '"llama3.2"'),
  ('libretranslate_url', '"http://127.0.0.1:5000"'),
  ('popup_hotkey', '"ctrl+shift+d"')
ON CONFLICT (key) DO NOTHING;
