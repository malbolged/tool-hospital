"""Build the ~2 min demo video from the Sentry screenshots in post/img.

    python post/video/build.py

Each scene is a 1920x1080 frame (screenshot on top, caption bar below, optional highlight
boxes), rendered with Pillow, then turned into a clip with ffmpeg and concatenated.
"""
import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
IMG = ROOT.parent / "img"
BUILD = ROOT / "build"
OUT = ROOT / "tool-hospital-demo.mp4"
W, H = 1920, 1080
FONTS = Path("C:/Windows/Fonts")
BG = (24, 20, 31)
ACCENT = (139, 92, 246)
RED = (255, 77, 109)
GREEN = (74, 222, 128)
TEXT = (240, 236, 248)
MUTED = (170, 162, 190)


def font(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / name), size)


BOLD, SEMI, REG, MONO = "segoeuib.ttf", "seguisb.ttf", "segoeui.ttf", "consola.ttf"


def caption_bar(draw: ImageDraw.ImageDraw, top: int, title: str, sub: str) -> None:
    draw.rectangle([0, top, W, H], fill=BG)
    draw.rectangle([0, top, 12, H], fill=ACCENT)
    draw.text((56, top + 26), title, font=font(BOLD, 46), fill=TEXT)
    draw.text((56, top + 92), sub, font=font(REG, 32), fill=MUTED)


def shot(name: str, title: str, sub: str, boxes=(), color=RED) -> Image.Image:
    """Screenshot (1568x744 frame) scaled to full width, caption below, boxes in source coords."""
    src = Image.open(IMG / name).convert("RGB")
    k = W / src.width
    src = src.resize((W, round(src.height * k)), Image.LANCZOS)
    frame = Image.new("RGB", (W, H), BG)
    frame.paste(src, (0, 0))
    draw = ImageDraw.Draw(frame)
    for box in boxes:
        x0, y0, x1, y1 = (round(v * k) for v in box[:4])
        c = box[4] if len(box) > 4 else color
        draw.rounded_rectangle([x0 - 6, y0 - 6, x1 + 6, y1 + 6], radius=10, outline=c, width=6)
    caption_bar(draw, src.height, title, sub)
    return frame


def card(lines, kicker: str = "") -> Image.Image:
    """Text card: list of (text, font, size, color, gap_after)."""
    frame = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(frame)
    draw.rectangle([0, 0, 12, H], fill=ACCENT)
    total = sum(size + gap for _, _, size, _, gap in lines)
    y = (H - total) // 2
    if kicker:
        draw.text((140, y - 80), kicker, font=font(SEMI, 34), fill=ACCENT)
    for text, f, size, color, gap in lines:
        draw.text((140, y), text, font=font(f, size), fill=color)
        y += size + gap
    return frame


def table_card() -> Image.Image:
    frame = card([], kicker="")
    draw = ImageDraw.Draw(frame)
    draw.text((140, 100), "v1 vs v2: same tasks, same model, same outage", font=font(BOLD, 56), fill=TEXT)
    draw.text((140, 180), "Each task × harness ran on both toolsets back to back · answered = judge's gen_ai.decide verdict", font=font(REG, 30), fill=MUTED)
    cols = [140, 860, 1180, 1500]
    heads = ["Answered", "v1", "v2", "runs"]
    rows = [
        ("Flash Lite · original 10 tasks", "1 / 30", "25 / 30", "60, all paired"),
        ("Flash Lite · 5 held-out tasks", "0 / 15", "13 / 15", "30, all paired"),
        ("Gemma 4 26B · original tasks", "1 / 12", "12 / 12", "24 paired, 5 tasks"),
    ]
    y = 280
    for x, h in zip(cols, heads):
        draw.text((x, y), h, font=font(SEMI, 36), fill=ACCENT)
    y += 76
    for label, a, b, c in rows:
        draw.line([140, y - 14, 1780, y - 14], fill=(60, 52, 76), width=2)
        draw.text((cols[0], y), label, font=font(REG, 40), fill=TEXT)
        draw.text((cols[1], y), a, font=font(SEMI, 40), fill=RED)
        draw.text((cols[2], y), b, font=font(SEMI, 40), fill=GREEN)
        draw.text((cols[3], y), c, font=font(REG, 32), fill=MUTED)
        y += 88
    y += 30
    draw.text((140, y), "Per run on v2: 0 tool errors, fewer tool calls (2.7 vs 4.0), 24-70% fewer input tokens, 40-50% less time.", font=font(REG, 34), fill=TEXT)
    draw.text((140, y + 56), "Flash Lite v1: 93% of all tokens went to runs that never produced an answer.", font=font(REG, 34), fill=TEXT)
    draw.text((140, y + 130), "Held-out tasks were written after v2, for place types its word map doesn't know.", font=font(REG, 28), fill=MUTED)
    return frame


