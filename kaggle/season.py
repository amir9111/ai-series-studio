"""Series Studio – one-button season.
From one idea (or none) to 10 finished episodes, fully automatic on Kaggle's free GPU:
  1. write   – an open LLM writes the series bible, cast, locations and every shot
  2. cast    – FLUX Kontext paints a reference portrait for every character
  3. frames  – FLUX Kontext paints the opening frame of every shot, using the portraits (same faces)
  4. video   – Wan 2.2 I2V animates every frame (engine.py), RIFE + upscale to 1080p
  5. voices  – Kokoro reads the narration and dialogue
  6. edit    – ffmpeg cuts each episode with titles, voice and subtitles
Every step is saved; when Kaggle's 12-hour session ends, the next run continues where it stopped.
"""
import importlib, gc, glob, json, os, random, re, shutil, subprocess, sys, time, urllib.request
import engine

W = '/kaggle/working/season'
T0 = time.time()
BUDGET_H = float(os.environ.get('SEASON_BUDGET_H', '11.0'))  # stop starting new work after this many hours

LOOKS = {
    'prestige': 'shot on ARRI Alexa 35 with 40mm anamorphic lens, shallow depth of field, soft motivated lighting, gentle film grain, muted teal-and-amber color grade, prestige TV drama',
    'noir': 'neo-noir, high-contrast low-key lighting, wet streets with neon reflections, deep shadows, anamorphic lens flares, cool cyan and magenta grade',
    'natural': 'naturalistic cinema, natural daylight, 50mm lens, true-to-life skin tones, subtle 16mm grain, documentary realism',
    'epic': 'epic large-format cinematography, 65mm, sweeping wide vistas, golden hour backlight, volumetric haze, rich warm grade',
    'thriller': 'tense thriller, cold desaturated palette, fluorescent practical lights, clinical framing, sharp contrast',
    'scifi': 'grounded science fiction, sleek practical sets, cool blue key light with warm accents, anamorphic, atmospheric haze, high production value',
    'period': 'period drama, candlelight and window light, painterly composition, soft diffusion, warm earthy palette, Kodak film look',
}
SHOT_TYPES = ['extreme wide shot', 'wide shot', 'medium wide shot', 'medium shot', 'medium close-up', 'close-up', 'over-the-shoulder shot', 'aerial drone shot', 'insert shot']
MOVES = ['static camera', 'slow push-in', 'slow pull-out', 'tracking shot following the subject', 'handheld', 'slow pan', 'orbit around the subject', 'crane up', 'dolly sideways']
VOICES_F = ['af_heart', 'af_bella', 'bf_emma', 'af_nicole', 'bf_isabella', 'af_sarah']
VOICES_M = ['am_fenrir', 'bm_george', 'am_michael', 'bm_fable', 'am_puck', 'am_onyx']
NARRATOR = 'bm_fable'
NEG = 'blurry, low quality, distorted face, deformed hands, extra fingers, morphing, flicker, watermark, logo, text, subtitles, cartoon, CGI look, oversaturated'


def log(*a):
    print(f'[{(time.time() - T0) / 3600:5.2f}h]', *a, flush=True)


def out_of_time():
    return (time.time() - T0) / 3600 > BUDGET_H


def jload(p, d=None):
    try:
        return json.load(open(p))
    except Exception:
        return d


def jsave(p, o):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    json.dump(o, open(p + '.tmp', 'w'), ensure_ascii=False, indent=1)
    os.replace(p + '.tmp', p)


def status(stage, **kw):
    s = jload(f'{W}/status.json', {}) or {}
    s.update(stage=stage, updated=time.strftime('%Y-%m-%d %H:%M:%S'), **kw)
    jsave(f'{W}/status.json', s)
    log('STATUS', stage, kw)


