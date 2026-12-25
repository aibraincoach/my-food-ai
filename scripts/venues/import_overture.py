#!/usr/bin/env python3
"""#1592 / #1225 Step B: import Overture Places food venues into geohash area files.

Run by hand (never from the app):
  python3 scripts/venues/import_overture.py --release 2026-12-16.0 --out /path/to/venues-root
  python3 scripts/venues/import_overture.py --release 2026-12-16.0 --out /tmp/venues-test --bbox 35.64,139.68,35.68,139.72

Writes venues/manifest.json, venues/<release>/tiles/<geohash5>.json.gz and the
licence texts under venues/<release>/licences/. Food places only
(taxonomy.hierarchy[1] = 'food_and_drink'), confidence >= 0.7 by default, with
Overture's own id kept. Re-running the same release changes nothing.
"""
import argparse, gzip, json, math, os, re, struct, sys, time

BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz'
PREFIX = 'venues'
LICENCE_FILES = ['cdla-permissive-2.0.txt', 'apache-2.0.txt', 'foursquare-notice.txt']
EN_COUNTRY_NAMES = {
    'CA': 'Canada', 'US': 'United States', 'JP': 'Japan', 'ID': 'Indonesia',
    'VN': 'Vietnam', 'TH': 'Thailand', 'MY': 'Malaysia', 'SG': 'Singapore',
}


def repo_root():
    return os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


_ALLOWED_VENUE_TYPES = None


def allowed_venue_types():
    global _ALLOWED_VENUE_TYPES
    if _ALLOWED_VENUE_TYPES is not None:
        return _ALLOWED_VENUE_TYPES
    path = os.path.join(repo_root(), 'state', 'plan', 'VENUE-TYPES-JP-MY-20261225.tsv')
    types = set()
    with open(path, 'r', encoding='utf-8') as handle:
        header = handle.readline()
        if not header.startswith('type\t'):
            sys.exit(f'{path} must list approved venue types')
        for line in handle:
            row = line.strip().split('\t')
            if row and row[0]:
                types.add(row[0])
    if not types:
        sys.exit(f'{path} must list approved venue types')
    _ALLOWED_VENUE_TYPES = types
    return types


def require_known_venue_type(category):
    if not category or category not in allowed_venue_types():
        sys.exit(f'Unknown venue type not on approved list: {category!r}')


def load_notice_country_codes():
    path = os.path.join(repo_root(), 'src/lib/venues/venue-data-countries.json')
    with open(path, 'r', encoding='utf-8') as handle:
        codes = json.load(handle)
    if not isinstance(codes, list) or not codes:
        sys.exit('venue-data-countries.json must be a non-empty JSON list')
    normalised = [str(code).strip().upper() for code in codes]
    if any(not re.fullmatch(r'[A-Z]{2}', code) for code in normalised):
        sys.exit('venue-data-countries.json must contain two-letter country codes')
    return sorted(set(normalised))


def format_filtered_notice(codes):
    names = [EN_COUNTRY_NAMES.get(code, code) for code in sorted(set(codes))]
    if not names:
        country_text = 'the selected region'
    elif len(names) == 1:
        country_text = names[0]
    elif len(names) == 2:
        country_text = f'{names[0]} and {names[1]}'
    else:
        country_text = ', '.join(names[:-1]) + f' and {names[-1]}'
    return (
        'This data is a filtered subset of Overture Maps Places: only food and drink places '
        f'with confidence >= 0.7 in {country_text}, re-tiled for the app.'
    )


def encode_geohash(lat, lng, precision=5):
    lat_min, lat_max, lng_min, lng_max = -90.0, 90.0, -180.0, 180.0
    even, bit, ch, out = True, 0, 0, []
    while len(out) < precision:
        if even:
            mid = (lng_min + lng_max) / 2
            if lng >= mid:
                ch = (ch << 1) | 1; lng_min = mid
            else:
                ch <<= 1; lng_max = mid
        else:
            mid = (lat_min + lat_max) / 2
            if lat >= mid:
                ch = (ch << 1) | 1; lat_min = mid
            else:
                ch <<= 1; lat_max = mid
        even = not even
        bit += 1
        if bit == 5:
            out.append(BASE32[ch]); bit = 0; ch = 0
    return ''.join(out)


