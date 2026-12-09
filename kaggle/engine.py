"""Series Studio – free Kaggle engine.
Wan 2.2 image-to-video (14B, GGUF) in headless ComfyUI on a free T4 GPU,
then RIFE frame interpolation, Real-ESRGAN upscale and an H.264 encode.
Input: the job JSON exported from the studio. Output: one MP4 per shot.
"""
import base64, glob, json, os, re, shutil, subprocess, sys, time, urllib.request, uuid, zipfile

BASE = os.environ.get('SERIES_BASE', '/tmp/series')  # big scratch disk; /kaggle/working is only ~20 GB
COMFY = os.environ.get('COMFY_DIR', os.path.join(BASE, 'ComfyUI'))
OUT = os.environ.get('OUT_DIR', '/kaggle/working/clips')
URL = 'http://127.0.0.1:8188'

QUANTS = {'Q3_K_M', 'Q4_K_M', 'Q5_K_M', 'Q6_K', 'Q8_0'}
RES = {  # Wan 2.2 likes multiples of 16
    '480p': {'16:9': (832, 480), '9:16': (480, 832)},
    '720p': {'16:9': (1280, 720), '9:16': (720, 1280)},
}
PRESETS = {
    # steps, cfg, shift, use 4-step Lightning LoRA
    'fast': dict(steps=4, cfg=1.0, shift=5.0, lora=True),
    'balanced': dict(steps=8, cfg=1.0, shift=5.0, lora=True),
    'max': dict(steps=20, cfg=3.5, shift=8.0, lora=False),
}


def sh(cmd, **kw):
    print('$', cmd if isinstance(cmd, str) else ' '.join(cmd), flush=True)
    return subprocess.run(cmd, shell=isinstance(cmd, str), check=True, **kw)


# ---------------------------------------------------------------- install
def install():
    if not os.path.isdir(COMFY):
        os.makedirs(os.path.dirname(COMFY), exist_ok=True)
        sh(['git', 'clone', '--depth', '1', 'https://github.com/comfyanonymous/ComfyUI', COMFY])
    cn = os.path.join(COMFY, 'custom_nodes')
    for repo in ['https://github.com/city96/ComfyUI-GGUF', 'https://github.com/Fannovel16/ComfyUI-Frame-Interpolation']:
        d = os.path.join(cn, repo.rsplit('/', 1)[1])
        if not os.path.isdir(d):
            sh(['git', 'clone', '--depth', '1', repo, d])
    # Keep Kaggle's CUDA build of torch: never reinstall it.
    reqs = []
    for f in [os.path.join(COMFY, 'requirements.txt'), os.path.join(cn, 'ComfyUI-GGUF', 'requirements.txt'),
              os.path.join(cn, 'ComfyUI-Frame-Interpolation', 'requirements-no-cupy.txt')]:
        if os.path.exists(f):
            for line in open(f):
                line = line.strip()
                if line and not line.startswith('#') and not re.match(r'^(torch|torchvision|torchaudio)\b', line):
                    reqs.append(line)
    sh([sys.executable, '-m', 'pip', 'install', '-q', *sorted(set(reqs)), 'huggingface_hub', 'hf_transfer'])


# ---------------------------------------------------------------- models
def _pick(repo, must, prefer=()):
    from huggingface_hub import list_repo_files
    files = [f for f in list_repo_files(repo) if all(m.lower() in f.lower() for m in must)]
    for p in prefer:
        hit = [f for f in files if p.lower() in f.lower()]
        if hit:
            files = hit
    if not files:
        raise RuntimeError(f'No file in {repo} matches {must}')
    return sorted(files, key=len)[0]


def _get(repo, path, folder, name=None):
    from huggingface_hub import hf_hub_download
    dest_dir = os.path.join(COMFY, 'models', folder)
    os.makedirs(dest_dir, exist_ok=True)
    name = name or os.path.basename(path)
    dest = os.path.join(dest_dir, name)
    if not os.path.exists(dest):
        t = time.time()
        p = hf_hub_download(repo, path, local_dir=os.path.join(BASE, 'hf'))
        shutil.move(p, dest)
        print(f'  ✓ {name} ({os.path.getsize(dest) / 2**30:.1f} GB, {time.time() - t:.0f}s)', flush=True)
    return name