# ------------------------------------------------------------------ resume
def restore(resume=None):
    """Bring back everything a previous run of this notebook produced.
    Kaggle will not mount a notebook's own output, so the site passes signed download links instead."""
    os.makedirs(W, exist_ok=True)
    got = 0
    for f in resume or []:
        name = str(f.get('fileName', ''))
        if not name.startswith('season/') or '..' in name:
            continue
        dst = os.path.join(os.path.dirname(W), name)
        if os.path.exists(dst):
            continue
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        for attempt in range(3):
            try:
                urllib.request.urlretrieve(f['url'], dst + '.part'); os.replace(dst + '.part', dst); got += 1
                break
            except Exception as e:
                log(f'restore retry {name}: {e!r}'); time.sleep(3)
    if resume:
        log(f'restored {got} files from the previous run')
    for prev in glob.glob('/kaggle/input/**/season/status.json', recursive=True):
        src = os.path.dirname(prev)
        n = 0
        for f in glob.glob(src + '/**/*', recursive=True):
            if os.path.isfile(f):
                dst = os.path.join(W, os.path.relpath(f, src))
                if not os.path.exists(dst):
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    shutil.copy2(f, dst); n += 1
        log(f'restored {n} files from previous run: {src}')


# ------------------------------------------------------------------ 1. write
WRITER = r'''
import json, re, sys, torch
from transformers import AutoTokenizer, AutoModelForCausalLM
req = json.load(open(sys.argv[1])); out = sys.argv[2]
mid = req.get('writer_model', 'Qwen/Qwen3-8B')
tok = AutoTokenizer.from_pretrained(mid)
model = AutoModelForCausalLM.from_pretrained(mid, torch_dtype=torch.float16, device_map='auto')
def ask(prompt, max_new=6000):
    msgs = [{'role': 'user', 'content': prompt}]
    try:
        text = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True, enable_thinking=False)
    except TypeError:
        text = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
    ids = tok(text, return_tensors='pt').to(model.device)
    g = model.generate(**ids, max_new_tokens=max_new, do_sample=True, temperature=0.8, top_p=0.9, repetition_penalty=1.05)
    return tok.decode(g[0][ids['input_ids'].shape[1]:], skip_special_tokens=True)
def parse(t):
    t = re.sub(r'<think>.*?</think>', '', t, flags=re.S)
    a, b = t.find('{'), t.rfind('}')
    return json.loads(t[a:b + 1])
def ask_json(prompt, check):
    last = None
    for i in range(4):
        try:
            o = parse(ask(prompt)); check(o); return o
        except Exception as e:
            last = e; print('retry', i + 1, repr(e)[:200], flush=True)
    raise RuntimeError(f'writer failed: {last}')
state = json.load(open(out)) if __import__('os').path.exists(out) else {}
if 'bible' not in state:
    state['bible'] = ask_json(req['bible_prompt'], lambda o: (o['title'], o['characters'][0]['name'], o['episodes'][req['episodes'] - 1]['title']))
    json.dump(state, open(out, 'w'), indent=1); print('bible ok:', state['bible']['title'], flush=True)
state.setdefault('shots', {})
for ep in state['bible']['episodes'][:req['episodes']]:
    k = str(ep['num'])
    if k in state['shots']:
        continue
    p = req['episode_prompt'].replace('@@BIBLE@@', json.dumps(state['bible'], ensure_ascii=False)).replace('@@EP@@', json.dumps(ep, ensure_ascii=False))
    state['shots'][k] = ask_json(p, lambda o: o['shots'][req['shots'] - 2]['action'])['shots']
    json.dump(state, open(out, 'w'), indent=1); print('episode', k, 'ok', flush=True)
'''


def bible_prompt(req):
    idea = req.get('idea') or 'Invent an original, gripping premise yourself (any genre that suits photorealistic live action).'
    return f'''You are the showrunner of a photorealistic live-action series made entirely with AI video.
IDEA: {idea}

Create the series bible. Rules:
- {req['episodes']} episodes forming one season with a clear arc, rising stakes and a cliffhanger at the end of each episode.
- 2 to 4 main characters, each visually DISTINCT (age, ethnicity, hair, wardrobe) so they are easy to tell apart.
- Every visual description in concrete physical terms (no names of real people or brands).
- 3 to 6 recurring locations.
- "look" must be one of: {", ".join(LOOKS)}.
- English only.

Return ONLY JSON:
{{"title":"","logline":"","genre":"","look":"","characters":[{{"name":"","role":"","gender":"man|woman","age":"34","ethnicity":"","face":"","hair":"","eyes":"","build":"","wardrobe":"","marks":""}}],
"locations":[{{"name":"","description":""}}],
"episodes":[{{"num":1,"title":"","synopsis":"3 sentences"}}]}}'''


