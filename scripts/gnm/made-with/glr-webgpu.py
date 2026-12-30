"""Rewrites the steps of Google's landmark model that LiteRT.js 2.6 got wrong on WebGPU, and writes the
difference down so that scripts/fetch-assets.mjs can make the same file from Google's.

  python glr-webgpu.py <model.tflite from google/glr-v4> <patched model> <patch file>

BATCH_MATMUL with its first input flipped (adjX) comes out wrong through WebGPU: the points were nonsense (100 px off
in a square of 448) while the processor had them right. A'B is the same as flipping A in a step of its own
(TRANSPOSE) and then the plain product, or for a fixed B a FULLY_CONNECTED with B' as its weights: right on either.
"""
import base64, hashlib, json, sys
import numpy as np, flatbuffers
from ai_edge_litert import schema_py_generated as S

source = open(sys.argv[1], 'rb').read()
m = S.ModelT.InitFromPackedBuf(source, 0); g = m.subgraphs[0]; T = S.BuiltinOperator

def code(which, version):
    for i, c in enumerate(m.operatorCodes):
        if max(c.builtinCode, c.deprecatedBuiltinCode) == which: return i
    c = S.OperatorCodeT(); c.builtinCode = which; c.deprecatedBuiltinCode = min(which, 127); c.version = version
    m.operatorCodes.append(c); return len(m.operatorCodes) - 1

def tensor(name, shape, kind=S.TensorType.FLOAT32, data=None):
    b = S.BufferT(); b.data = None if data is None else np.frombuffer(data.tobytes(), np.uint8)
    if data is None: at = 0
    else: m.buffers.append(b); at = len(m.buffers) - 1
    t = S.TensorT(); t.name, t.shape, t.type, t.buffer, t.hasRank = name, np.array(shape, np.int32), kind, at, True
    g.tensors.append(t); return len(g.tensors) - 1

ops, done = [], 0
for op in g.operators:
    if max(m.operatorCodes[op.opcodeIndex].builtinCode, m.operatorCodes[op.opcodeIndex].deprecatedBuiltinCode) != T.BATCH_MATMUL or not op.builtinOptions.adjX:
        ops.append(op); continue
    a, b = (g.tensors[int(i)] for i in op.inputs)
    fixed = m.buffers[b.buffer].data
    shape = [int(x) for x in a.shape]; turn = list(range(len(shape))); turn[-1], turn[-2] = turn[-2], turn[-1]
    flipped = tensor(f'flipped_{done}', [shape[i] for i in turn])
    order = tensor(f'flip_order_{done}', [len(turn)], S.TensorType.INT32, np.array(turn, np.int32))
    t = S.OperatorT(); t.opcodeIndex = code(T.TRANSPOSE, 1); t.inputs = np.array([op.inputs[0], order], np.int32); t.outputs = np.array([flipped], np.int32)
    t.builtinOptionsType = S.BuiltinOptions.TransposeOptions; t.builtinOptions = S.TransposeOptionsT()
    ops.append(t); done += 1
    if fixed is None or len(b.shape) > 2: # flipped beforehand, the product itself is right
        op.inputs = np.array([flipped, op.inputs[1]], np.int32); op.builtinOptions.adjX = False
        ops.append(op); continue
    assert not op.builtinOptions.adjY
    weights = np.frombuffer(bytes(bytearray(fixed)), np.float32).reshape([int(x) for x in b.shape]).T
    w = tensor(f'flipped_weights_{done - 1}', weights.shape, data=np.ascontiguousarray(weights))
    f = S.OperatorT(); f.opcodeIndex = code(T.FULLY_CONNECTED, 1); f.inputs = np.array([flipped, w, -1], np.int32); f.outputs = op.outputs
    f.builtinOptionsType = S.BuiltinOptions.FullyConnectedOptions; f.builtinOptions = S.FullyConnectedOptionsT(); f.builtinOptions.keepNumDims = True
    ops.append(f)
g.operators = ops
b = flatbuffers.Builder(len(source) + (1 << 20)); b.Finish(m.Pack(b), b'TFL3'); made = bytes(b.Output())
open(sys.argv[2], 'wb').write(made)

# the difference: pieces of Google's file, and what is new between them
STEP, where = 64, {}
for i in range(0, len(source) - STEP, 16): where.setdefault(source[i:i + STEP], i)
parts, fresh, i = [], bytearray(), 0
while i < len(made):
    at = where.get(made[i:i + STEP]) if len(made) - i >= STEP else None
    if at is None or not any(made[i:i + STEP]): fresh.append(made[i]); i += 1; continue
    n = STEP
    while i + n + 4096 <= len(made) and at + n + 4096 <= len(source) and made[i + n:i + n + 4096] == source[at + n:at + n + 4096]: n += 4096
    while i + n < len(made) and at + n < len(source) and made[i + n] == source[at + n]: n += 1
    if fresh: parts.append(base64.b64encode(bytes(fresh)).decode()); fresh = bytearray()
    parts.append([at, n]); i += n
if fresh: parts.append(base64.b64encode(bytes(fresh)).decode())
json.dump({'from': hashlib.sha256(source).hexdigest(), 'to': hashlib.sha256(made).hexdigest(), 'size': len(made), 'parts': parts}, open(sys.argv[3], 'w'))
print(done, 'steps rewritten;', len(made), 'bytes;', len(parts), 'parts, patch', len(open(sys.argv[3]).read()), 'bytes')