def _url(url, folder, name):
    dest_dir = os.path.join(COMFY, 'models', folder)
    os.makedirs(dest_dir, exist_ok=True)
    dest = os.path.join(dest_dir, name)
    if not os.path.exists(dest):
        urllib.request.urlretrieve(url, dest)
        print(f'  ✓ {name}', flush=True)
    return name


def download(quant='Q4_K_M', preset='balanced', upscale=True):
    assert quant in QUANTS, quant
    os.environ.setdefault('HF_HUB_ENABLE_HF_TRANSFER', '1')
    G = 'QuantStack/Wan2.2-I2V-A14B-GGUF'
    R = 'Comfy-Org/Wan_2.2_ComfyUI_Repackaged'
    R21 = 'Comfy-Org/Wan_2.1_ComfyUI_repackaged'
    m = {}
    print('Downloading models (first run ~25 GB, a few minutes)…', flush=True)
    m['high'] = _get(G, _pick(G, ['high', quant, '.gguf']), 'unet')
    m['low'] = _get(G, _pick(G, ['low', quant, '.gguf']), 'unet')
    try:
        te = _pick(R, ['umt5', 'fp8', '.safetensors']); m['clip'] = _get(R, te, 'text_encoders')
    except Exception:
        te = _pick(R21, ['umt5', 'fp8', '.safetensors']); m['clip'] = _get(R21, te, 'text_encoders')
    try:
        v = _pick(R, ['wan_2.1_vae', '.safetensors']); m['vae'] = _get(R, v, 'vae')
    except Exception:
        v = _pick(R21, ['wan_2.1_vae', '.safetensors']); m['vae'] = _get(R21, v, 'vae')
    if PRESETS[preset]['lora']:
        m['lora_high'] = _get(R, _pick(R, ['i2v', 'lightx2v', 'high', '.safetensors'], prefer=['4step']), 'loras')
        m['lora_low'] = _get(R, _pick(R, ['i2v', 'lightx2v', 'low', '.safetensors'], prefer=['4step']), 'loras')
    if upscale:
        m['upscaler'] = _url('https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.1/RealESRGAN_x2plus.pth',
                             'upscale_models', 'RealESRGAN_x2plus.pth')
    json.dump(m, open(os.path.join(COMFY, 'series_models.json'), 'w'))
    return m


