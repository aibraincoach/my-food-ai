# Small, pinned official XLSX projection. No app/DB/provider calls or downloads.
import zipfile, xml.etree.ElementTree as ET, sys, json, statistics, hashlib, math
from pathlib import Path
N = {'x': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
SOURCE_SHA = '518ea282df6e9dc949cbcfff0e95d458ae479ce7b19244fd36e66457939ea77a'
COHORTS = {'soup': ['3804', '3806', '3808'], 'cookedGrain': ['3202', '3204', '3402', '4002', '4004'], 'mixedDish': ['3002', '3004', '3006', '3506']}
def rows(file):
    if hashlib.sha256(file.read_bytes()).hexdigest() != SOURCE_SHA:
        raise ValueError('Official nutrient workbook hash differs')
    with zipfile.ZipFile(file) as z:
        if sum(info.file_size for info in z.infolist()) > 67108864:
            raise ValueError('Workbook expanded-size cap exceeded')
        strings = [''.join(t.itertext()) for t in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('x:si', N)]
        for row in ET.fromstring(z.read('xl/worksheets/sheet1.xml')).findall('x:sheetData/x:row', N)[2:]:
            cells = {}
            for c in row.findall('x:c', N):
                value = c.find('x:v', N)
                value = value.text if value is not None else ''
                cells[''.join(x for x in c.get('r') if x.isalpha())] = strings[int(value)] if c.get('t') == 's' else value
            yield cells

def derive(data):
    groups = {}
    for kind, codes in COHORTS.items():
        selected = [r for r in data if r.get('C') in codes and r.get('E')]
        values = [float(r['E']) for r in selected]
        if len({r['A'] for r in selected}) != len(selected) or not values or any(not math.isfinite(v) or v < 0 for v in values):
            raise ValueError('Invalid cohort identity/energy')
        median = statistics.median(values)
        mad = statistics.median(abs(v - median) for v in values)
        ceiling = math.ceil((median + 6 * mad) / 50) * 50
        groups[kind] = {'categoryCodes': codes, 'count': len(values), 'median': median, 'mad': mad,
                        'max': max(values), 'ceiling': ceiling, 'aboveCeiling': sum(v > ceiling for v in values),
                        'members': [{'foodCode': r['A'], 'kcal100g': float(r['E'])} for r in selected]}
    return {'sourceSha256': SOURCE_SHA,
            'policy': 'ceil((median + 6 * medianAbsoluteDeviation) / 50) * 50; engineering rejection fence, not USDA dietary recommendation',
            'groups': groups}

if __name__ == '__main__':
    # Caller supplies already retained official workbook and EXCLUSIVE new output.
    data = list(rows(Path(sys.argv[1]) / 'nutrients.xlsx'))
    if len(data) != 5431:
        raise ValueError('Official nutrient row count differs')
    output = derive(data)
    with open(sys.argv[2], 'x') as f:
        json.dump(output, f, indent=2)
        f.write('\n')
    print(json.dumps({kind: {k: v for k, v in group.items() if k != 'members'} for kind, group in output['groups'].items()}))
