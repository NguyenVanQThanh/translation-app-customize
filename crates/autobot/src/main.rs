// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! Autobot — drives end-to-end checks per phase (plan §8.2).
//!
//! On a real Windows desktop the UI-level driving (tauri-driver/enigo/uiautomation
//! text injection) is wired through the `capture` crate. This binary always runs the
//! API/DB-level e2e: it exercises the same functions the UI commands call, against
//! the real Postgres, with stub providers so CI stays offline.
//!
//! Usage: cargo run -p autobot -- --phase M1..M6 [--json]

use anyhow::Context;
use clap::Parser;
use app_core::chat::{ChatMessage, ChatProvider, StubProvider};
use app_core::db;
use app_core::models::{Difficulty, EndedReason, NewVocab};
use app_core::session;
use app_core::translate::{HybridProvider, MockProvider, TranslationProvider};
use futures_util::StreamExt;

#[derive(Parser)]
struct Args {
    #[arg(long)]
    phase: String,
    #[arg(long)]
    json: bool,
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

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    let args = Args::parse();
    let pool = db::connect(None).await.context("autobot needs Postgres (docker compose up -d db)")?;
    db::run_migrations(&pool).await?;
    let mut cases: Vec<CaseResult> = Vec::new();

    match args.phase.as_str() {
        "M1" => {
            run_case(&mut cases, "db.ping", || async {
                let _: (i32,) = sqlx::query_as("SELECT 1").fetch_one(&pool).await?;
                Ok("SELECT 1 ok".into())
            })
            .await;
            run_case(&mut cases, "schema.tables", || async {
                let rows: Vec<(String,)> = sqlx::query_as(
                    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1",
                )
                .fetch_all(&pool)
                .await?;
                Ok(rows.iter().map(|r| r.0.clone()).collect::<Vec<_>>().join(","))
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
                let hp = HybridProvider::new(pool.clone(), String::new());
                let r1 = hp.lookup_en_en("ubiquitous").await?.context("ubiquitous missing in wordnet_entries")?;
                let r2 = hp.lookup_en_en("compatible").await?.context("compatible missing in wordnet_entries")?;
                Ok(format!("{} | {}", r1.result_text.lines().next().unwrap_or(""), r2.result_text.lines().next().unwrap_or("")))
            })
            .await;
            run_case(&mut cases, "translate.en_vi", || async {
                let r = MockProvider.translate("hello", "en", "vi").await?;
                Ok(r.result_text)
            })
            .await;
            run_case(&mut cases, "vocab.add_and_search", || async {
                let id = db::add_vocab(
                    &pool,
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
                let hits = db::search_vocab(&pool, "autobot", None).await?;
                Ok(format!("id={id} hits={}", hits.len()))
            })
            .await;
        }
        "M3" => {
            run_case(&mut cases, "dashboard.stats", || async {
                let s = db::dashboard_stats(&pool).await?;
                Ok(format!(
                    "vocab={} done={} pending={} usage_s={} ended={}",
                    s.vocab_count, s.exercises_done, s.exercises_pending, s.total_usage_sec, s.conversations_ended
                ))
            })
            .await;
            run_case(&mut cases, "app_session.record", || async {
                let id = db::record_app_session(&pool, 42).await?;
                Ok(format!("app_session id={id}"))
            })
            .await;
        }
        "M4" => {
            run_case(&mut cases, "topics.list", || async {
                let t = db::list_topics(&pool).await?;
                Ok(format!("{} topics", t.len()))
            })
            .await;
            run_case(&mut cases, "topic_links.list", || async {
                let l = db::list_topic_links(&pool).await?;
                Ok(format!("{} links", l.len()))
            })
            .await;
        }
        "M5" => {
            run_case(&mut cases, "exercises.list", || async {
                let e = db::list_exercises(&pool, None).await?;
                Ok(format!("{} exercises", e.len()))
            })
            .await;
            run_case(&mut cases, "attempt.record", || async {
                let ex = db::list_exercises(&pool, None).await?;
                let id = db::record_attempt(&pool, ex[0].id, 1, 1, serde_json::json!({"ok": true}), 12).await?;
                Ok(format!("attempt id={id}"))
            })
            .await;
            run_case(&mut cases, "ielts.list", || async {
                let t = db::list_ielts_tests(&pool, None).await?;
                Ok(format!("{} ielts tests", t.len()))
            })
            .await;
        }
        "M6" => {
            let provider = StubProvider { model: "stub-1".into() };
            run_case(&mut cases, "session.start_with_missions", || async {
                let (_c, missions) =
                    session::start_session(&pool, &provider, "text", Some(Difficulty::Hard), Some("IELTS")).await?;
                anyhow::ensure!(missions.len() == 5, "expected 5 missions for Hard, got {}", missions.len());
                db::set_mission_status(&pool, missions[0].id, "achieved").await?;
                Ok(format!("{} missions proposed", missions.len()))
            })
            .await;
            run_case(&mut cases, "voice_command.ends_instantly", || async {
                if !session::is_voice_end_command("kết thúc") {
                    anyhow::bail!("voice command not recognized");
                }
                Ok("voice command recognized".into())
            })
            .await;
            run_case(&mut cases, "session.end_saves_review", || async {
                let (c, _m) = session::start_session(&pool, &provider, "text", Some(Difficulty::Easy), None).await?;
                session::end_session(&pool, &provider, c.id, EndedReason::VoiceCommand).await?;
                let reviews = db::list_reviews(&pool).await?;
                let rev = reviews.iter().find(|r| r.conversation_id == c.id).context("review missing")?;
                anyhow::ensure!(rev.summary.is_some() && rev.strengths.is_some() && rev.missions_result.is_some(), "structured review fields missing");
                Ok(format!("ended_reason=voice_command, review_id={}, reviews_total={}", rev.id, reviews.len()))
            })
            .await;
            run_case(&mut cases, "chat.stream_first_token", || async {
                let mut s = provider
                    .stream_chat(&[ChatMessage { role: "user".into(), content: "hi".into() }])
                    .await?;
                let first = s.next().await.transpose()?;
                Ok(format!("first token: {:?}", first))
            })
            .await;
        }
        other => anyhow::bail!("unknown phase {other} (expected M1..M6)"),
    }

    let result = PhaseResult { phase: args.phase.clone(), cases };
    let all_ok = result.cases.iter().all(|c| c.ok);
    if args.json {
        println!("{}", serde_json::to_string_pretty(&result)?);
    } else {
        for c in &result.cases {
            println!("[{}] {} — {}", if c.ok { "PASS" } else { "FAIL" }, c.name, c.detail);
        }
        println!("phase {}: {}", result.phase, if all_ok { "GREEN" } else { "RED" });
    }
    std::process::exit(if all_ok { 0 } else { 1 });
}
