// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! Autobot — isolated end-to-end verification driver per phase (plan §8.2).
//!
//! By default, creates a disposable `translation_app_test` database on the same Postgres server,
//! runs migrations + all requested phases (M1..M7 or `all`), and drops `translation_app_test`
//! before exiting so the live user database (`translation_app`) is never polluted.
//!
//! Usage: cargo run -p autobot -- --phase M1..M7|all [--json] [--allow-live-db]

use anyhow::Context;
use app_core::chat::{ChatMessage, ChatProvider, StubProvider};
use app_core::db;
use app_core::exercise_config;
use app_core::models::{Difficulty, EndedReason, NewVocab};
use app_core::scheduler;
use app_core::session;
use app_core::translate::{HybridProvider, MockProvider, TranslationProvider};
use app_core::vocab_progress;
use clap::Parser;
use futures_util::StreamExt;
use sqlx::PgPool;

#[derive(Parser)]
struct Args {
    #[arg(long)]
    phase: String,
    #[arg(long)]
    json: bool,
    #[arg(long)]
    allow_live_db: bool,
}

#[derive(serde::Serialize)]
struct PhaseResult {
    phase: String,
    cases: Vec<CaseResult>,
}

#[derive(serde::Serialize)]
struct CaseResult {
    name: String,
    ok: bool,
    detail: String,
}

async fn run_case<F, Fut>(cases: &mut Vec<CaseResult>, name: &str, f: F)
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = anyhow::Result<String>>,
{
    match f().await {
        Ok(detail) => cases.push(CaseResult { name: name.into(), ok: true, detail }),
        Err(e) => cases.push(CaseResult { name: name.into(), ok: false, detail: format!("{e:#}") }),
    }
}

fn replace_db_in_url(url: &str, new_db: &str) -> anyhow::Result<String> {
    let (base, query) = match url.split_once('?') {
        Some((b, q)) => (b, Some(q)),
        None => (url, None),
    };
    let slash_idx = base.rfind('/').context("invalid DATABASE_URL")?;
    let mut out = format!("{}/{}", &base[..slash_idx], new_db);
    if let Some(q) = query {
        out.push('?');
        out.push_str(q);
    }
    Ok(out)
}

