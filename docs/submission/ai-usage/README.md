# AI usage record

These are the **complete OMP session transcripts** for this repository: raw JSONL event streams written by the coding agent, with prompts, tool calls, tool results, and model output in their original order. One redaction was applied for security: a live API key that appeared in two transcripts is replaced with `[REDACTED]`; nothing else was removed, summarized, or reordered.

| Session (UTC) | Compressed | Raw | SHA-256 of `.jsonl.gz` |
|---|---:|---:|---|
| 2026-12-07T10:20:57Z | 1.1 KB | 3.2 KB | `240c794085b50026417b8fb7fc25eb46af3bf61a2ab777e5cde1dbd397cdcfe0` |
| 2026-12-07T10:21:26Z | 6.4 MB | 36.4 MB | `ffbe088d25007647a449d88ed8d78805bccba49b0145292b613bd526d4170955` |
| 2026-12-08T06:36:39Z | 41 KB | 188 KB | `828b34f2977daa4536c78e902d41cbf2bf3e3b4e4bf204177b4bfe53388bc7ce` |
| 2026-12-08T17:38:22Z | 1.9 MB | 10.4 MB | `22529c7b3458f4b5a18cced34917c8ff583d7130bca23c91b7a1c9955cea180e` |

The large 2026-12-07 session is the main build: slices 0–15, design migration, and validation. The 2026-12-08 morning session records the submission packaging; the final 2026-12-08T17:38Z session is the deep review, the chat/citation repair, the demo recording, and the slide rebuild.

`session-2026-12-09.md` is a readable Markdown transcript of that final session for reviewers who do not want to parse JSONL. The `.jsonl.gz` file beside it is the complete event stream.

## Reading a transcript

```bash
gunzip -k 2026-12-07T10-21-26-378Z_01a25005-c9ea-765d-84e3-0141b80b9830.jsonl.gz
```

Each line is one OMP event. Tool calls and results are retained as written; absolute paths refer to the development machine and are not needed to run the app.

## Scope

- Git, import parsing, the commit graph, module graph, rankings, and citation verification are deterministic code. The model writes prose only.
- Model access is optional at runtime: configured through `LLM_*` environment variables or the in-app Settings panel (memory only).
- No third-party repository-analysis service is used.
- The API key is not in the repository; `.env` is gitignored. The copy in these transcripts was redacted.