def episode_prompt(req):
    n = req['shots']
    return f'''You are the director. Series bible:
@@BIBLE@@

Write the SHOT LIST for this episode:
@@EP@@

This episode is told through a NARRATOR (voice-over) plus short spoken lines. AI video cannot lip-sync, so:
- "narration": one voice-over sentence per shot, max 14 words, that carries the story (may be empty for 1-2 shots).
- "line": optional spoken line, max 10 words, ONLY when the speaker is seen from behind, in a wide shot, or off-screen.
- Exactly {n} shots, each one continuous 5-second clip with ONE simple visible action, no crowds, no text on screens.
- Shot 1 hooks immediately; the last shot is a cliffhanger.
- Vary shot sizes like a film editor. "type" one of: {" | ".join(SHOT_TYPES)}. "move" one of: {" | ".join(MOVES)}.
- "chars": names of characters visible in frame (0-2). "loc": a location name from the bible.

Return ONLY JSON: {{"shots":[{{"loc":"","time":"night, rain","type":"wide shot","move":"slow push-in","chars":["Name"],"action":"","narration":"","speaker":"","line":"","sound":""}}]}}'''


def write(req):
    p = f'{W}/script.json'
    st = jload(p, {})
    if st.get('shots') and len(st['shots']) >= req['episodes']:
        return st
    status('writing', note='The writer is creating the series and the episodes')
    rq = dict(req, bible_prompt=bible_prompt(req), episode_prompt=episode_prompt(req))
    jsave(f'{W}/_writer_req.json', rq)
    open('/tmp/series_writer.py', 'w').write(WRITER)
    subprocess.run([sys.executable, '/tmp/series_writer.py', f'{W}/_writer_req.json', p], check=True)
    return jload(p)


# ------------------------------------------------------------------ helpers for prompts
def clean(s):
    return re.sub(r'\s+', ' ', str(s or '')).strip().rstrip('.,; ')


def identity(c):
    core = ' '.join(x for x in [c.get('age') and f"{c['age']}-year-old", clean(c.get('ethnicity')), clean(c.get('gender'))] if x)
    parts = ', '.join(x for x in [core, clean(c.get('face')), clean(c.get('hair')), clean(c.get('eyes')), clean(c.get('build'))] if x)
    wear = f"; wearing {clean(c.get('wardrobe'))}" if clean(c.get('wardrobe')) else ''
    marks = f"; {clean(c.get('marks'))}" if clean(c.get('marks')) else ''
    return f"{c['name']} ({parts}{wear}{marks})"


def look(b):
    return LOOKS.get(b.get('look'), LOOKS['prestige'])


def shot_list(script, req):
    """Flatten the script into numbered shots with resolved characters/locations."""
    b = script['bible']
    chars = {c['name'].lower(): c for c in b['characters']}
    locs = {l['name'].lower(): l for l in b.get('locations', [])}
    out = []
    for ep in b['episodes'][:req['episodes']]:
        for i, s in enumerate(script['shots'].get(str(ep['num']), [])[:req['shots']], 1):
            cs = [chars[n.lower()] for n in (s.get('chars') or []) if isinstance(n, str) and n.lower() in chars][:2]
            loc = locs.get(str(s.get('loc', '')).lower())
            out.append(dict(s, ep=ep['num'], idx=i, code=f"E{ep['num']:02d}-S{i:02d}", cs=cs, locd=loc))
    return out


def setting(s):
    l = s['locd']
    return ', '.join(x for x in [l and f"{l['name']}: {clean(l['description'])}", clean(s.get('time'))] if x)


# ------------------------------------------------------------------ 2+3. images (FLUX Kontext in ComfyUI)
def image_models():
    m = jload(os.path.join(engine.COMFY, 'series_image_models.json'))
    if m:
        return m
    from huggingface_hub import list_repo_files
    def first(repos, test):
        for r in repos:
            try:
                fs = [f for f in list_repo_files(r) if test(f)]
                if fs:
                    return r, sorted(fs, key=len)[0]
            except Exception as e:
                log('  skip', r, repr(e)[:120])
        raise RuntimeError('model not found')
    m = {}
    r, f = first(['QuantStack/FLUX.1-Kontext-dev-GGUF', 'bullerwins/FLUX.1-Kontext-dev-GGUF'], lambda f: f.endswith('Q5_K_M.gguf') or f.endswith('Q4_K_M.gguf'))
    m['kontext'] = engine._get(r, f, 'unet')
    m['clip_l'] = engine._get('comfyanonymous/flux_text_encoders', 'clip_l.safetensors', 'text_encoders')
    m['t5'] = engine._get('comfyanonymous/flux_text_encoders', 't5xxl_fp8_e4m3fn_scaled.safetensors', 'text_encoders')
    r, f = first(['Comfy-Org/Lumina_Image_2.0_Repackaged', 'ffxvs/vae-flux', 'Comfy-Org/flux1-kontext-dev_ComfyUI'],
                 lambda f: os.path.basename(f) == 'ae.safetensors')
    m['ae'] = engine._get(r, f, 'vae')
    jsave(os.path.join(engine.COMFY, 'series_image_models.json'), m)
    return m


