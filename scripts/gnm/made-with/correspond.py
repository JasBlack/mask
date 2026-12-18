# Where does each of MediaPipe's 468 face points sit on the GNM head? In every near-frontal frame the GNM head is
# fitted to its own landmark points, and each MediaPipe point is dropped onto the fitted surface under its pixel.
import sys, json, numpy as np
sys.path.insert(0, sys.argv[1]); from gnmfit import *
data, npz, meta, out = sys.argv[2:6]
head = Head(npz, meta, K=60)
fits = json.load(open(f'{data}/fits.json'))
ext = head.groups['skin_exterior']
tri = head.tri[ext[head.tri].all(1)]
T = head.T
hits = [[] for _ in range(468)]          # per MediaPipe point: (person, template point)
def drop(P2, depth, pts):
    """for each picture point: the front-facing triangle over it that is nearest the camera -> (triangle, barycentric)"""
    a, b, c = P2[tri[:, 0]], P2[tri[:, 1]], P2[tri[:, 2]]
    area = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    front = area * FRONT > 1e-9
    lo = np.minimum(np.minimum(a, b), c); hi = np.maximum(np.maximum(a, b), c)
    res = []
    for q in pts:
        m = front & (lo[:, 0] <= q[0]) & (hi[:, 0] >= q[0]) & (lo[:, 1] <= q[1]) & (hi[:, 1] >= q[1])
        k = np.where(m)[0]
        if not len(k): res.append(None); continue
        A, Bv, C = a[k], b[k], c[k]
        w0 = ((Bv[:, 0] - q[0]) * (C[:, 1] - q[1]) - (Bv[:, 1] - q[1]) * (C[:, 0] - q[0])) / area[k]
        w1 = ((C[:, 0] - q[0]) * (A[:, 1] - q[1]) - (C[:, 1] - q[1]) * (A[:, 0] - q[0])) / area[k]
        w2 = 1 - w0 - w1
        ok = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
        if not ok.any(): res.append(None); continue
        kk = k[ok]; bw = np.stack([w0[ok], w1[ok], w2[ok]], 1)
        z = (depth[tri[kk]] * bw).sum(1); j = z.argmin()
        res.append((kk[j], bw[j]))
    return res
INNER = {78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 95, 88, 178, 87, 14, 317, 402, 318, 324}
FRONT = None
used = 0
for pi, name in enumerate(['stills', 'expr24', 'pose24']):
    mp = json.load(open(f'{data}/{name}-mpfull.json'))
    for n, f in fits[name].items():
        n = int(n)
        if f['turn'] > 18 or f['err'] > 2.5: continue
        W, H = mp[n]['size']
        X = head.shape(np.array(f['beta']), np.array(f['w']))
        P2, Xc = project(np.array(f['p']), X, W, H)
        if FRONT is None:        # which way round a triangle that faces the camera is, from one on the nose
            k = np.argmin(np.linalg.norm(T[tri].mean(1) - T[np.argmax(T[:, 2])], axis=1)); a, b, c = P2[tri[k]]
            FRONT = np.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
        lm = np.array(mp[n]['lm'])[:468, :2]
        person = f'{name}-{n}' if name == 'stills' else name
        gap = np.linalg.norm(lm[13] - lm[14]) / np.linalg.norm(lm[61] - lm[291])      # how far the mouth is open
        for i, r in enumerate(drop(P2, Xc[:, 2], lm)):
            if r is None: continue
            if i in INNER and gap < 0.12: continue      # with the mouth shut both lips are in one place: no telling which lip a point is on
            t, bw = r
            hits[i].append((person, (T[tri[t]] * bw[:, None]).sum(0), int(t)))
        used += 1