T = (TEXT, 0)
SCENES = [
    (card([
        ("Tool Hospital", BOLD, 110, TEXT, 30),
        ("An MCP server, treated as a patient.", REG, 52, MUTED, 60),
        ("Sentry Agent Tracing · Agent Feedback · Conversations · a doctor agent", REG, 36, ACCENT, 0),
    ]), 6),
    (card([
        ("Three agents, three harnesses, free models only", BOLD, 58, TEXT, 50),
        ("Hand-written loop  ·  Vercel AI SDK 7  ·  Mastra", SEMI, 44, TEXT, 26),
        ("Gemma 4 26B and Gemini 3.1 Flash Lite (AI Studio free tier)", REG, 38, MUTED, 50),
        ("They all call one MCP server over Streamable HTTP:", REG, 38, MUTED, 20),
        ("geocode · find_places · is_open  →  OpenStreetMap (Overpass, Nominatim)", MONO, 36, ACCENT, 0),
    ], kicker="THE SETUP"), 9),
    (shot("01-connected-trace.png", "One trace across three processes",
          "Agent execute_tool → MCP server tools/call → Overpass HTTP call, which returned a 502",
          boxes=[(232, 506, 1013, 524, ACCENT), (232, 662, 1013, 700), (1046, 283, 1528, 343)]), 10),
    (shot("10-tool-details.png", "Sentry's built-in Tool Details: 112 overpass_query calls, 77 errors",
          "But the MCP server's own spans failed 115 of 115. Where did the other errors go?",
          boxes=[(232, 520, 1540, 545)]), 9),
    (shot("02-aisdk-before-fix.png", "Vercel AI SDK: the tool returned isError: true, and the span stayed ok",
          "The MCP server span right below it is red. 34 of 34 failed calls were reported as successes.",
          boxes=[(232, 466, 1013, 486, ACCENT), (1078, 640, 1165, 658), (232, 623, 1013, 643)]), 11),
    (shot("03-aisdk-after-fix.png", "After a one-branch fix in Sentry's Vercel AI integration",
          "MCP isError results now mark the execute_tool span as a Tool Error. Fix and issue draft are in the repo.",
          boxes=[(1046, 390, 1532, 428)]), 9),
    (shot("04-agent-timeline-v1.png", "v1 during an Overpass outage: timeouts, raw-query detours, model 503s",
          "Agent Activity timeline: every red row is a failed tool call or a failed model call that got retried"), 9),
    (shot("07-agent-feedback.png", "The agents reported the broken tools themselves",
          "68 Agent Feedback reports via submit_feedback (@sentry/mcp), each one an issue in Sentry"), 8),
    (shot("12-doctor-trace.png", "A doctor agent reads the server's telemetry back from Sentry",
          "Tool health, failure causes, feedback, failing arguments → a diagnosis and prescriptions for toolset v2",
          boxes=[(950, 572, 1230, 668)]), 9),
    (shot("05-transcript-v1-judge.png", "v1, in Conversations: 6 tool calls, 5 errors, an apology",
          "The judge's gen_ai.decide span renders in the transcript: answered: No",
          boxes=[(240, 393, 880, 560), (240, 642, 880, 661)]), 9),
    (shot("06-transcript-v2-same-task.png", "v2, same question: 2 tool calls, real answers with local opening hours",
          "find_places returns open_now in the place's own time zone. Judge: answered: Yes",
          boxes=[(240, 326, 880, 345, GREEN), (240, 369, 880, 388, GREEN)], color=GREEN), 9),
    (table_card(), 11),
    (shot("08-dashboard-top.png", "The Tool Hospital dashboard",
          "Server failure rate and causes by toolset, judge results, agent-side vs server-side tool errors"), 7),
    (shot("11-monitor.png", "And a monitor that pages when tools start failing",
          "Spans dataset: failure_rate() of mcp.server tools/call above 50% over 10 minutes"), 6),
    (card([
        ("Tool Hospital", BOLD, 90, TEXT, 30),
        ("Trace the agent, trace the tools, let the agents file the bug reports,", REG, 40, MUTED, 14),
        ("then let a doctor read it all back.", REG, 40, MUTED, 60),
        ("Sentry Agent Tracing Challenge · 2026", SEMI, 34, ACCENT, 0),
    ]), 6),
]


def main() -> None:
    if BUILD.exists():
        shutil.rmtree(BUILD)
    BUILD.mkdir(parents=True)
    clips = []
    for i, (frame, dur) in enumerate(SCENES):
        png = BUILD / f"scene-{i:02d}.png"
        frame.save(png)
        clip = BUILD / f"scene-{i:02d}.mp4"
        fade = f"fade=t=in:st=0:d=0.4,fade=t=out:st={dur - 0.4}:d=0.4"
        subprocess.run([
            "ffmpeg", "-y", "-loglevel", "error", "-loop", "1", "-framerate", "30", "-t", str(dur), "-i", str(png),
            "-vf", f"{fade},format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-r", "30", str(clip),
        ], check=True)
        clips.append(clip)
    listing = BUILD / "clips.txt"
    listing.write_text("".join(f"file '{c.as_posix()}'\n" for c in clips), encoding="utf-8")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(listing),
                    "-c", "copy", "-movflags", "+faststart", str(OUT)], check=True)
    print(OUT, sum(d for _, d in SCENES), "s")


if __name__ == "__main__":
    main()
