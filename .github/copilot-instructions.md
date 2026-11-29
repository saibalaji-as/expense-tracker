## Persistent project memory

Before architecture-affecting work, read:
- `ai/PROJECT_CONTEXT.md`
- `ai/CURRENT_STATE.md`
- `ai/AI_RULES.md`

Search frozen `ai/archive/TASK_HISTORY.md` with `grep` when old reasoning matters; never append to it.

Treat `/ai` as curated decision memory and Graphify as generated live code intelligence.
Verify relevant source files before editing. After major tasks, update `ai/CURRENT_STATE.md`
only when open items change (keep it under 120 lines, no history), record what changed and why
in the commit message, PR description, and `../msp-plan/docs/spenza/02-flaws.md`, put lasting
rules in `ai/AI_RULES.md`, and update `ai/PROJECT_CONTEXT.md` only when its documented scope changes.

## graphify

For any question about this repo's architecture, structure, components, or how to add/modify/find
code, your first action should be `graphify query "<question>"` when `graphify-out/graph.json`
exists. Use `graphify path "<A>" "<B>"` for relationship questions and `graphify explain "<concept>"`
for focused-concept questions. These return a scoped subgraph, usually much smaller than the full
report or raw grep output.

Triggers: "how do I…", "where is…", "what does … do", "add/modify a <component>",
"explain the architecture", or anything that depends on how files or classes relate.

If `graphify-out/wiki/index.md` exists, use it for broad navigation. Read `graphify-out/GRAPH_REPORT.md`
only for broad architecture review or when query/path/explain do not surface enough context. Only read
source files when (a) modifying/debugging specific code, (b) the graph lacks the needed detail, or
(c) the graph is missing or stale.

Type `/graphify` in Copilot Chat to build or update the graph.
