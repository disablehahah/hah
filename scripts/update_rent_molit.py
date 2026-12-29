#!/usr/bin/env python3
"""Monthly MOLIT (data.go.kr) real-transaction studio rent updater for Jiptalk."""
import json
import os
import statistics
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta

MOLIT_API_KEY = os.environ.get("MOLIT_API_KEY", "").strip()
SUPABASE_URL = os.environ.get("SUPABASE_URL", "https://herxppjfthlixhfqybfy.supabase.co").rstrip("/")
SUPABASE_SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()

# Representative campus -> 5-digit MOLIT LAWD_CD (expandable)
CAMPUS_LAWD = {
    "snu": ("11620", "관악구"),
    "yonsei": ("11410", "서대문구"),
    "ewha": ("11410", "서대문구"),
    "korea": ("11290", "성북구"),
    "skku": ("11110", "종로구"),
    "hanyang": ("11200", "성동구"),
    "cau": ("11590", "동작구"),
    "khu": ("11230", "동대문구"),
    "hufs": ("11230", "동대문구"),
    "konkuk": ("11215", "광진구"),
    "sejong": ("11215", "광진구"),
    "hongik": ("11440", "마포구"),
    "sogang": ("11440", "마포구"),
    "sookmyung": ("11170", "용산구"),
    "ajou": ("41117", "수원 영통구"),
    "inha": ("28177", "인천 미추홀구"),
    "inu": ("28185", "인천 연수구"),
    "gachon": ("41131", "성남 수정구"),
    "cwnu": ("48121", "창원 의창구"),
    "pnu": ("26410", "부산 금정구"),
    "pknu": ("26290", "부산 남구"),
    "knu": ("27230", "대구 북구"),
    "cnu": ("30200", "대전 유성구"),
    "kaist": ("30200", "대전 유성구"),
    "jnu": ("29170", "광주 북구"),
    "jbnu": ("52113", "전주 덕진구"),
    "kangwon": ("51110", "춘천시"),
    "jeju": ("50110", "제주시"),
}

ENDPOINT = "https://apis.data.go.kr/1613000/RTMSDataSvcRHRent/getRTMSDataSvcRHRent"


def fetch_month_rents(lawd_cd: str, deal_ymd: str) -> list[float]:
    if not MOLIT_API_KEY:
        return []
    params = urllib.parse.urlencode({
        "serviceKey": MOLIT_API_KEY,
        "LAWD_CD": lawd_cd,
        "DEAL_YMD": deal_ymd,
        "numOfRows": "500",
        "pageNo": "1",
    })
    url = f"{ENDPOINT}?{params}"
    try:
        with urllib.request.urlopen(url, timeout=15) as resp:
            xml_bytes = resp.read()
    except Exception as exc:
        print(f"[warn] {lawd_cd} {deal_ymd}: {exc}")
        return []

    root = ET.fromstring(xml_bytes)
    rents = []
    for item in root.findall(".//item"):
        try:
            area = float((item.findtext("excluUseAr") or "0").strip())
            dep = int((item.findtext("deposit") or "0").replace(",", "").strip())
            monthly = int((item.findtext("monthlyRent") or "0").replace(",", "").strip())
            ctype = (item.findtext("contractType") or "").strip()
        except ValueError:
            continue
        # Unified Jiptalk standard: studio <= 23m2, deposit <= 2,000 (10k KRW), new monthly contract
        if monthly > 0 and area <= 23.0 and dep <= 2000 and ctype != "갱신":
            rents.append(float(monthly))
    return rents


def upsert_supabase(rows: list[dict]) -> None:
    if not SUPABASE_SERVICE_KEY or not rows:
        print("[skip] missing SUPABASE_SERVICE_KEY or no rows")
        return
    req = urllib.request.Request(
        f"{SUPABASE_URL}/rest/v1/jt_rent_refs",
        data=json.dumps(rows).encode("utf-8"),
        headers={
            "apikey": SUPABASE_SERVICE_KEY,
            "Authorization": f"Bearer {SUPABASE_SERVICE_KEY}",
            "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        print(f"[ok] upserted {len(rows)} rows (HTTP {resp.status})")


def main() -> None:
    if not MOLIT_API_KEY:
        print("[error] MOLIT_API_KEY is required")
        raise SystemExit(1)

    now = datetime.utcnow()
    months = []
    for back in range(1, 4):
        d = now - timedelta(days=30 * back)
        ym = d.strftime("%Y%m")
        if ym not in months:
            months.append(ym)

    cache: dict[str, list[float]] = {}
    rows = []
    period_label = f"{months[-1][2:4]}.{months[-1][4:]}~{months[0][2:4]}.{months[0][4:]}"
    for cid, (lawd, label) in CAMPUS_LAWD.items():
        if lawd not in cache:
            vals = []
            for ym in months:
                vals.extend(fetch_month_rents(lawd, ym))
            cache[lawd] = vals
        vals = cache[lawd]
        if len(vals) >= 5:
            med = int(round(statistics.median(vals)))
            rows.append({
                "campus_id": cid,
                "one_val": f"{med}만",
                "dep_val": "2,000만↓",
                "scope": "구",
                "src": f"국토부 시군구 실거래 · {label} ({period_label}, 자동 갱신)",
            })
            print(f"{cid}: {med}만 (n={len(vals)})")
    upsert_supabase(rows)


if __name__ == "__main__":
    main()
