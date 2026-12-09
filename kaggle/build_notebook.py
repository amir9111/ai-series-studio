"""Builds series_engine.ipynb from engine.py (single source of truth)."""
import json, os
here = os.path.dirname(os.path.abspath(__file__))
engine = open(os.path.join(here, 'engine.py')).read()

def md(s): return {'cell_type': 'markdown', 'metadata': {}, 'source': s.strip().splitlines(True)}
def code(s): return {'cell_type': 'code', 'metadata': {}, 'execution_count': None, 'outputs': [], 'source': s.strip().splitlines(True)}

cells = [
    md("""
# 🎬 Series Studio – Free Kaggle Engine (Wan 2.2)

Turns the shot list exported from **Series Studio** into cinematic clips on Kaggle's free GPU.
Pipeline per shot: **Wan 2.2 Image-to-Video 14B** (your keyframe → 5 s of motion) → **RIFE** smooth motion (16 → 32 fps) → **Real-ESRGAN** upscale → **1080p H.264**.

**Before you run (once):**
1. Right panel → *Session options* → **Accelerator: GPU T4 x2**, **Internet: On** (needs a phone-verified Kaggle account).
2. Right panel → *Input* → **Upload** → choose the `…series-job.json` file the studio exported.
3. *Run all*. Finished clips appear in `/kaggle/working/clips` and in `series-clips.zip` (Output panel → download).
4. Back in the studio: Episode → **Import clips from Kaggle** – each clip attaches to its shot automatically.

Speed guide (estimate, depends on the shot): *fast* ≈ several minutes per clip, *max* can take close to an hour per clip.
"""),
    code("""
# ⚙️ SETTINGS
PRESET = 'balanced'     # 'fast' (4 steps) · 'balanced' (8 steps) · 'max' (20 steps, no speed LoRA – best motion, very slow)
QUANT = 'Q4_K_M'        # model precision: 'Q3_K_M' (lighter) · 'Q4_K_M' · 'Q5_K_M' (sharper, more memory)
RES = '480p'            # '480p' (safe on T4) · '720p' (higher detail, slower, may run out of memory)
INTERPOLATE = True      # RIFE 16→32 fps for smooth cinematic motion
UPSCALE = True          # Real-ESRGAN x2 before the final 1080p encode
OUT_HEIGHT = 1080       # final height of each clip (1080 or 1440)
ONLY = None             # e.g. ['E01-S03', 'E01-S07'] to re-render just a few shots
"""),
    code("!nvidia-smi --query-gpu=name,memory.total --format=csv && free -g | head -2 && df -h /tmp | tail -1"),
    code("%%writefile engine.py\n" + engine),
    code("import importlib, engine; importlib.reload(engine)\nengine.install()"),
    code("models = engine.download(QUANT, PRESET, UPSCALE)\nmodels"),
    code("engine.run(quant=QUANT, preset=PRESET, res=RES, interpolate=INTERPOLATE, upscale=UPSCALE, out_h=OUT_HEIGHT, only=ONLY)"),
    md("""
**Tips**
- Re-running skips shots that are already finished – safe to continue after a disconnect (while the session is alive).
- A shot came out wrong? Put its code in `ONLY`, change its prompt or keyframe in the studio, export again, re-run.
- Log of the generator: `/tmp/series/comfy.log`.
"""),
]
nb = {'cells': cells, 'metadata': {'kernelspec': {'display_name': 'Python 3', 'language': 'python', 'name': 'python3'},
      'language_info': {'name': 'python'}, 'kaggle': {'accelerator': 'nvidiaTeslaT4', 'isInternetEnabled': True}},
      'nbformat': 4, 'nbformat_minor': 5}
out = os.path.join(here, 'series_engine.ipynb')
json.dump(nb, open(out, 'w'), indent=1)
print('wrote', out)

# ---- one-button season notebook (the studio fills in REQUEST and launches it through the Kaggle API)
season_src = open(os.path.join(here, 'season.py')).read()
season_cells = [
    md("""
# 🎬 Series Studio – Automatic Season
Launched from the studio's **Create series** button. Writes, casts, films, voices and edits a full season on this free GPU.
Progress and results are in `/kaggle/working/season`. If the session ends first, the studio continues from where it stopped.
"""),
    code("REQUEST = {}  # @@REQUEST@@"),
    code("%%writefile engine.py\n" + engine),
    code("%%writefile season.py\n" + season_src),
    code("import importlib, engine, season\nimportlib.reload(engine); importlib.reload(season)\nseason.season(REQUEST)"),
]
snb = {'cells': season_cells, 'metadata': nb['metadata'], 'nbformat': 4, 'nbformat_minor': 5}
sout = os.path.join(here, 'season_template.ipynb')
json.dump(snb, open(sout, 'w'), indent=1)
print('wrote', sout)
