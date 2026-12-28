#!/usr/bin/env python3
"""Pre-generate a clip library with the real motion-bricks.cpp model (used when live inference is unavailable)."""
import json, os, subprocess, sys

DEST = os.environ.get("MOTIONBRICKS_DIR", os.path.expanduser("~/.motionbricks"))
OUT = sys.argv[1] if len(sys.argv) > 1 else "public/motions"
os.makedirs(OUT, exist_ok=True)

# id -> (style, speed (-1 = style default), moving)
CLIPS = {
    "idle": ("idle", 0.0, 0), "walk": ("walk", -1, 1), "run": ("walk", 2.8, 1), "slow_walk": ("slow_walk", -1, 1),
    "stealth_walk": ("stealth_walk", -1, 1), "injured_walk": ("injured_walk", -1, 1), "walk_zombie": ("walk_zombie", -1, 1),
    "walk_happy_dance": ("walk_happy_dance", -1, 1), "walk_boxing": ("walk_boxing", -1, 1), "walk_scared": ("walk_scared", -1, 1),
    "walk_gun": ("walk_gun", -1, 1), "hand_crawling": ("hand_crawling", -1, 1), "elbow_crawling": ("elbow_crawling", -1, 1),
}

worker = subprocess.Popen([f"{DEST}/bin/mb_worker", f"{DEST}/models", f"{DEST}/styles", str(os.cpu_count())],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
for clip, (style, speed, moving) in CLIPS.items():
    worker.stdin.write(f"{clip} {style} {speed} 0 {moving} 180 7\n")
    worker.stdin.flush()
    data = json.loads(worker.stdout.readline())
    if "error" in data:
        print("FAILED", clip)
        continue
    data["positions"] = [round(v, 3) for v in data["positions"]]
    data.pop("id")
    json.dump(data, open(f"{OUT}/{clip}.json", "w"), separators=(",", ":"))
    n = data["frames"]
    root = [data["positions"][f * 102:f * 102 + 3] for f in (0, n // 2, n - 1)]
    print(clip, n, "root start/mid/end", root)
worker.stdin.close()
