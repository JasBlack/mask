# The GNM head (blendshape variant) fitted to GLR's points: pose, face shape (identity), expression.
# Shared by the scripts that work out the mapping to MediaPipe's points and that try the browser's method.
import json, numpy as np
FOV = 63.0                                                     # the tool's camera (MediaPipe's): vertical field of view
B = np.diag([1.0, -1.0, -1.0])                                 # head (x wearer's left, y up, z out of the face) -> camera (x right, y down, z away)
def rod(r):
    th = np.linalg.norm(r)
    if th < 1e-12: return np.eye(3)
    k = r / th; K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + np.sin(th) * K + (1 - np.cos(th)) * K @ K
class Head:
    def __init__(self, npz, meta, K=60):
        d = np.load(npz, allow_pickle=False)
        self.T = d['template_vertex_positions'].astype(np.float64)
        self.I = d['vertex_identity_basis'][:K].astype(np.float64)
        self.E = d['expression_basis'].astype(np.float64)
        self.names = d['expression_names'].tolist()
        self.tri = d['triangles'].astype(np.int64)
        self.groups = dict(zip(d['vertex_group_names'].tolist(), d['vertex_groups'] > 0.5))
        jn = d['joint_names'].tolist(); self.skin_head = d['skinning_weights'][jn.index('head')]
        m = json.load(open(meta))
        self.idx = np.array(m['signatures'][0]['tasks'][0]['landmarks']['landmark_indices'])[:663]
        self.use = self.skin_head[self.idx] > 0.95               # not the neck: it turns on its own joint
        self.c = self.T[self.idx][self.use].mean(0)
        fn = np.cross(self.T[self.tri[:, 1]] - self.T[self.tri[:, 0]], self.T[self.tri[:, 2]] - self.T[self.tri[:, 0]])
        N = np.zeros_like(self.T)
        for k in range(3): np.add.at(N, self.tri[:, k], fn)
        self.N = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
        if self.N[np.argmax(self.T[:, 2]), 2] < 0: self.N = -self.N
        self.K = K
    def shape(self, beta, w, rows=None):
        r = slice(None) if rows is None else rows
        return self.T[r] + np.tensordot(beta, self.I[:, r], 1) + np.tensordot(w, self.E[:, r], 1) - self.c
def focal(H): return (H / 2) / np.tan(np.radians(FOV / 2))
def project(p, X, W, H):
    Xc = X @ (rod(p[:3]) @ B).T + p[3:]
    f = focal(H)
    return np.stack([W / 2 + f * Xc[:, 0] / Xc[:, 2], H / 2 + f * Xc[:, 1] / Xc[:, 2]], 1), Xc
def pose_fit(p, X, pts, wgt, W, H, iters=20):
    lam = 1e-3
    def res(q):
        r = (project(q, X, W, H)[0] - pts) * wgt[:, None]
        n = np.hypot(r[:, 0], r[:, 1]); hub = np.where(n > 2.5, np.sqrt(2.5 / np.maximum(n, 1e-9)), 1.0)
        return (r * hub[:, None]).ravel()
    r0 = res(p); e0 = r0 @ r0
    for _ in range(iters):
        J = np.empty((len(r0), 6))
        for k in range(6):
            dq = np.zeros(6); dq[k] = 1e-5; J[:, k] = (res(p + dq) - r0) / 1e-5
        A = J.T @ J; g = J.T @ r0
        q = p + np.linalg.solve(A + lam * np.diag(np.diag(A) + 1e-12), -g); r1 = res(q); e1 = r1 @ r1
        if e1 < e0:
            done = np.linalg.norm(q - p) < 1e-7; p, r0, e0, lam = q, r1, e1, lam * 0.4
            if done: break
        else: lam *= 6
    return p
def linear_rows(p, Xc, basis, H):
    """how each basis direction moves each point in the picture: (points*2, directions)"""
    Rt = rod(p[:3]) @ B; f = focal(H); z = Xc[:, 2]
    J = np.zeros((len(Xc), 2, 3)); J[:, 0, 0] = f / z; J[:, 0, 2] = -f * Xc[:, 0] / z ** 2; J[:, 1, 1] = f / z; J[:, 1, 2] = -f * Xc[:, 1] / z ** 2
    G = J @ Rt                                                   # (points, 2, 3): head space -> picture
    return np.einsum('iab,nib->ian', G, basis).reshape(len(Xc) * 2, -1)
