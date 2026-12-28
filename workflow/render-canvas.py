#!/usr/bin/env python3
"""Render the DayWrap Report workflow canvas as an SVG from the live n8n graph.
Input: graph.json {nodes:[[name,type]],edges:[[from,to]]} — exported from the n8n API.
The picture is generated from real structure: node names, edges and layers are the deployed workflow's."""
import json, sys, html
from collections import defaultdict, deque

g = json.load(open(sys.argv[1]))
nodes = dict(g['nodes']); edges = g['edges']
succ = defaultdict(list); indeg = {n: 0 for n in nodes}
for a, b in edges:
    if b not in succ[a]:
        succ[a].append(b); indeg[b] += 1

# Longest-path layering (BFS over DAG), then barycentre ordering inside each layer to reduce crossings.
depth = {n: 0 for n in nodes}
q = deque([n for n in nodes if indeg[n] == 0]); seen = {}
while q:
    n = q.popleft()
    for m in succ[n]:
        depth[m] = max(depth[m], depth[n] + 1)
        seen[m] = seen.get(m, 0) + 1
        if seen[m] == indeg[m]: q.append(m)
# n8n keeps model subnodes outside the main connection graph; pin each to the layer of the chain node it serves.
PARENT = {'Kilocode Model': 'Write Summary', 'Kilocode Model (retry)': 'Retry Summary'}
for n, parent in PARENT.items():
    if n in depth and parent in depth: depth[n] = depth[parent]
layers = defaultdict(list)
for n, d in depth.items(): layers[d].append(n)
for d in layers: layers[d].sort()
COLW, ROWH, NH, NW, PAD, NCOL = 200, 50, 36, 176, 24, 8
NB = (max(layers) // NCOL) + 1
def band_h(b): return max((len(layers[d]) for d in layers if d // NCOL == b), default=1) * ROWH
W = PAD + NCOL * COLW + PAD
H = 90 + sum(band_h(b) + 70 for b in range(NB)) + 40

KIND = {
    'scheduleTrigger': ('trigger', 'Schedule'), 'manualTrigger': ('trigger', 'Trigger'), 'set': ('config', 'Config'),
    'if': ('branch', 'Branch'), 'code': ('code', 'Code'), 'httpRequest': ('http', 'HTTP'),
    'chainLlm': ('ai', 'LLM'), 'lmChatOpenAi': ('ai', 'LLM'), 'sendInBlue': ('email', 'Email'),
    'dataTable': ('store', 'Data table'),
}

# Serpentine wrap: 15 columns don't fit a README banner. Split into two rows of columns (~8 + 7); the second
# row flows right-to-left so the join between rows is short and the eye follows it.
NCOL = 8
pos = {}
for d, ns in layers.items():
    band, k = divmod(d, NCOL)
    if band % 2 == 0: col = k
    else: col = NCOL - 1 - k
    x = PAD + col * COLW
    band_h = max(len(layers[dd]) for dd in range(band * NCOL, min((band + 1) * NCOL, max(layers) + 1))) * ROWH
    y0 = 90 + band * (band_h + 70) + (band_h - len(ns) * ROWH) / 2
    for i, n in enumerate(ns): pos[n] = (x, y0 + i * ROWH)

def path(a, b):
    x1, y1 = pos[a]; x2, y2 = pos[b]
    da, db = depth[a] // NCOL, depth[b] // NCOL
    if da == db and x2 > x1:   # left-to-right inside an even band
        c = x1 + NW + (x2 - x1 - NW) / 2
        return f"M{x1+NW},{y1+NH/2} C{c},{y1+NH/2} {c},{y2+NH/2} {x2},{y2+NH/2}"
    if da == db:               # right-to-left inside an odd band: leave from the left side, enter from the right
        c = x2 + NW + (x1 - x2 - NW) / 2
        return f"M{x1},{y1+NH/2} C{c},{y1+NH/2} {c},{y2+NH/2} {x2+NW},{y2+NH/2}"
    # across bands: drop from the bottom of a, rise into the top of b
    return f"M{x1+NW/2},{y1+NH} C{x1+NW/2},{y1+NH+40} {x2+NW/2},{y2-40} {x2+NW/2},{y2}"

FONT = "ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif"
FILL = {'trigger':'#1e2a44','config':'#24293a','branch':'#2a2340','code':'#1f2d27','http':'#2b2a22','ai':'#2d1f33','email':'#2a1f2a','store':'#1f2733'}
STROKE = {'trigger':'#5b8cff','config':'#8e9bff','branch':'#b48cff','code':'#4cc38a','http':'#e3b341','ai':'#ff7ab6','email':'#ff6b6b','store':'#60a5fa'}
TINT = {'trigger':'#9dbcff','config':'#b3baff','branch':'#cdb2ff','code':'#8fe0b8','http':'#f0d27a','ai':'#ffb0d6','email':'#ffa3a3','store':'#a5c8fa'}
out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="{FONT}">',
       f'<rect width="{W}" height="{H}" fill="#12161c"/>',
       f'<text x="24" y="36" fill="#e6e9ef" font-size="22" font-weight="600">DayWrap Report — workflow canvas</text>',
       f'<text x="24" y="58" fill="#8b93a3" font-size="13">Generated from the deployed n8n workflow · {len(nodes)} nodes · {len(edges)} connections · every path ends in an email</text>']
for a, b in edges:
    dash = ' stroke-dasharray="5 4" stroke="#5a6478"' if (a.startswith('Get ') and b == 'Alert Failure') else ' stroke="#3a4354"'
    out.append(f'<path d="{path(a,b)}" fill="none" stroke-width="1.6"{dash}/>')
for n in layers:
    for name in layers[n]:
        x, y = pos[name]; kind, label = KIND.get(nodes[name], ('code', nodes[name]))
        out.append(f'<rect x="{x}" y="{y}" width="{NW}" height="{NH}" rx="9" fill="{FILL[kind]}" stroke="{STROKE[kind]}" stroke-width="1.4"/>'
                   f'<text x="{x+NW/2}" y="{y+16}" text-anchor="middle" fill="#f2f4f8" font-size="12.5" font-weight="600">{html.escape(name)}</text>'
                   f'<text x="{x+NW/2}" y="{y+30}" text-anchor="middle" fill="{TINT[kind]}" font-size="8.5" font-weight="700" letter-spacing="0.6">{label.upper()}</text>')
# Legend
lx = 24; ly = H - 22
for kind, label in [('trigger','Trigger'),('config','Config'),('branch','Branch'),('code','Code'),('http','HTTP'),('ai','LLM'),('email','Email'),('store','Data table')]:
    out.append(f'<rect x="{lx}" y="{ly-11}" width="14" height="14" rx="5" fill="{FILL[kind]}" stroke="{STROKE[kind]}" stroke-width="1.4"/><text x="{lx+20}" y="{ly}" fill="#aab2c0" font-size="12">{label}</text>')
    lx += 20 + 9 * len(label) + 26
out.append('</svg>')
sys.stdout.write('\n'.join(out))