async fn run_phase(phase: &str, pool: &PgPool) -> anyhow::Result<Vec<CaseResult>> {
    let mut cases = Vec::new();
    match phase {
        "M1" => {
            run_case(&mut cases, "db.ping", || async {
                let _: (i32,) = sqlx::query_as("SELECT 1").fetch_one(pool).await?;
                Ok("SELECT 1 ok".into())
            })
            .await;
            run_case(&mut cases, "schema.tables", || async {
                let rows: Vec<(String,)> = sqlx::query_as(
                    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1",
                )
                .fetch_all(pool)
                .await?;
                let names: Vec<String> = rows.into_iter().map(|r| r.0).collect();
                anyhow::ensure!(names.iter().any(|n| n == "wordnet_entries"), "wordnet_entries missing");
                anyhow::ensure!(names.iter().any(|n| n == "vocab_progress"), "vocab_progress missing");
                Ok(names.join(","))
            })
            .await;
        }
        "M2" => {
            run_case(&mut cases, "translate.lookup_en_en", || async {
                let r = MockProvider.lookup_en_en("order").await?.context("no result")?;
                Ok(r.result_text)
            })
            .await;
            run_case(&mut cases, "translate.wordnet_db", || async {
                let hp = HybridProvider::new(pool.clone(), String::new(), false);
                let r1 = hp.lookup_en_en("ubiquitous").await?.context("ubiquitous missing in wordnet_entries")?;
                let r2 = hp.lookup_en_en("compatible").await?.context("compatible missing in wordnet_entries")?;
                Ok(format!(
                    "{} | {}",
                    r1.result_text.lines().next().unwrap_or(""),
                    r2.result_text.lines().next().unwrap_or("")
                ))
            })
            .await;
            run_case(&mut cases, "translate.en_vi", || async {
                let r = MockProvider.translate("hello", "en", "vi").await?;
                Ok(r.result_text)
            })
            .await;
            run_case(&mut cases, "vocab.add_and_search", || async {
                let id = db::add_vocab(
                    pool,
                    &NewVocab {
                        headword: format!("autobot-{}", std::process::id()),
                        lemma: None,
                        pos: None,
                        pronunciation: None,
                        definition_en: Some("test word".into()),
                        translation_vi: None,
                        example_en: None,
                        example_vi: None,
                        source: "manual".into(),
                        topic_ids: vec![],
                    },
                )
                .await?;
                let hits = db::search_vocab(pool, "autobot", None).await?;
                anyhow::ensure!(!hits.is_empty(), "inserted word not returned by search");
                Ok(format!("id={id} hits={}", hits.len()))
            })
            .await;
        }
        "M3" => {
            run_case(&mut cases, "dashboard.stats", || async {
                let s = db::dashboard_stats(pool).await?;
                anyhow::ensure!(s.daily_minutes_7d.len() == 7, "expected 7-day chart series");
                Ok(format!(
                    "vocab={} done={} pending={} usage_s={} ended={}",
                    s.vocab_count, s.exercises_done, s.exercises_pending, s.total_usage_sec, s.conversations_ended
                ))
            })
            .await;
            run_case(&mut cases, "app_session.record", || async {
                let id = db::record_app_session(pool, 42).await?;
                Ok(format!("app_session id={id}"))
            })
            .await;
        }
        "M4" => {
            run_case(&mut cases, "topics.list", || async {
                let t = db::list_topics(pool).await?;
                anyhow::ensure!(!t.is_empty(), "no topics seeded");
                Ok(format!("{} topics", t.len()))
            })
            .await;
            run_case(&mut cases, "topic_links.list", || async {
                let l = db::list_topic_links(pool).await?;
                Ok(format!("{} links", l.len()))
            })
            .await;
        }
        "M5" => {
            run_case(&mut cases, "exercises.list", || async {
                let e = db::list_exercises(pool, None).await?;
                anyhow::ensure!(!e.is_empty(), "no exercises seeded");
                Ok(format!("{} exercises (first level={})", e.len(), e[0].level))
            })
            .await;
            run_case(&mut cases, "attempt.record", || async {
                let ex = db::list_exercises(pool, None).await?;
                let id = db::record_attempt(pool, ex[0].id, 1, 1, serde_json::json!({"ok": true}), 12).await?;
                Ok(format!("attempt id={id}"))
            })
            .await;
            run_case(&mut cases, "ielts.list", || async {
                let t = db::list_ielts_tests(pool, None).await?;
                anyhow::ensure!(!t.is_empty(), "no ielts tests seeded");
                Ok(format!("{} ielts tests (band={:?})", t.len(), t[0].band_target))
            })
            .await;
        }
        "M6" => {
            let provider = StubProvider { model: "stub-1".into() };
            run_case(&mut cases, "session.start_with_missions", || async {
                let (_c, missions) =
                    session::start_session(pool, &provider, "text", Some(Difficulty::Hard), Some("IELTS")).await?;
                anyhow::ensure!(missions.len() == 5, "expected 5 missions for Hard, got {}", missions.len());
                db::set_mission_status(pool, missions[0].id, "achieved").await?;
                Ok(format!("{} missions proposed", missions.len()))
            })
            .await;
            run_case(&mut cases, "voice_command.ends_instantly", || async {
                anyhow::ensure!(session::is_voice_end_command("kết thúc"), "kết thúc not recognized");
                anyhow::ensure!(!session::is_voice_end_command("where is the bus stop"), "false positive on bus stop");
                Ok("voice command exact-match verified".into())
            })
            .await;
            run_case(&mut cases, "session.end_saves_review", || async {
                let (c, _m) = session::start_session(pool, &provider, "text", Some(Difficulty::Easy), None).await?;
                session::end_session(pool, &provider, c.id, EndedReason::VoiceCommand).await?;
                let reviews = db::list_reviews(pool).await?;
                let rev = reviews.iter().find(|r| r.conversation_id == c.id).context("review missing")?;
                anyhow::ensure!(
                    rev.summary.is_some() && rev.strengths.is_some() && rev.missions_result.is_some(),
                    "structured review fields missing"
                );
                Ok(format!("ended_reason=voice_command, review_id={}, reviews_total={}", rev.id, reviews.len()))
            })
            .await;
            run_case(&mut cases, "chat.stream_first_token", || async {
                let mut s = provider
                    .stream_chat(&[ChatMessage { role: "user".into(), content: "hi".into() }])
                    .await?;
                let first = s.next().await.transpose()?.context("empty stream")?;
                Ok(format!("first token: {first}"))
            })
            .await;
        }
        "M7" => {
            run_case(&mut cases, "exercise_config.bounds", || async {
                exercise_config::set_exercise_config(pool, "exercise.interval_hours", &serde_json::json!(6)).await?;
                anyhow::ensure!(
                    exercise_config::set_exercise_config(pool, "exercise.interval_hours", &serde_json::json!(99))
                        .await
                        .is_err(),
                    "expected out-of-bounds error"
                );
                let cfg = exercise_config::get_exercise_config(pool).await?;
                anyhow::ensure!(cfg.interval_hours == 6, "expected 6");
                Ok(format!("interval={} batch={} level={} band={}", cfg.interval_hours, cfg.batch_size, cfg.level, cfg.band_target))
            })
            .await;
            run_case(&mut cases, "vocab_progress.srs_transitions", || async {
                let v = db::search_vocab(pool, "", None).await?;
                let vid = v[0].id;
                let p1 = vocab_progress::record_answer(pool, vid, true).await?;
                let p2 = vocab_progress::record_answer(pool, vid, true).await?;
                let p3 = vocab_progress::record_answer(pool, vid, true).await?;
                anyhow::ensure!(p3.level >= 2, "expected L1->L2 promotion at 3 pts, got L{}", p3.level);
                Ok(format!("L{} ({}pts) -> L{} ({}pts) -> L{} ({}pts)", p1.level, p1.points, p2.level, p2.points, p3.level, p3.points))
            })
            .await;
            run_case(&mut cases, "scheduler.distinct_attempts", || async {
                let exs = db::list_exercises(pool, None).await?;
                let eid = exs[0].id;
                let (gid,): (i32,) = sqlx::query_as(
                    "INSERT INTO exercise_generations (config_snapshot, exercise_ids, total_count, status) VALUES ('{}'::jsonb, $1, 2, 'pending') RETURNING id",
                )
                .bind(vec![eid, eid + 99999])
                .fetch_one(pool)
                .await?;
                db::record_attempt(pool, eid, 1, 1, serde_json::json!({}), 5).await?;
                db::record_attempt(pool, eid, 1, 1, serde_json::json!({}), 5).await?;
                let pending = scheduler::pending_incomplete_generations(pool).await?;
                let (completed,): (i32,) = sqlx::query_as("SELECT completed_count FROM exercise_generations WHERE id = $1")
                    .bind(gid)
                    .fetch_one(pool)
                    .await?;
                anyhow::ensure!(completed == 1, "expected distinct completed_count=1, got {completed}");
                Ok(format!("distinct completed_count={completed}, pending_batches={pending}"))
            })
            .await;
        }
        other => anyhow::bail!("unknown phase {other} (expected M1..M7 or all)"),
    }
    Ok(cases)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    let args = Args::parse();
    let base_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://app:app@127.0.0.1:5433/translation_app".into());

    let (pool, admin_pool_opt, test_db_name) = if args.allow_live_db {
        let pool = db::connect(Some(&base_url)).await.context("autobot needs Postgres")?;
        db::run_migrations(&pool).await?;
        (pool, None, None)
    } else {
        let db_name = "translation_app_test";
        let admin_url = replace_db_in_url(&base_url, "postgres")?;
        let test_url = replace_db_in_url(&base_url, db_name)?;
        let admin_pool = db::connect(Some(&admin_url)).await.context("autobot needs Postgres")?;
        sqlx::query(&format!("DROP DATABASE IF EXISTS {db_name} WITH (FORCE)"))
            .execute(&admin_pool)
            .await?;
        sqlx::query(&format!("CREATE DATABASE {db_name}"))
            .execute(&admin_pool)
            .await?;
        let test_pool = db::connect(Some(&test_url)).await?;
        db::run_migrations(&test_pool).await?;
        // Ensure `compatible` exists in test DB for M2 WordNet verification without needing 155k import.
        sqlx::query(
            "INSERT INTO wordnet_entries (headword, lemma, pos, definition_en) VALUES ('compatible','compatible','adjective','able to exist and perform in harmonious combination') ON CONFLICT (headword, pos) DO NOTHING",
        )
        .execute(&test_pool)
        .await?;
        (test_pool, Some(admin_pool), Some(db_name.to_string()))
    };

    let phases: Vec<&str> = if args.phase.eq_ignore_ascii_case("all") {
        vec!["M1", "M2", "M3", "M4", "M5", "M6", "M7"]
    } else {
        vec![args.phase.as_str()]
    };

    let mut all_ok = true;
    let mut all_results = Vec::new();
    for p in phases {
        let cases = run_phase(p, &pool).await?;
        let ok = cases.iter().all(|c| c.ok);
        if !ok {
            all_ok = false;
        }
        all_results.push(PhaseResult { phase: p.to_string(), cases });
    }

    if args.json {
        if all_results.len() == 1 {
            println!("{}", serde_json::to_string_pretty(&all_results[0])?);
        } else {
            println!("{}", serde_json::to_string_pretty(&all_results)?);
        }
    } else {
        for r in &all_results {
            for c in &r.cases {
                println!("[{}] {} — {}", if c.ok { "PASS" } else { "FAIL" }, c.name, c.detail);
            }
            let ok = r.cases.iter().all(|c| c.ok);
            println!("phase {}: {}", r.phase, if ok { "GREEN" } else { "RED" });
        }
    }

    drop(pool);
    if let (Some(admin_pool), Some(db_name)) = (admin_pool_opt, test_db_name) {
        let _ = sqlx::query(&format!("DROP DATABASE IF EXISTS {db_name} WITH (FORCE)"))
            .execute(&admin_pool)
            .await;
    }

    std::process::exit(if all_ok { 0 } else { 1 });
}
