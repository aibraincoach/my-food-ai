#!/usr/bin/env python3
"""Turns the published food tables of USDA, the UK and Canada into one file of records (#1985).

Usage: build.py SOURCE_DIR OUT.jsonl
SOURCE_DIR holds foundation.json, fndds.json, sr/ (CSV files), cofid.xlsx and cnf/ (CSV files), as published.
Values stay as published, per 100 g, but for one: USDA works carbohydrate out by subtraction, so a raw meat can come out a little
below 0, and that is stored as 0. A value the table doesn't give is absent, never 0. Standard library only.

Which published column each number comes from:
  calories  USDA 1008, else 2047, else 2048 | UK Energy (kcal), factors 4/9/3.75/7 | Canada 208
  carbs     USDA by difference, fibre included | UK available, as monosaccharides, fibre not included | Canada by difference, fibre included
  fibre     USDA 1079 | UK AOAC only; the older NSP figure is lower and not comparable | Canada 291
Japan's table is already in jp_foods: calories from its own factors, carbs by difference.
"""
import csv, hashlib, json, os, re, sys, zipfile
import xml.etree.ElementTree as ET

LEFT_OUT = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "left-out.json"), encoding="utf-8"))
# The nutrients the app stores and shows, by USDA nutrient id.
KEEP = {1003, 1004, 1005, 1008, 2047, 2048, 1079, 2000, 1063, 1093, 1018, 1051, 1057, 1087, 1089, 1090, 1091, 1092, 1095, 1098, 1101, 1103, 1104,
        1105, 1106, 1109, 1110, 1114, 1162, 1165, 1166, 1167, 1175, 1177, 1178, 1180, 1185, 1186, 1190, 1253, 1258, 1292, 1293}
MACROS = (1003, 1004, 1005)
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

def record(table, release, ref, name, group, nutrients, marks=None, portions=None, other=None):
    return {"table": table, "release": release, "record": ref, "name": " ".join(name.split()), "other_names": other or None, "food_group": group,
            "nutrients": {str(k): nutrients[k] for k in sorted(nutrients)}, "marks": marks or {}, "portions": portions or []}

def usda_json(path, key, table, release):
    for food in json.load(open(path, encoding="utf-8"))[key]:
        n = {x["nutrient"]["id"]: x["amount"] for x in food["foodNutrients"] if x["nutrient"]["id"] in KEEP and x.get("amount") is not None}
        category = food.get("foodCategory") or {}
        group = category.get("description") if isinstance(category, dict) else category
        group = group or (food.get("wweiaFoodCategory") or {}).get("wweiaFoodCategoryDescription")
        other = "; ".join(a["value"] for a in food.get("foodAttributes", []) if (a.get("foodAttributeType") or {}).get("id") in (1001,) and a.get("value"))
        portions = [{"amount": p.get("amount", p.get("value")), "gramWeight": p["gramWeight"], "measureUnit": {"name": (p.get("measureUnit") or {}).get("name")},
                     **({"modifier": p["modifier"]} if p.get("modifier") else {}), **({"portionDescription": p["portionDescription"]} if p.get("portionDescription") else {})}
                    for p in food.get("foodPortions", []) if p.get("gramWeight")]
        yield record(table, release, str(food["fdcId"]), food["description"], group, n, portions=portions, other=other)

def rows(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)

def usda_sr(folder, release):
    at = lambda name: os.path.join(folder, name)
    categories = {r["id"]: r["description"] for r in rows(at("food_category.csv"))}
    units = {r["id"]: r["name"] for r in rows(at("measure_unit.csv"))}
    nutrients, portions = {}, {}
    for r in rows(at("food_nutrient.csv")):
        if int(r["nutrient_id"]) in KEEP and r["amount"] != "": nutrients.setdefault(r["fdc_id"], {})[int(r["nutrient_id"])] = float(r["amount"])
    for r in rows(at("food_portion.csv")):
        if float(r["gram_weight"] or 0) > 0:
            portions.setdefault(r["fdc_id"], []).append({"amount": float(r["amount"] or 0), "gramWeight": float(r["gram_weight"]), "measureUnit": {"name": units.get(r["measure_unit_id"])},
                **({"modifier": r["modifier"]} if r["modifier"] else {}), **({"portionDescription": r["portion_description"]} if r["portion_description"] else {})})
    for r in rows(at("food.csv")):
        if r["data_type"] == "sr_legacy_food":
            yield record("usda-sr", release, r["fdc_id"], r["description"], categories.get(r["food_category_id"]), nutrients.get(r["fdc_id"], {}), portions=portions.get(r["fdc_id"]))