def kontext_wf(m, prompt, refs, w, h, seed, prefix, steps=20):
    wf = {
        '1': {'class_type': 'UnetLoaderGGUF', 'inputs': {'unet_name': m['kontext']}},
        '2': {'class_type': 'DualCLIPLoader', 'inputs': {'clip_name1': m['clip_l'], 'clip_name2': m['t5'], 'type': 'flux'}},
        '3': {'class_type': 'VAELoader', 'inputs': {'vae_name': m['ae']}},
        '4': {'class_type': 'CLIPTextEncode', 'inputs': {'text': prompt, 'clip': ['2', 0]}},
    }
    cond = ['4', 0]
    if refs:
        wf['10'] = {'class_type': 'LoadImage', 'inputs': {'image': refs[0]}}
        img = ['10', 0]
        if len(refs) > 1:
            wf['11'] = {'class_type': 'LoadImage', 'inputs': {'image': refs[1]}}
            wf['12'] = {'class_type': 'ImageStitch', 'inputs': {'image1': img, 'image2': ['11', 0], 'direction': 'right',
                        'match_image_size': True, 'spacing_width': 0, 'spacing_color': 'white'}}
            img = ['12', 0]
        wf['13'] = {'class_type': 'FluxKontextImageScale', 'inputs': {'image': img}}
        wf['14'] = {'class_type': 'VAEEncode', 'inputs': {'pixels': ['13', 0], 'vae': ['3', 0]}}
        wf['15'] = {'class_type': 'ReferenceLatent', 'inputs': {'conditioning': cond, 'latent': ['14', 0]}}
        cond = ['15', 0]
    wf['5'] = {'class_type': 'FluxGuidance', 'inputs': {'conditioning': cond, 'guidance': 2.5}}
    wf['6'] = {'class_type': 'ConditioningZeroOut', 'inputs': {'conditioning': ['4', 0]}}
    wf['7'] = {'class_type': 'EmptySD3LatentImage', 'inputs': {'width': w, 'height': h, 'batch_size': 1}}
    wf['8'] = {'class_type': 'KSampler', 'inputs': {'model': ['1', 0], 'seed': seed, 'steps': steps, 'cfg': 1.0, 'sampler_name': 'euler',
               'scheduler': 'simple', 'positive': ['5', 0], 'negative': ['6', 0], 'latent_image': ['7', 0], 'denoise': 1.0}}
    wf['9'] = {'class_type': 'VAEDecode', 'inputs': {'samples': ['8', 0], 'vae': ['3', 0]}}
    wf['16'] = {'class_type': 'SaveImage', 'inputs': {'images': ['9', 0], 'filename_prefix': prefix}}
    return wf


def render_image(m, prompt, refs, w, h, seed, dest):
    if os.path.exists(dest):
        return dest
    ins = []
    for r in refs:
        name = 'series_ref_' + os.path.basename(r)
        shutil.copy(r, os.path.join(engine.COMFY, 'input', name)); ins.append(name)
    prefix = 'series_img/' + os.path.splitext(os.path.basename(dest))[0]
    for f in glob.glob(os.path.join(engine.COMFY, 'output', prefix + '*')):
        os.remove(f)
    engine.run_prompt(kontext_wf(m, prompt, ins, w, h, seed, prefix))
    got = sorted(glob.glob(os.path.join(engine.COMFY, 'output', prefix + '*.png')))
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    shutil.move(got[-1], dest)
    return dest


def free_vram():
    try:
        engine._post('/free', {'unload_models': True, 'free_memory': True})
    except Exception:
        pass


