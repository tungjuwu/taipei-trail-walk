"""從 Overture Maps 交通路網（OSM 衍生）抓步行路網，依站點順序計算最短路徑，寫回 public/data/routes.json 的 path 欄位。
用法：pip install -r scripts/requirements.txt && python3 scripts/build_routes.py
資料授權：© OpenStreetMap contributors（ODbL），經 Overture Maps Foundation 發布。"""
import heapq, json, math

DATA = 'public/data/routes.json'

def dist(a, b):
    r = math.pi / 180
    dlat, dlng = (b[1]-a[1])*r, (b[0]-a[0])*r
    h = math.sin(dlat/2)**2 + math.cos(a[1]*r)*math.cos(b[1]*r)*math.sin(dlng/2)**2
    return 2*6371000*math.asin(math.sqrt(h))

RELEASE = '2026-12-16.0'
SKIP = {'motorway', 'trunk'}

TRAIL = {'footway', 'path', 'steps', 'track', 'pedestrian'}

def fetch_graph(stops, mountain=False, pad=0.004):
    """從 Overture Maps（OSM 衍生，ODbL）S3 讀取範圍內道路段，以共用頂點建圖。"""
    import pyarrow.dataset as ds, pyarrow.fs as pfs, pyarrow.compute as pc
    from shapely import wkb
    s, n = min(p['lat'] for p in stops)-pad, max(p['lat'] for p in stops)+pad
    w, e = min(p['lng'] for p in stops)-pad, max(p['lng'] for p in stops)+pad
    fs = pfs.S3FileSystem(anonymous=True, region='us-west-2')
    d = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment/', filesystem=fs, format='parquet')
    f = (pc.field('bbox', 'xmin') < e) & (pc.field('bbox', 'xmax') > w) & (pc.field('bbox', 'ymin') < n) & (pc.field('bbox', 'ymax') > s) & (pc.field('subtype') == 'road')
    nodes, adj, trail_nodes = {}, {}, set()
    for r in d.to_table(columns=['class', 'geometry'], filter=f).to_pylist():
        if r['class'] in SKIP: continue
        # 偏好步道與巷弄：大馬路加權，讓路線走得舒服
        # 山徑：強烈偏好步道；文化徑：避開大馬路
        if mountain: cost = 1.0 if r['class'] in TRAIL else 3.0
        else: cost = 1.6 if r['class'] in ('primary', 'secondary') else 1.0
        pts = [(round(x, 7), round(y, 7)) for x, y in wkb.loads(r['geometry']).coords]
        for a, b in zip(pts, pts[1:]):
            nodes[a] = a; nodes[b] = b
            if r['class'] in TRAIL: trail_nodes.update((a, b))
            dd = dist(a, b)
            adj.setdefault(a, []).append((b, dd, dd*cost)); adj.setdefault(b, []).append((a, dd, dd*cost))
    return nodes, adj, trail_nodes

def nearest(nodes, candidates, p):
    return min(candidates, key=lambda n: dist(nodes[n], p))

def shortest(nodes, adj, a, b):
    best, prev, pq = {a: 0}, {}, [(0, a)]
    while pq:
        c, u = heapq.heappop(pq)
        if u == b: break
        if c > best[u]: continue
        for v, _, w in adj[u]:
            if c + w < best.get(v, 1e18):
                best[v] = c + w; prev[v] = u; heapq.heappush(pq, (c + w, v))
    if b not in prev and a != b: raise RuntimeError('找不到路徑')
    path = [b]
    while path[-1] != a: path.append(prev[path[-1]])
    return path[::-1]

def main():
    data = json.load(open(DATA, encoding='utf8'))
    for route in data['routes']:
        stops = route['stops']
        mountain = route['kind'] == 'mountain'
        nodes, adj, trail_nodes = fetch_graph(stops, mountain)
        snap = trail_nodes if mountain and trail_nodes else adj.keys()
        coords, total = [], 0.0
        for s1, s2 in zip(stops, stops[1:]):
            a = nearest(nodes, snap, (s1['lng'], s1['lat'])); b = nearest(nodes, snap, (s2['lng'], s2['lat']))
            seg = [nodes[n] for n in shortest(nodes, adj, a, b)]
            if coords and coords[-1] == seg[0]: seg = seg[1:]
            coords += seg
        total = sum(dist(p, q) for p, q in zip(coords, coords[1:]))
        route['path'] = [[round(x, 6), round(y, 6)] for x, y in coords]
        route['distanceKm'] = round(total / 1000, 1)
        # 步行速度（公尺/分）＋每站停留聽解說的時間
        pace, dwell = (40, 4) if route['kind'] == 'mountain' else (70, 5)
        route['minutes'] = int(round((total / pace + dwell * len(stops)) / 5) * 5)
        print(f"{route['id']}: {len(coords)} 點, {total:.0f} m, 約 {route['minutes']} 分")
    json.dump(data, open(DATA, 'w', encoding='utf8'), ensure_ascii=False, indent=2)

if __name__ == '__main__':
    main()
