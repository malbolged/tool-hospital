# Screenshots and video for the DEV post

Taken 2026-12-17 from the personal Sentry project, at 1568x744. Re-take by opening each trace ID in Explore → Traces.

| File | What it shows | Source |
| --- | --- | --- |
| `img/01-connected-trace.png` | Agent → MCP server → Overpass in one trace | trace `69c9e19f31ad4aa88a9165f9d00a91f9` |
| `img/02-aisdk-before-fix.png` | AI SDK `execute_tool` ok while output has `isError: true` | trace `6c3d66b2c9874a9aa216e5d548305314` |
| `img/03-aisdk-after-fix.png` | Same call type marked Tool Error after the local patch | trace `5a9c098e93334213be845b2bda9477e3` |
| `img/04-agent-timeline-v1.png` | v1 Agent Activity timeline | same trace as 03 |
| `img/05-transcript-v1-judge.png` | v1 transcript with judge row (answered: No) | same trace as 03 |
| `img/06-transcript-v2-same-task.png` | v2 transcript, same task (answered: Yes) | trace `be0871bce8914dc9b79bc861029ee848` |
| `img/07-agent-feedback.png` | Agent Feedback issues | Issues, `issue.category:feedback`, 14d |
| `img/08-dashboard-top.png`, `img/09-dashboard-bottom.png` | Tool Hospital dashboard, 12h | dashboard "Tool Hospital" |
| `img/10-tool-details.png` | Built-in Tool Details, 2026-12-16 20:10 to 2026-12-17 02:10 UTC | dashboard 10492875 |
| `img/11-monitor.png` | Failure-rate monitor, 24h | monitor 11299679 |
| `img/12-doctor-trace.png` | The doctor agent's trace | trace `550e508e217c453b8a74f7bac8c06c1a` |

Video: `video/tool-hospital-demo.mp4` (2:08, 1080p, no audio), built from these images by `python post/video/build.py`.