def cast_and_frames(script, req, shots):
    b = script['bible']
    m = image_models()
    engine.start_server()
    vertical = req.get('aspect') == '9:16'
    fw, fh = (576, 1024) if vertical else (1024, 576)
    status('casting', note='Painting the characters')
    for c in b['characters']:
        dest = f"{W}/cast/{slug(c['name'])}.png"
        p = (f"Photorealistic cinematic portrait photograph of {identity(c)}, waist-up, facing the camera, neutral expression, "
             f"plain softly lit studio background, 85mm lens, sharp focus, natural skin texture, {look(b)}. No text.")
        render_image(m, p, [], 768, 1024, 1000 + len(c['name']), dest)
        log('  cast', c['name'])
    todo = [s for s in shots if not os.path.exists(f"{W}/frames/{s['code']}.png")]
    for k, s in enumerate(todo, 1):
        if out_of_time():
            return False
        status('frames', done=len(shots) - len(todo) + k - 1, total=len(shots), note='Painting the opening frame of every shot')
        refs = [f"{W}/cast/{slug(c['name'])}.png" for c in s['cs']]
        who = ' and '.join(c['name'] for c in s['cs'])
        lead = (f"Keep the exact face, hair and clothing of the {'people' if len(refs) > 1 else 'person'} in the reference image. "
                f"Place {who} into a new scene: ") if refs else ''
        p = (lead + f"a photorealistic cinematic film still, {s.get('type', 'medium shot')}. {clean(s.get('action'))}. "
             f"Setting: {setting(s)}. {look(b)}. {'Vertical' if vertical else 'Widescreen'} framing. No text, no watermark.")
        render_image(m, p, refs, fw, fh, seed_of(s['code']), f"{W}/frames/{s['code']}.png")
    free_vram()
    return True


# ------------------------------------------------------------------ 4. video
def wan_prompt(b, s):
    parts = [f"Cinematic {s.get('type', 'medium shot')} with {s.get('move', 'static camera')}",
             '; '.join(identity(c) for c in s['cs']), clean(s.get('action')), setting(s), look(b),
             'realistic human motion, natural physics, detailed skin texture, stable identity, high detail']
    return '. '.join(p for p in parts if p) + '.'


def videos(script, req, shots, preset):
    b = script['bible']
    vm = jload(os.path.join(engine.COMFY, 'series_models.json')) or engine.download(req.get('quant', 'Q4_K_M'), preset, True)
    engine.start_server()
    w, h = engine.RES['480p']['9:16' if req.get('aspect') == '9:16' else '16:9']
    os.makedirs(f'{W}/clips', exist_ok=True)
    todo = [s for s in shots if not os.path.exists(f"{W}/clips/{s['code']}.mp4")]
    for k, s in enumerate(todo, 1):
        if out_of_time():
            return False
        status('video', done=len(shots) - len(todo) + k - 1, total=len(shots), note='Animating every shot')
        name = f"series_{s['code']}.png"
        shutil.copy(f"{W}/frames/{s['code']}.png", os.path.join(engine.COMFY, 'input', name))
        shot = {'id': s['code'], 'prompt': wan_prompt(b, s), 'negative': NEG, 'seconds': 5, 'seed': seed_of(s['code'])}
        fd = os.path.join(engine.COMFY, 'output', 'series', s['code'])
        shutil.rmtree(fd, ignore_errors=True)
        t = time.time()
        try:
            engine.run_prompt(engine.workflow(vm, shot, name, w, h, preset, True, True)); fps = 32
        except RuntimeError as e:
            if 'RIFE' not in str(e):
                log('  ✗', s['code'], str(e)[:300]); continue
            shutil.rmtree(fd, ignore_errors=True)
            engine.run_prompt(engine.workflow(vm, shot, name, w, h, preset, False, True)); fps = 16
        engine.encode(fd, fps, f"{W}/clips/{s['code']}.mp4", req.get('aspect', '16:9'), 1080)
        shutil.rmtree(fd, ignore_errors=True)
        log(f"  ✓ {s['code']} {(time.time() - t) / 60:.1f} min")
    free_vram()
    return True


