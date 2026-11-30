import json
import pathlib
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parent
files = sorted(ROOT.glob("*.drawio"))

problems = []
summary = []

for fp in files:
    raw = fp.read_text(encoding="utf-8")
    size = len(raw.encode("utf-8"))
    try:
        tree = ET.fromstring(raw)
    except ET.ParseError as e:
        problems.append((fp.name, "XML 解析失败: %s" % e))
        continue

    if "<!--" in raw:
        problems.append((fp.name, "含 XML 注释"))

    cells = list(tree.iter("mxCell"))
    ids = {}
    edges = []
    for c in cells:
        cid = c.get("id")
        if cid is None:
            problems.append((fp.name, "mxCell 缺 id"))
            continue
        if cid in ids:
            problems.append((fp.name, "重复 id: %s" % cid))
        ids[cid] = c
        if c.get("edge") == "1":
            edges.append(c)

    for e in edges:
        eid = e.get("id")
        for attr in ("source", "target"):
            v = e.get(attr)
            if v is None:
                problems.append((fp.name, "%s 缺 %s" % (eid, attr)))
            elif v not in ids:
                problems.append((fp.name, "%s 的 %s=%s 不存在" % (eid, attr, v)))
        if e.find("mxGeometry") is None:
            problems.append((fp.name, "%s 缺 mxGeometry" % eid))

    vertices = [c for c in cells if c.get("vertex") == "1"]
    summary.append({
        "file": fp.name,
        "bytes": size,
        "cells": len(ids),
        "vertices": len(vertices),
        "edges": len(edges),
    })

print(json.dumps(summary, ensure_ascii=False, indent=2))
print()
if problems:
    print("PROBLEMS %d" % len(problems))
    for name, msg in problems:
        print("  [%s] %s" % (name, msg))
    raise SystemExit(1)
print("ALL OK  files=%d" % len(files))
