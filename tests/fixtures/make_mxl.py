"""Builds satb-synthetic.mxl from satb-synthetic.musicxml with Python's zipfile,
so the importer's ZIP reader is tested against an independent ZIP writer.
Fixed timestamps keep the output byte-identical. Run from the repository root:
    python3 tests/fixtures/make_mxl.py
"""
import pathlib
import zipfile

HERE = pathlib.Path(__file__).parent
CONTAINER = """<?xml version="1.0" encoding="UTF-8"?>
<container><rootfiles><rootfile full-path="score/satb.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>
"""
STAMP = (2026, 12, 25, 0, 0, 0)

def entry(name, data, method):
    info = zipfile.ZipInfo(name, STAMP)
    info.compress_type = method
    info.external_attr = 0o644 << 16
    return info, data

with zipfile.ZipFile(HERE / "satb-synthetic.mxl", "w") as z:
    for info, data in [
        entry("mimetype", b"application/vnd.recordare.musicxml", zipfile.ZIP_STORED),
        entry("META-INF/container.xml", CONTAINER.encode(), zipfile.ZIP_DEFLATED),
        entry("score/satb.musicxml", (HERE / "satb-synthetic.musicxml").read_bytes(), zipfile.ZIP_DEFLATED),
    ]:
        z.writestr(info, data)