# ------------------------------------------------------------------ 5. voices
def voices(script, req, shots):
    status('voices', note='Recording narration and dialogue')
    # Kokoro-82M through ONNX: same voices as the browser studio, installs cleanly on Kaggle's Python 3.13.
    try:
        from kokoro_onnx import Kokoro
    except ImportError:
        subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'kokoro-onnx>=0.4', 'soundfile'], check=True)
        importlib.invalidate_caches()
        from kokoro_onnx import Kokoro
    import numpy as np, soundfile as sf
    mdir = f'{engine.BASE}/kokoro'
    os.makedirs(mdir, exist_ok=True)
    for f in ('kokoro-v1.0.onnx', 'voices-v1.0.bin'):
        if not os.path.exists(f'{mdir}/{f}'):
            urllib.request.urlretrieve(f'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/{f}', f'{mdir}/{f}.part')
            os.replace(f'{mdir}/{f}.part', f'{mdir}/{f}')
    tts = Kokoro(f'{mdir}/kokoro-v1.0.onnx', f'{mdir}/voices-v1.0.bin')
    def say(text, voice, dest):
        if os.path.exists(dest) or not clean(text):
            return
        audio, sr = tts.create(clean(text), voice=voice, speed=0.95, lang='en-gb' if voice.startswith('b') else 'en-us')
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        sf.write(dest, np.asarray(audio), sr)
    cast = {}
    fi = mi = 0
    for c in script['bible']['characters']:
        if str(c.get('gender', '')).lower().startswith('w') or str(c.get('gender', '')).lower().startswith('f'):
            cast[c['name'].lower()] = VOICES_F[fi % len(VOICES_F)]; fi += 1
        else:
            cast[c['name'].lower()] = VOICES_M[mi % len(VOICES_M)]; mi += 1
    for s in shots:
        say(s.get('narration'), NARRATOR, f"{W}/voices/{s['code']}_n.wav")
        if clean(s.get('line')) and str(s.get('speaker', '')).lower() in cast:
            say(s['line'], cast[str(s['speaker']).lower()], f"{W}/voices/{s['code']}_l.wav")


# ------------------------------------------------------------------ 6. edit
def dur(p):
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p], capture_output=True, text=True)
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 0.0


def srt_t(t):
    ms = int(round(t * 1000)); return f'{ms // 3600000:02d}:{ms % 3600000 // 60000:02d}:{ms % 60000 // 1000:02d},{ms % 1000:03d}'