def ridge_box(A, b, lam, lo, hi, x0=None):
    """least squares with a pull toward x0 (weights lam) and limits; a few rounds of pinning what leaves its limits"""
    n = A.shape[1]; x0 = np.zeros(n) if x0 is None else x0
    free = np.ones(n, bool); x = x0.copy()
    AtA = A.T @ A; Atb = A.T @ b
    for _ in range(4):
        fi = np.where(free)[0]
        if not len(fi): break
        rhs = Atb[fi] - AtA[np.ix_(fi, ~free)] @ x[~free] + lam[fi] * x0[fi]
        x[fi] = np.linalg.solve(AtA[np.ix_(fi, fi)] + np.diag(lam[fi]), rhs)
        out = free & ((x < lo) | (x > hi))
        if not out.any(): break
        x = np.clip(x, lo, hi); free &= ~out
    return np.clip(x, lo, hi)
def fit_frame(head, pts, sig, W, H, p=None, beta=None, fixed_beta=False, w=None, rounds=4, lam_beta=1.0, lam_w=0.3):
    K, E = head.K, len(head.names)
    beta = np.zeros(K) if beta is None else beta.copy(); w = np.zeros(E) if w is None else w.copy()
    rows = head.idx; use = head.use.copy()
    wg = 1 / np.maximum(sig, 0.5)
    X = head.shape(beta, w, rows)
    if p is None:
        f = focal(H); z0 = f * np.ptp(X[use, 0]) / max(np.ptp(pts[use, 0]), 1)
        p = np.array([0, 0, 0, (pts[use, 0].mean() - W / 2) * z0 / f, (pts[use, 1].mean() - H / 2) * z0 / f, z0])
    sel = use
    for r in range(rounds):
        p = pose_fit(p, X[sel], pts[sel], wg[sel], W, H)
        Rt = rod(p[:3]) @ B
        proj, Xc = project(p, X, W, H)
        view = -Xc / np.linalg.norm(Xc, axis=1, keepdims=True)
        sel = use & (np.einsum('ij,ij->i', head.N[rows] @ Rt.T, view) > 0.15)       # points facing the camera
        res = (pts - proj)[sel]; n = np.hypot(res[:, 0], res[:, 1]) * wg[sel]
        hub = np.where(n > 2.5, np.sqrt(2.5 / np.maximum(n, 1e-9)), 1.0) * wg[sel]
        wt = np.repeat(hub, 2)
        basis = head.E[:, rows][:, sel] if fixed_beta else np.concatenate([head.I[:, rows][:, sel], head.E[:, rows][:, sel]])
        A = linear_rows(p, Xc[sel], basis, H) * wt[:, None]
        x0 = w if fixed_beta else np.concatenate([beta, w])
        b = res.ravel() * wt + A @ x0                              # solve for the whole vector, not the step
        if fixed_beta:
            w = ridge_box(A, b, np.full(E, lam_w), 0.0, 1.0, np.zeros(E))
        else:
            lam = np.concatenate([np.full(K, lam_beta), np.full(E, lam_w)])
            lo = np.concatenate([np.full(K, -4.0), np.zeros(E)]); hi = np.concatenate([np.full(K, 4.0), np.ones(E)])
            x = ridge_box(A, b, lam, lo, hi, np.zeros(K + E)); beta, w = x[:K], x[K:]
        X = head.shape(beta, w, rows)
    p = pose_fit(p, X[sel], pts[sel], wg[sel], W, H)
    proj, _ = project(p, X, W, H)
    err = np.hypot(*(proj - pts)[sel].T)
    fwd = (rod(p[:3]) @ B) @ np.array([0, 0, 1.0]); turn = np.degrees(np.arccos(np.clip(fwd @ (-p[3:] / np.linalg.norm(p[3:])), -1, 1)))
    return dict(p=p, beta=beta, w=w, err=float(np.median(err)), err90=float(np.percentile(err, 90)), turn=float(turn), n=int(sel.sum()))