print('frames used', used)
# one point per person (the middle of that person's frames), then the middle of the people; then onto the surface
def closest_on_triangles(q, among):
    # only triangles the point was really seen on: an inner-lip point stays on its own lip when the mouth is shut
    among = np.array(sorted(among)); d = np.linalg.norm(T[tri[among]].mean(1) - q, axis=1); cand = among[np.argsort(d)[:60]]
    best = None
    for t in cand:
        A, Bv, C = T[tri[t]]
        # closest point on a triangle (Ericson)
        ab, ac, ap = Bv - A, C - A, q - A
        d1, d2 = ab @ ap, ac @ ap
        if d1 <= 0 and d2 <= 0: bw = np.array([1.0, 0, 0])
        else:
            bp = q - Bv; d3, d4 = ab @ bp, ac @ bp
            if d3 >= 0 and d4 <= d3: bw = np.array([0, 1.0, 0])
            else:
                vc = d1 * d4 - d3 * d2
                if vc <= 0 and d1 >= 0 and d3 <= 0: v = d1 / (d1 - d3); bw = np.array([1 - v, v, 0])
                else:
                    cp = q - C; d5, d6 = ab @ cp, ac @ cp
                    if d6 >= 0 and d5 <= d6: bw = np.array([0, 0, 1.0])
                    else:
                        vb = d5 * d2 - d1 * d6
                        if vb <= 0 and d2 >= 0 and d6 <= 0: w_ = d2 / (d2 - d6); bw = np.array([1 - w_, 0, w_])
                        else:
                            va = d3 * d6 - d5 * d4
                            if va <= 0 and (d4 - d3) >= 0 and (d5 - d6) >= 0: w_ = (d4 - d3) / ((d4 - d3) + (d5 - d6)); bw = np.array([0, 1 - w_, w_])
                            else: den = 1 / (va + vb + vc); v = vb * den; w_ = vc * den; bw = np.array([1 - v - w_, v, w_])
        pt = (T[tri[t]] * bw[:, None]).sum(0); dist = np.linalg.norm(pt - q)
        if best is None or dist < best[0]: best = (dist, t, bw)
    return best
table = []; scatter = []; between = []; missing = []
for i in range(468):
    by = {}
    for person, pt, t in hits[i]: by.setdefault(person, []).append(pt)
    if not by: missing.append(i); table.append(None); continue
    per = {k: np.median(np.array(v), 0) for k, v in by.items()}
    big = [k for k in per if k in ('expr24', 'pose24')] or list(per)       # the clips count; a still only if there is nothing else
    q = np.mean([per[k] for k in big], 0)
    dist, t, bw = closest_on_triangles(q, {t for _, _, t in hits[i]})
    sc = float(np.median([np.linalg.norm(pt - q) for _, pt, _ in hits[i]]) * 1000)
    table.append({'v': tri[t].tolist(), 'b': [round(float(x), 4) for x in bw], 'people': len(per), 'mm': round(sc, 2), 'n': len(hits[i])})
    scatter.append(sc)
    if len(big) > 1: between.append(np.linalg.norm(per[big[0]] - per[big[1]]) * 1000)
print(f'points placed: {468 - len(missing)} of 468; never on the surface: {missing}')
print(f'scatter of a point over the frames, mm: median {np.median(scatter):.2f}, p90 {np.percentile(scatter, 90):.2f}, worst {np.max(scatter):.2f}')
print(f'the two people disagree by, mm: median {np.median(between):.2f}, p90 {np.percentile(between, 90):.2f}, worst {np.max(between):.2f}')
json.dump(table, open(out, 'w'))
lipU, lipL = head.groups['upper_lip_region'] | head.groups['upper_lip'], head.groups['lower_lip_region'] | head.groups['lower_lip']
print('inner lip points: frames each was seen in', sorted({table[i]['n'] for i in INNER if table[i]}))
for nm, ring in [('upper inner lip', [191, 80, 81, 82, 13, 312, 311, 310, 415]), ('lower inner lip', [95, 88, 178, 87, 14, 317, 402, 318, 324])]:
    print(' ', nm, 'on the upper lip:', sum(bool(lipU[table[i]['v']].any()) for i in ring if table[i]), ' on the lower lip:', sum(bool(lipL[table[i]['v']].any()) for i in ring if table[i]), 'of', len(ring))
loose = [i for i in range(468) if table[i] and table[i]['mm'] > 4]
print('points that wander more than 4 mm:', len(loose), loose[:60])
# sanity: a few named points
names = {1: 'nose tip', 61: 'mouth corner (wearer right)', 291: 'mouth corner (left)', 13: 'upper lip inner', 14: 'lower lip inner', 33: 'eye outer corner (right)', 263: 'eye outer corner (left)', 152: 'chin', 10: 'forehead top', 234: 'cheek edge right', 454: 'cheek edge left'}
for i, n in names.items():
    e = table[i]
    if e: print(f'  {i:3d} {n:28s} -> head point {np.round((T[e["v"]] * np.array(e["b"])[:, None]).sum(0) * 100, 2)} cm')