def parse_point(blob):
    if not isinstance(blob, (bytes, bytearray)) or len(blob) < 21:
        return None
    order = '<' if blob[0] == 1 else '>'
    if struct.unpack(order + 'I', blob[1:5])[0] != 1:
        return None
    x, y = struct.unpack(order + 'dd', blob[5:21])
    if not (-180 <= x <= 180 and -90 <= y <= 90):
        return None
    return y, x


def write_if_changed(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if os.path.exists(path):
        with open(path, 'rb') as handle:
            if handle.read() == data:
                return False
    tmp = path + '.tmp'
    with open(tmp, 'wb') as handle:
        handle.write(data)
    os.replace(tmp, path)
    return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--check-type', help='Exit non-zero when a type is not on the approved venue-type list (tests).')
    parser.add_argument('--release')
    parser.add_argument('--out')
    parser.add_argument('--confidence', type=float, default=0.7)
    parser.add_argument('--countries', default=','.join(load_notice_country_codes()))
    parser.add_argument('--bbox', help='minlat,minlng,maxlat,maxlng (overrides --countries)')
    parser.add_argument('--points-file', help='JSON list of {lat,lng}: import a small box around each point')
    parser.add_argument('--threads', type=int, default=2)
    args = parser.parse_args()
    if args.check_type is not None:
        require_known_venue_type(args.check_type)
        return
    if not args.release or not args.out:
        sys.exit('--release and --out are required unless --check-type is used')
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}\.\d+', args.release): sys.exit('release must look like 2026-12-16.0')
    if args.confidence < 0 or args.confidence > 1:
        sys.exit('confidence must be between 0 and 1')
    points = None
    if args.points_file:
        with open(args.points_file, 'r', encoding='utf-8') as handle:
            points = json.load(handle)
        if not isinstance(points, list) or not points:
            sys.exit('points file must be a non-empty JSON list')
    bbox = None
    if args.bbox:
        parts = [float(x) for x in args.bbox.split(',')]
        if len(parts) != 4 or parts[0] >= parts[2] or parts[1] >= parts[3]:
            sys.exit('bbox must be minlat,minlng,maxlat,maxlng')
        bbox = parts
    countries = [c.strip().upper() for c in args.countries.split(',') if c.strip()]
    if any(not re.fullmatch(r'[A-Z]{2}', c) for c in countries): sys.exit('countries must be two-letter codes')
    if not countries and not bbox and not points:
        sys.exit('countries, bbox or points file required')
    countries = sorted(set(countries))

    try:
        import duckdb
    except ImportError:
        sys.exit('python duckdb is required for the Overture import')
    con = duckdb.connect()
    con.execute(f"SET enable_progress_bar=false; SET threads={args.threads}; SET memory_limit='4GB';")
    con.execute('INSTALL httpfs; LOAD httpfs;')
    glob = f's3://overturemaps-us-west-2/release/{args.release}/theme=places/type=place/*.parquet'
    base_where = ["taxonomy.hierarchy[1] = 'food_and_drink'", f'confidence >= {args.confidence}', "names.primary is not null", "length(trim(names.primary)) > 0"]
    # Points are queried one box at a time so parquet row-group pruning skips most files.
    boxes = None
    if points:
        boxes = [(float(pt['lat']), float(pt['lng'])) for pt in points]
    started = time.time()
    tiles, count, seen_countries, seen_sources = {}, 0, set(), set()
    seen_ids = set()
    def consume(where):
        nonlocal count
        cursor = con.execute(f"""
          select id, names.primary as name, taxonomy.primary as category,
                 addresses[1].freeform as address, addresses[1].country as country,
                 confidence, geometry, sources[1].dataset as source
          from read_parquet('{glob}')
          where {' and '.join(where)}
        """)
        while True:
            batch = cursor.fetchmany(5000)
            if not batch:
                break
            for row in batch:
                process_row(row)

    def process_row(row):
        nonlocal count
        if row[0] in seen_ids:
            return
        seen_ids.add(row[0])
        pid, name, category, address, country, confidence, geometry, source = row
        require_known_venue_type(category)
        point = parse_point(geometry)
        if point is None or not isinstance(pid, str) or not pid:
            return
        lat, lng = point
        if bbox and not (bbox[0] <= lat <= bbox[2] and bbox[1] <= lng <= bbox[3]):
            return
        if points and not any(abs(lat - float(pt['lat'])) <= 0.003 and abs(lng - float(pt['lng'])) <= 0.003 / max(0.2, math.cos(math.radians(float(pt['lat'])))) for pt in points):
            return
        if country:
            seen_countries.add(country)
        if source:
            seen_sources.add(source)
        tile = encode_geohash(lat, lng, 5)
        tiles.setdefault(tile, []).append({
            'id': pid,
            'name': name.strip(),
            'category': category,
            'address': address,
            'lat': lat,
            'lng': lng,
            'confidence': confidence,
            'source': source,
        })
        count += 1

    if boxes:
        for plat, plng in boxes:
            dlng = 0.003 / max(0.2, math.cos(math.radians(plat)))
            consume(base_where + [f'bbox.xmax >= {plng - dlng} and bbox.xmin <= {plng + dlng} and bbox.ymax >= {plat - 0.003} and bbox.ymin <= {plat + 0.003}'])
    elif bbox:
        consume(base_where + [f'bbox.xmax >= {bbox[1]} and bbox.xmin <= {bbox[3]} and bbox.ymax >= {bbox[0]} and bbox.ymin <= {bbox[2]}'])
    else:
        consume(base_where + ['addresses[1].country in (' + ','.join("'" + c + "'" for c in countries) + ')'])

    if bbox or points:
        notice_countries = sorted(seen_countries)
    else:
        notice_countries = countries
    filtered_notice = format_filtered_notice(notice_countries)

    release_dir = os.path.join(args.out, PREFIX, args.release)
    written_tiles = 0
    for tile in sorted(tiles):
        rows = sorted(tiles[tile], key=lambda r: r['id'])
        data = gzip.compress(json.dumps(rows, ensure_ascii=False, separators=(',', ':')).encode('utf-8'), mtime=0)
        if write_if_changed(os.path.join(release_dir, 'tiles', tile + '.json.gz'), data):
            written_tiles += 1

    licence_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'licences')
    for name in LICENCE_FILES:
        with open(os.path.join(licence_dir, name), 'rb') as handle:
            write_if_changed(os.path.join(release_dir, 'licences', name), handle.read())
    write_if_changed(os.path.join(release_dir, 'licences', 'FILTERED-DATA.txt'), (filtered_notice + '\n').encode('utf-8'))

    manifest_path = os.path.join(args.out, PREFIX, 'manifest.json')
    existing = None
    if os.path.exists(manifest_path):
        try:
            with open(manifest_path, 'r', encoding='utf-8') as handle:
                existing = json.load(handle)
        except Exception:
            existing = None
    identity = {
        'release': args.release,
        'partial': bool(points or bbox),
        'confidence_min': args.confidence,
        'tile_precision': 5,
        'count': count,
        'countries': sorted(seen_countries),
        'sources': sorted(seen_sources),
    }
    imported_at = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    if existing and all(existing.get(k) == v for k, v in identity.items()):
        imported_at = existing.get('imported_at', imported_at)
    manifest = {
        **identity,
        'imported_at': imported_at,
        'licence': 'CDLA-Permissive-2.0 + Apache-2.0 (Foursquare NOTICE); see licences/',
        'filtered_notice': filtered_notice,
    }
    manifest_bytes = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
    manifest_changed = write_if_changed(manifest_path, manifest_bytes)
    print(json.dumps({
        'release': args.release,
        'out': args.out,
        'count': count,
        'tiles': len(tiles),
        'tiles_written': written_tiles,
        'manifest_changed': manifest_changed,
        'elapsed_s': round(time.time() - started, 1),
    }))


if __name__ == '__main__':
    main()