FONT = next((f for f in ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'] if os.path.exists(f)), None)


def esc_dt(s):
    return clean(s).replace('\\', '\\\\').replace(':', '\\:').replace("'", "’").replace('%', '\\%')


def edit(script, req, shots):
    b = script['bible']
    os.makedirs(f'{W}/episodes', exist_ok=True)
    vertical = req.get('aspect') == '9:16'
    W_, H_ = (1080, 1920) if vertical else (1920, 1080)
    made = []
    for ep in b['episodes'][:req['episodes']]:
        dest = f"{W}/episodes/{slug(b['title'])}-E{ep['num']:02d}.mp4"
        eps = [s for s in shots if s['ep'] == ep['num'] and os.path.exists(f"{W}/clips/{s['code']}.mp4")]
        if os.path.exists(dest) or len(eps) < min(req['shots'], max(3, req['shots'] // 2)):
            if os.path.exists(dest): made.append(dest)
            continue
        status('editing', episode=ep['num'], note='Cutting the episodes')
        tmp = f'/tmp/series_edit/E{ep["num"]:02d}'; shutil.rmtree(tmp, ignore_errors=True); os.makedirs(tmp)
        segs, cues, t = [], [], 0.0
        for i, s in enumerate(eps):
            clip = f"{W}/clips/{s['code']}.mp4"
            n, l = f"{W}/voices/{s['code']}_n.wav", f"{W}/voices/{s['code']}_l.wav"
            vd = dur(clip)
            nd = dur(n) if os.path.exists(n) else 0
            ld = dur(l) if os.path.exists(l) else 0
            need = max(vd, 0.4 + nd + (0.3 + ld if ld else 0) + 0.4)
            ins = ['-i', clip]
            af, k = [], 1
            if nd:
                ins += ['-i', n]; af.append(f'[{k}:a]aresample=48000,adelay=400|400[n]'); k += 1
            if ld:
                ins += ['-i', l]; af.append(f'[{k}:a]aresample=48000,adelay={int((0.7 + nd) * 1000)}|{int((0.7 + nd) * 1000)}[l]'); k += 1
            ins += ['-f', 'lavfi', '-t', f'{need:.3f}', '-i', 'anullsrc=r=48000:cl=stereo']
            mixin = ''.join(x for x, on in [('[n]', nd), ('[l]', ld)] if on) + f'[{k}:a]'
            af.append(f"{mixin}amix=inputs={1 + bool(nd) + bool(ld)}:duration=longest:normalize=0[a]")
            vf = f"[0:v]fps=30,scale={W_}:{H_}:force_original_aspect_ratio=increase,crop={W_}:{H_},setsar=1"
            if need > vd + 0.05:
                vf += f",tpad=stop_mode=clone:stop_duration={need - vd:.3f}"
            if i == 0 and FONT:
                vf += (f",drawtext=fontfile={FONT}:text='{esc_dt(b['title']).upper()}':fontcolor=white:fontsize={int(H_ * 0.06)}"
                       f":x=(w-text_w)/2:y=h*0.40:alpha='if(lt(t,0.5),t/0.5,if(lt(t,3.5),1,max(0,(4.2-t)/0.7)))'"
                       f",drawtext=fontfile={FONT}:text='Episode {ep['num']} — {esc_dt(ep['title'])}':fontcolor=white:fontsize={int(H_ * 0.032)}"
                       f":x=(w-text_w)/2:y=h*0.52:alpha='if(lt(t,0.8),0,if(lt(t,1.3),(t-0.8)/0.5,if(lt(t,3.5),1,max(0,(4.2-t)/0.7))))'")
            if i == 0:
                vf += ',fade=t=in:st=0:d=0.8'
            if i == len(eps) - 1:
                vf += f',fade=t=out:st={max(0, need - 1.2):.2f}:d=1.2'
            vf += ',format=yuv420p[v]'
            seg = f'{tmp}/{i:03d}.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-y', *ins, '-filter_complex', vf + ';' + ';'.join(af), '-map', '[v]', '-map', '[a]',
                            '-t', f'{need:.3f}', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-c:a', 'aac', '-b:a', '192k', seg], check=True)
            segs.append(seg)
            if nd:
                cues.append((t + 0.4, t + 0.4 + nd, clean(s['narration'])))
            if ld:
                cues.append((t + 0.7 + nd, t + 0.7 + nd + ld, f"{clean(s['speaker'])}: {clean(s['line'])}"))
            t += need
        open(f'{tmp}/list.txt', 'w').write(''.join(f"file '{x}'\n" for x in segs))
        srt = dest[:-4] + '.srt'
        open(srt, 'w').write('\n'.join(f'{i}\n{srt_t(a)} --> {srt_t(b_)}\n{txt}\n' for i, (a, b_, txt) in enumerate(cues, 1)))
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', f'{tmp}/list.txt', '-c', 'copy', '-movflags', '+faststart', dest], check=True)
        made.append(dest)
        log(f"  🎬 episode {ep['num']} ready ({t:.0f}s)")
    return made


# ------------------------------------------------------------------ main
def slug(s):
    return re.sub(r'[^A-Za-z0-9]+', '-', str(s)).strip('-')[:40] or 'series'


def seed_of(code):
    return sum(ord(c) * (i + 1) for i, c in enumerate(code)) % 2147483647


def season(req):
    req = {'episodes': 10, 'shots': 10, 'aspect': '16:9', 'preset': 'fast', **(req or {})}
    restore(req.pop('resume', None))
    jsave(f'{W}/request.json', req)
    status('starting', note='Preparing the studio on the GPU')
    try:
        engine.install()
        script = write(req)
        b = script['bible']
        jsave(f'{W}/bible.json', b)
        shots = shot_list(script, req)
        status('planned', title=b['title'], total=len(shots))
        if cast_and_frames(script, req, shots) and videos(script, req, shots, req['preset']):
            try:
                voices(script, req, shots)
            except Exception as e:  # a voice failure must not cost the finished video
                print('VOICES FAILED, editing without voice:', repr(e), flush=True)
            made = edit(script, req, shots)
            status('done', title=b['title'], episodes=[os.path.basename(x) for x in made], note='The season is ready')
        else:
            done = len(glob.glob(f'{W}/clips/*.mp4'))
            status('paused', title=b['title'], done=done, total=len(shots), note='Session time is up – press Continue in the studio')
    except Exception as e:
        status('error', error=repr(e)[:1500])
        raise