def workbook(path):
    z = zipfile.ZipFile(path)
    shared = ["".join(t.text or "" for t in s.iter(NS + "t")) for s in ET.fromstring(z.read("xl/sharedStrings.xml"))]
    links = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    for sheet in ET.fromstring(z.read("xl/workbook.xml")).iter(NS + "sheet"):
        target = links[sheet.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")].lstrip("/").removeprefix("xl/")
        def read(target=target):
            for row in ET.fromstring(z.read("xl/" + target)).iter(NS + "row"):
                cells = {}
                for c in row.iter(NS + "c"):
                    v = c.find(NS + "v")
                    if v is None: continue
                    letters, column = re.match("[A-Z]+", c.get("r")).group(), 0
                    for letter in letters: column = column * 26 + ord(letter) - 64
                    cells[column - 1] = shared[int(v.text)] if c.get("t") == "s" else v.text
                yield cells
        yield sheet.get("name"), read

UK = {"PROT": 1003, "FAT": 1004, "CHO": 1005, "KCALS": 1008, "AOACFIB": 1079, "TOTSUG": 2000, "NA": 1093, "WATER": 1051, "ALCO": 1018, "SATFOD": 1258, "MONOFOD": 1292, "POLYFOD": 1293,
      "CHOL": 1253, "K": 1092, "CA": 1087, "MG": 1090, "P": 1091, "FE": 1089, "CU": 1098, "ZN": 1095, "MN": 1101, "SE": 1103, "RET": 1105, "VITD": 1114, "VITE": 1109, "VITK1": 1185,
      "THIA": 1165, "RIBO": 1166, "NIAC": 1167, "VITB6": 1175, "VITB12": 1178, "FOLT": 1177, "VITC": 1162}
def uk(path, release, skipped):
    foods, found = {}, set()
    for name, read in workbook(path):
        if name.split(" ")[0] not in ("1.3", "1.4", "1.5"): continue
        columns = None
        for i, row in enumerate(read()):
            if i == 1:
                columns = {c: UK[code] for c, code in row.items() if code in UK}; found |= {row[c] for c in columns}
            if i < 3 or not re.fullmatch(r"\d\d-\d{3,4}", row.get(0, "")): continue
            food = foods.setdefault(row[0], {"name": row[1], "group": row.get(3, ""), "n": {}, "m": {}})
            for c, nid in columns.items():
                value = row.get(c, "").strip()
                if value == "Tr": food["m"][str(nid)] = "trace"
                elif value == "N": food["m"][str(nid)] = "not_measured"
                elif value:
                    number = float(value.strip("()"))
                    if number >= 0: food["n"][nid] = number
    if found != set(UK): raise SystemExit("The UK file has changed: missing " + ", ".join(sorted(set(UK) - found)))
    for ref, food in foods.items():
        # Alcoholic drinks (group Q) are per 100 ml, most without a density. "Weighed with" counts bone, shell or skin in the weight.
        if food["group"].startswith("Q"): skipped["uk: alcoholic drink, per 100 ml"] = skipped.get("uk: alcoholic drink, per 100 ml", 0) + 1; continue
        if re.search(r"weighed (with|as)", food["name"], re.I): skipped["uk: weighed with waste"] = skipped.get("uk: weighed with waste", 0) + 1; continue
        yield record("uk", release, ref, food["name"], food["group"], food["n"], food["m"])

def canada(folder, release, numbers):
    at = lambda name: os.path.join(folder, name)
    # Records with a USDA number repeat USDA's figures, so they add nothing.
    own = {r["Food_Code"]: r for r in rows(at("food_name.csv")) if not r["USDA_NDB_Code"].strip()}
    values = {}
    for r in rows(at("nutrient_amount.csv")):
        nid = numbers.get(r["Nutrient_Code"])
        if r["Food_Code"] in own and nid in KEEP and r["Nutrient_Amount"] != "": values.setdefault(r["Food_Code"], {})[nid] = float(r["Nutrient_Amount"])
    for code, r in own.items():
        yield record("canada", release, code, r["Food_Description_EN"], r["CNF_Food_Group_Code"], values.get(code, {}), other=r["Alternate_Description_EN"].strip())

def main(source, out):
    at = lambda name: os.path.join(source, name)
    skipped, seen, counts = {}, set(), {}
    numbers = {r["nutrient_nbr"].removesuffix(".0"): int(r["id"]) for r in rows(at("sr/nutrient.csv")) if r["nutrient_nbr"]}
    tables = [usda_json(at("foundation.json"), "FoundationFoods", "usda-foundation", "2026-10"), usda_json(at("fndds.json"), "SurveyFoods", "usda-fndds", "2024-10"),
              usda_sr(at("sr"), "2018-04"), uk(at("cofid.xlsx"), "2021", skipped), canada(at("cnf"), "2026", numbers)]
    left_out = {(x["table"], x["record"]) for x in LEFT_OUT}
    with open(out, "w", encoding="utf-8") as f:
        for table in tables:
            for r in table:
                key, n = (r["table"], r["record"]), r["nutrients"]
                if key in seen: raise SystemExit(f"Two records for {key}")
                seen.add(key)
                why = ("on the left-out list" if key in left_out else "no calories" if not {"1008", "2047", "2048"} & n.keys()
                       else "a macro is unknown" if any(str(m) not in n and r["marks"].get(str(m)) != "trace" for m in MACROS) else None)
                if why: skipped[f"{r['table']}: {why}"] = skipped.get(f"{r['table']}: {why}", 0) + 1; continue
                if n.get("1005", 0) < 0: n["1005"] = 0
                counts[r["table"]] = counts.get(r["table"], 0) + 1
                r["sha256"] = hashlib.sha256(json.dumps(r, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
                f.write(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n")
    missing = left_out - seen
    if missing: raise SystemExit(f"Left-out records that no longer exist: {sorted(missing)}")
    print(json.dumps({"kept": counts, "left out": skipped}, indent=1))

if __name__ == "__main__": main(*sys.argv[1:3])
