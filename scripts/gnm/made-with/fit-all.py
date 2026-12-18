# fit the GNM head to GLR's points in every frame of the test clips; one face shape per person
import sys, json, time, numpy as np
sys.path.insert(0, sys.argv[1]); from gnmfit import *
data, npz, meta, out = sys.argv[2:6]
head = Head(npz, meta, K=60)
res = {}
for name, step in [('stills', 1), ('expr24', 2), ('pose24', 2)]:
    glr = json.load(open(f'{data}/{name}-glr.json')); mp = json.load(open(f'{data}/{name}-mpfull.json'))
    t0 = time.time(); fits = {}
    p = None
    for n in range(0, len(glr), step):
        if not glr[n] or not mp[n]: continue
        W, H = mp[n]['size']
        pts = np.array(glr[n]['pts'])[:663]; sig = np.array(glr[n]['sig'])[:663]
        f = fit_frame(head, pts, sig, W, H, p=None if name == 'stills' else p)
        p = f['p']; fits[n] = f
    if name != 'stills':
        # one person: the face shape is the middle of what the near-frontal frames say; then every frame again with it
        front = [f['beta'] for f in fits.values() if f['turn'] < 25]
        beta = np.median(np.array(front), 0)
        print(f'{name}: {len(fits)} frames, first pass err median {np.median([f["err"] for f in fits.values()]):.2f} px; face shape from {len(front)} frames, |beta| max {np.abs(beta).max():.2f}, first six {np.round(beta[:6], 2)}')
        p = None
        for n in list(fits):
            W, H = mp[n]['size']
            pts = np.array(glr[n]['pts'])[:663]; sig = np.array(glr[n]['sig'])[:663]
            fits[n] = fit_frame(head, pts, sig, W, H, p=fits[n]['p'], beta=beta, fixed_beta=True, w=fits[n]['w'])
    e = np.array([f['err'] for f in fits.values()]); e9 = np.array([f['err90'] for f in fits.values()])
    print(f'{name}: fit error to GLR points, px: median {np.median(e):.2f}, worst frame {e.max():.2f}; p90 within a frame, median {np.median(e9):.2f}   ({time.time() - t0:.0f} s)')
    res[name] = {str(n): {k: (v.tolist() if isinstance(v, np.ndarray) else v) for k, v in f.items()} for n, f in fits.items()}
json.dump(res, open(out, 'w'))
