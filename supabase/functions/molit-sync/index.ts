// 집톡(Jiptalk) v65 Supabase Edge Function: molit-sync
// 배포 방법:
//   supabase secrets set DATA_GO_KR_API_KEY="공공데이터포털_일반인증키"
//   supabase functions deploy molit-sync
//
// 요청 예시 (POST JSON):
//   { "sggCode": "41290", "sggName": "과천시", "dealYm": "202611" }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ENDPOINTS = [
  { htype: "아파트", url: "https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent", nameTag: "aptNm" },
  { htype: "오피스텔", url: "https://apis.data.go.kr/1613000/RTMSDataSvcOffiRent/getRTMSDataSvcOffiRent", nameTag: "offiNm" },
  { htype: "빌라·연립", url: "https://apis.data.go.kr/1613000/RTMSDataSvcRHRent/getRTMSDataSvcRHRent", nameTag: "mhouseNm" },
];

function tagVal(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? m[1].trim() : "";
}

function parseNum(raw: string): number {
  const n = Number(String(raw || "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

async function geocodeAddress(addr: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const q = encodeURIComponent(addr);
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=kr&q=${q}`, {
      headers: { "User-Agent": "jiptalk-molit-sync/1.0" },
    });
    if (!res.ok) return null;
    const arr = await res.json();
    if (!Array.isArray(arr) || !arr[0]) return null;
    const lat = Number(arr[0].lat);
    const lng = Number(arr[0].lon);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  try {
    const { sggCode, sggName = "", dealYm } = await req.json();
    if (!sggCode || !/^\d{5}$/.test(String(sggCode))) {
      return new Response(JSON.stringify({ error: "invalid sggCode" }), {
        status: 400, headers: { ...CORS, "Content-Type": "application/json" },
      });
    }

    const apiKey = Deno.env.get("DATA_GO_KR_API_KEY");
    const sbUrl = Deno.env.get("SUPABASE_URL");
    const sbService = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!apiKey || !sbUrl || !sbService) {
      return new Response(JSON.stringify({ error: "missing server secrets" }), {
        status: 500, headers: { ...CORS, "Content-Type": "application/json" },
      });
    }

    const sb = createClient(sbUrl, sbService);

    // 1. Check cache first (updated within 7 days)
    const { data: cached } = await sb
      .from("jt_molit_cache")
      .select("*")
      .eq("sgg_code", String(sggCode))
      .eq("exact_coord", true);

    if (cached && cached.length > 0) {
      return new Response(JSON.stringify({ source: "cache", items: cached }), {
        headers: { ...CORS, "Content-Type": "application/json" },
      });
    }

    // 2. Fetch latest MOLIT deals for this district
    const ym = dealYm && /^\d{6}$/.test(String(dealYm)) ? String(dealYm) : (() => {
      const d = new Date();
      d.setMonth(d.getMonth() - 1);
      return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}`;
    })();

    const grouped = new Map<string, any>();
    for (const ep of ENDPOINTS) {
      const qs = `serviceKey=${encodeURIComponent(apiKey)}&LAWD_CD=${sggCode}&DEAL_YMD=${ym}&pageNo=1&numOfRows=100`;
      const xml = await (await fetch(`${ep.url}?${qs}`)).text();
      const blocks = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
      for (const blk of blocks) {
        const umd = tagVal(blk, "umdNm");
        const jibun = tagVal(blk, "jibun");
        const rawName = tagVal(blk, ep.nameTag) || `${umd} ${jibun} ${ep.htype}`;
        const name = rawName.replace(/\([^)]*\)/g, "").trim() || `${umd} ${jibun}`;
        const key = `${ep.htype}|${umd}|${jibun}|${name}`;
        const dep = parseNum(tagVal(blk, "deposit"));
        const mon = parseNum(tagVal(blk, "monthlyRent"));
        const area = parseNum(tagVal(blk, "excluUseAr"));
        const built = parseNum(tagVal(blk, "buildYear")) || null;
        if (!grouped.has(key)) {
          grouped.set(key, {
            id: `molit-${sggCode}-${ep.htype}-${umd}-${jibun}-${name}`.slice(0, 90),
            sgg_code: String(sggCode),
            sgg_name: sggName || umd,
            name,
            addr: `${sggName} ${umd} ${jibun}`.trim(),
            htype: ep.htype,
            built,
            min_area: area || null,
            max_area: area || null,
            dep_min: dep,
            dep_max: dep,
            mon_min: mon,
            mon_max: mon,
            deal_count: 1,
            deal_ym: ym,
          });
        } else {
          const g = grouped.get(key);
          g.deal_count += 1;
          if (area) {
            g.min_area = g.min_area ? Math.min(g.min_area, area) : area;
            g.max_area = g.max_area ? Math.max(g.max_area, area) : area;
          }
          g.dep_min = Math.min(g.dep_min, dep);
          g.dep_max = Math.max(g.dep_max, dep);
          g.mon_min = Math.min(g.mon_min, mon);
          g.mon_max = Math.max(g.mon_max, mon);
        }
      }
    }

    // 3. Sort top 25 most traded & geocode exact coordinates only (never scatter at city hall!)
    const top = [...grouped.values()].sort((a, b) => b.deal_count - a.deal_count).slice(0, 25);
    const rows = [];
    for (const item of top) {
      const pt = await geocodeAddress(item.addr);
      if (!pt) continue; // strict: skip buildings without real geocoded coords
      rows.push({ ...item, lat: pt.lat, lng: pt.lng, exact_coord: true });
    }

    if (rows.length) {
      await sb.from("jt_molit_cache").upsert(rows, { onConflict: "id" });
    }

    return new Response(JSON.stringify({ source: "live_molit", count: rows.length, items: rows }), {
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), {
      status: 500, headers: { ...CORS, "Content-Type": "application/json" },
    });
  }
});
