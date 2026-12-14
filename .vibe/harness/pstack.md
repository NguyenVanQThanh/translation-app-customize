# Harness: pstack (vendored from cursor/plugins)

Full upstream source của **pstack** (tác giả: lauren / @poteto) được vendor tại:

```
.claude/pstack/
├── plugin.json, .cursor-plugin/     # plugin manifest (Cursor marketplace format)
├── skills/                          # 62 SKILL.md — poteto-mode + 22 playbooks + các skill rời
│   └── poteto-mode/playbooks/       # investigation, bug-fix, perf, hillclimb, prototype,
│                                    # feature, refactoring, autopilot-full/stack, shipping, ...
├── agents/, automations/            # agent definitions + benny automations
├── docs/
│   ├── guide/                       # hướng dẫn dùng từng bước (từ Pt.1/Pt.2 trên X)
│   └── harness/claude-code.md       # adapter cho Claude Code (/pstack:poteto-mode, ...)
└── scripts/generate-pstack-harness-trees.mjs  # script generate bản copy cho Claude Code
```

Nguồn: https://github.com/cursor/plugins (path `pstack/`, branch `main`)
Bài viết tham chiếu: "The Complete Guide to pstack Pt.1 & Pt.2" — x.com/poteto

## Cách dùng

- Entry point: `/poteto-mode <task>` — tự chọn playbook và điều phối các skill.
- Cài như plugin trong Cursor: `/add-plugin pstack` (marketplace `cursor/plugins`).
- Trong Claude Code: `/plugin marketplace add cursor/plugins` rồi `/plugin install pstack@cursor-plugins` — bản generated nằm ở `harness/pstack/` của repo upstream; ở đây bản gốc nằm trong `.claude/pstack/`.
- Model mặc định upstream: code delegate = opus 5.5 (xhigh); review panel = fable 5.2 / opus 5.5 / gemini 4 neon.
- **Project override** (`.claude/rules/pstack-models.md`): budget = **medium** (effort giảm 1 bậc so với `large`). Task thực thi plan đã được tạo sẵn bởi agent/orchestrator: size/logic **dưới L → claude-sonnet-5-5** (medium), **từ L trở lên (gồm XL) → claude-opus-5-5** (high-fast; XL dùng xhigh-fast; nếu session không có opus thì fallback sonnet-5-5 ở effort tương ứng). Task không có plan sẵn thì theo role default trong file đó.

## Ghi chú

- Đây là bản tham khảo/source đầy đủ của pstack trong `.claude/pstack/`.
- Antigravity có workspace harness riêng tại `.agents/`.
- Muốn dùng trực tiếp trong Vibe, có thể copy các `skills/*/SKILL.md` vào thư mục skills của Vibe hoặc trỏ plugin path tới `.claude/pstack`.