# ---------------------------------------------------------------- workflow
def frames_for(seconds):
    n = int(round(max(2.0, min(5.0, float(seconds or 5))) * 16))
    return min(81, (n // 4) * 4 + 1)  # Wan wants 4k+1 frames at 16 fps; 81 = 5 s


def workflow(m, shot, image_name, width, height, preset='balanced', interpolate=True, upscale=True):
    P = PRESETS[preset]
    steps, half = P['steps'], P['steps'] // 2
    seed = int(shot.get('seed') or 42)
    wf = {
        '1': {'class_type': 'UnetLoaderGGUF', 'inputs': {'unet_name': m['high']}},
        '2': {'class_type': 'UnetLoaderGGUF', 'inputs': {'unet_name': m['low']}},
        '7': {'class_type': 'CLIPLoader', 'inputs': {'clip_name': m['clip'], 'type': 'wan', 'device': 'cpu'}},
        '8': {'class_type': 'CLIPTextEncode', 'inputs': {'text': shot['prompt'], 'clip': ['7', 0]}},
        '9': {'class_type': 'CLIPTextEncode', 'inputs': {'text': shot.get('negative', ''), 'clip': ['7', 0]}},
        '10': {'class_type': 'VAELoader', 'inputs': {'vae_name': m['vae']}},
        '11': {'class_type': 'LoadImage', 'inputs': {'image': image_name}},
        '12': {'class_type': 'WanImageToVideo', 'inputs': {
            'positive': ['8', 0], 'negative': ['9', 0], 'vae': ['10', 0], 'start_image': ['11', 0],
            'width': width, 'height': height, 'length': frames_for(shot.get('seconds')), 'batch_size': 1}},
    }
    hi, lo = ['1', 0], ['2', 0]
    if P['lora']:
        wf['3'] = {'class_type': 'LoraLoaderModelOnly', 'inputs': {'model': hi, 'lora_name': m['lora_high'], 'strength_model': 1.0}}
        wf['4'] = {'class_type': 'LoraLoaderModelOnly', 'inputs': {'model': lo, 'lora_name': m['lora_low'], 'strength_model': 1.0}}
        hi, lo = ['3', 0], ['4', 0]
    wf['5'] = {'class_type': 'ModelSamplingSD3', 'inputs': {'model': hi, 'shift': P['shift']}}
    wf['6'] = {'class_type': 'ModelSamplingSD3', 'inputs': {'model': lo, 'shift': P['shift']}}
    common = {'steps': steps, 'cfg': P['cfg'], 'sampler_name': 'euler', 'scheduler': 'simple', 'noise_seed': seed,
              'positive': ['12', 0], 'negative': ['12', 1]}
    wf['13'] = {'class_type': 'KSamplerAdvanced', 'inputs': {**common, 'model': ['5', 0], 'add_noise': 'enable',
                'latent_image': ['12', 2], 'start_at_step': 0, 'end_at_step': half, 'return_with_leftover_noise': 'enable'}}
    wf['14'] = {'class_type': 'KSamplerAdvanced', 'inputs': {**common, 'model': ['6', 0], 'add_noise': 'disable',
                'latent_image': ['13', 0], 'start_at_step': half, 'end_at_step': 10000, 'return_with_leftover_noise': 'disable'}}
    wf['15'] = {'class_type': 'VAEDecode', 'inputs': {'samples': ['14', 0], 'vae': ['10', 0]}}
    img = ['15', 0]
    if interpolate:
        wf['16'] = {'class_type': 'RIFE VFI', 'inputs': {'ckpt_name': 'rife47.pth', 'frames': img, 'clear_cache_after_n_frames': 10,
                    'multiplier': 2, 'fast_mode': True, 'ensemble': True, 'scale_factor': 1.0}}
        img = ['16', 0]
    if upscale:
        wf['17'] = {'class_type': 'UpscaleModelLoader', 'inputs': {'model_name': m['upscaler']}}
        wf['18'] = {'class_type': 'ImageUpscaleWithModel', 'inputs': {'upscale_model': ['17', 0], 'image': img}}
        img = ['18', 0]
    wf['19'] = {'class_type': 'SaveImage', 'inputs': {'images': img, 'filename_prefix': f"series/{shot['id']}/f"}}
    return wf


# ---------------------------------------------------------------- server
_proc = None


def start_server():
    global _proc
    try:
        urllib.request.urlopen(URL + '/system_stats', timeout=2); return
    except Exception:
        pass
    os.makedirs(BASE, exist_ok=True)
    log = open(os.path.join(BASE, 'comfy.log'), 'a')
    env = dict(os.environ, CUDA_VISIBLE_DEVICES=os.environ.get('CUDA_VISIBLE_DEVICES', '0'))
    _proc = subprocess.Popen([sys.executable, 'main.py', '--listen', '127.0.0.1', '--port', '8188',
                              '--disable-auto-launch', '--preview-method', 'none'],
                             cwd=COMFY, stdout=log, stderr=subprocess.STDOUT, env=env)
    for _ in range(240):
        time.sleep(2)
        if _proc.poll() is not None:
            raise RuntimeError('ComfyUI exited – last log lines:\n' + ''.join(open(os.path.join(BASE, 'comfy.log')).readlines()[-30:]))
        try:
            urllib.request.urlopen(URL + '/system_stats', timeout=2); print('ComfyUI is up', flush=True); return
        except Exception:
            pass
    raise RuntimeError('ComfyUI did not start in time')


def _post(path, data):
    req = urllib.request.Request(URL + path, data=json.dumps(data).encode(), headers={'Content-Type': 'application/json'})
    try:
        return json.loads(urllib.request.urlopen(req).read())
    except urllib.error.HTTPError as e:
        raise RuntimeError(e.read().decode()[:2000])


def run_prompt(wf, timeout=3 * 3600):
    pid = _post('/prompt', {'prompt': wf, 'client_id': uuid.uuid4().hex})['prompt_id']
    t = time.time()
    while time.time() - t < timeout:
        time.sleep(3)
        h = json.loads(urllib.request.urlopen(f'{URL}/history/{pid}').read())
        if pid in h:
            st = h[pid].get('status', {})
            if st.get('status_str') == 'error':
                msgs = [m for m in st.get('messages', []) if m[0] == 'execution_error']
                raise RuntimeError(json.dumps(msgs)[:2000])
            return h[pid]
    raise TimeoutError('generation timed out')


# ---------------------------------------------------------------- job
def find_job(path=None):
    if path:
        return path
    hits = sorted(glob.glob('/kaggle/input/**/*series-job*.json', recursive=True) + glob.glob('/kaggle/working/*series-job*.json'))
    if not hits:
        raise FileNotFoundError('No *series-job*.json found. In Kaggle: Add Input → Upload → the job file from the studio.')
    return hits[-1]


def encode(frames_dir, fps, out_path, aspect, out_h):
    w, h = (round(out_h * 16 / 9 / 2) * 2, out_h) if aspect == '16:9' else (out_h, round(out_h * 16 / 9 / 2) * 2)
    sh(['ffmpeg', '-v', 'error', '-y', '-framerate', str(fps), '-pattern_type', 'glob', '-i', os.path.join(frames_dir, '*.png'),
        '-vf', f'scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h},setsar=1,format=yuv420p',
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-movflags', '+faststart', out_path])


def run(job_path=None, quant='Q4_K_M', preset='balanced', res='480p', interpolate=True, upscale=True, out_h=1080, only=None):
    job = json.load(open(find_job(job_path)))
    aspect = job.get('aspect', '16:9')
    width, height = RES[res][aspect]
    m = json.load(open(os.path.join(COMFY, 'series_models.json')))
    os.makedirs(OUT, exist_ok=True)
    start_server()
    shots = [s for s in job['shots'] if not only or s['code'] in only]
    print(f"Job: {job.get('series', '')} · {len(shots)} shots · {width}x{height} · preset={preset}", flush=True)
    done = 0
    for i, s in enumerate(shots, 1):
        out = os.path.join(OUT, f"{s['code']}__{s['id']}.mp4")
        if os.path.exists(out):
            print(f'[{i}/{len(shots)}] {s["code"]} already done – skip'); continue
        img_name = f"series_{s['id']}.png"
        head, b64 = s['image'].split(',', 1)
        open(os.path.join(COMFY, 'input', img_name), 'wb').write(base64.b64decode(b64))
        frames_dir = os.path.join(COMFY, 'output', 'series', s['id'])
        shutil.rmtree(frames_dir, ignore_errors=True)
        t = time.time()
        print(f'[{i}/{len(shots)}] {s["code"]} generating…', flush=True)
        try:
            try:
                run_prompt(workflow(m, s, img_name, width, height, preset, interpolate, upscale))
                fps = 32 if interpolate else 16
            except RuntimeError as e:
                if interpolate and 'RIFE' in str(e):
                    print('  interpolation failed – retrying without it', flush=True)
                    shutil.rmtree(frames_dir, ignore_errors=True)
                    run_prompt(workflow(m, s, img_name, width, height, preset, False, upscale)); fps = 16
                else:
                    raise
            encode(frames_dir, fps, out, aspect, out_h)
            shutil.rmtree(frames_dir, ignore_errors=True)
            done += 1
            print(f'  ✓ {os.path.basename(out)} in {(time.time() - t) / 60:.1f} min', flush=True)
        except Exception as e:
            print(f'  ✗ {s["code"]} failed: {e}', flush=True)
    pack()
    print(f'Finished: {done} new clips in {OUT}', flush=True)


def pack():
    z = os.path.join(os.path.dirname(OUT), 'series-clips.zip')
    with zipfile.ZipFile(z, 'w') as f:
        for p in sorted(glob.glob(os.path.join(OUT, '*.mp4'))):
            f.write(p, os.path.basename(p))
    print('Download:', z, flush=True)
