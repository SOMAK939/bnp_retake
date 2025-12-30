import {
  TextractClient,
  StartDocumentAnalysisCommand,
  GetDocumentAnalysisCommand
} from "@aws-sdk/client-textract";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

const REGION = process.env.AWS_REGION || "ap-south-1";
const textract = new TextractClient({ region: REGION });
const s3 = new S3Client({ region: REGION });

const CANONICAL_HEADERS = [
  "TradeID","TradeDate","Instrument","Symbol","TradeType","Quantity","Price",
  "Customer_ID","TradeValue","Fee","NetValue","PnL","SettlementDate","RiskCategory"
];

const HEADER_CANON_MAP = new Map([
  ["tradeid","TradeID"], ["trade_id","TradeID"],
  ["tradedate","TradeDate"], ["trade_date","TradeDate"],
  ["instrument","Instrument"], ["symbol","Symbol"],
  ["tradetype","TradeType"], ["trade_type","TradeType"],
  ["quantity","Quantity"], ["qty","Quantity"], ["price","Price"],
  ["customer id","Customer_ID"], ["customer_id","Customer_ID"], ["customerid","Customer_ID"],
  ["tradevalue","TradeValue"], ["trade_value","TradeValue"],
  ["fee","Fee"], ["netvalue","NetValue"], ["net_value","NetValue"],
  ["pnl","PnL"], ["settlementdate","SettlementDate"], ["settlement_date","SettlementDate"],
  ["riskcategory","RiskCategory"], ["risk_category","RiskCategory"]
]);

const CONFIDENCE_MIN = 85;

// -------------------------------
// Helpers
// -------------------------------
function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function indexBlocks(blocks) {
  const byId = new Map();
  for (const b of blocks) byId.set(b.Id, b);
  return byId;
}

function extractTables(blocks) {
  const byId = indexBlocks(blocks);
  const tables = blocks.filter(b => b.BlockType === "TABLE");
  const allRows = [];
  for (const table of tables) {
    const cells = [];
    for (const rel of table.Relationships || []) {
      if (rel.Type !== "CHILD") continue;
      for (const cid of rel.Ids) {
        const cell = byId.get(cid);
        if (cell?.BlockType !== "CELL") continue;
        let words = [];
        for (const cr of cell.Relationships || []) {
          if (cr.Type !== "CHILD") continue;
          for (const wid of cr.Ids) {
            const w = byId.get(wid);
            if (!w) continue;
            if (w.BlockType === "WORD" && (w.Confidence ?? 0) >= CONFIDENCE_MIN) {
              words.push(w.Text ?? "");
            } else if (w.BlockType === "SELECTION_ELEMENT") {
              words.push(w.SelectionStatus === "SELECTED" ? "X" : "");
            }
          }
        }
        const text = words.join(" ").trim();
        cells.push({ r: cell.RowIndex, c: cell.ColumnIndex, text });
      }
    }
    const rowMap = new Map();
    for (const cell of cells) {
      if (!rowMap.has(cell.r)) rowMap.set(cell.r, []);
      rowMap.get(cell.r)[cell.c - 1] = cell.text;
    }
    const rowsOrdered = [...rowMap.keys()].sort((a,b)=>a-b).map(k => rowMap.get(k));
    allRows.push(...rowsOrdered);
  }
  return allRows;
}

function canonKey(s) {
  return String(s || "").trim().toLowerCase()
    .replace(/\s+/g," ")
    .replaceAll("—","-")
    .replaceAll("_"," ")
    .replaceAll("-","")
    .replaceAll(" ","");
}

function normalizeHeaders(headerRow) {
  const mapped = headerRow.map(h => HEADER_CANON_MAP.get(canonKey(h)) || "");
  const indexForCanon = CANONICAL_HEADERS.map(ch => {
    const pos = mapped.findIndex(m => m === ch);
    return pos >= 0 ? pos : -1;
  });
  return { indexForCanon };
}

function parseNumber(x) {
  if (x == null) return "";
  const s = String(x).replace(/[, ]/g,"").trim();
  if (!s) return "";
  const n = Number(s);
  return Number.isFinite(n) ? n.toString() : "";
}

function parseDateMDY(x) {
  const s = String(x).trim();
  if (!s) return "";
  if (!/\d{1,2}\/\d{1,2}\/\d{4}/.test(s)) return s;
  const [m,d,y] = s.split("/").map(v => v.padStart(2,"0"));
  return `${y}-${m}-${d}`;
}

function normalizeRowToCanonical(row, indexForCanon) {
  const out = new Array(CANONICAL_HEADERS.length).fill("");
  CANONICAL_HEADERS.forEach((col, idx) => {
    const srcIdx = indexForCanon[idx];
    const raw = srcIdx >= 0 ? (row[srcIdx] ?? "") : "";
    let v = raw;
    switch (col) {
      case "TradeID":
      case "Quantity":
      case "Price":
      case "TradeValue":
      case "Fee":
      case "NetValue":
      case "PnL":
        v = parseNumber(raw); break;
      case "TradeDate":
      case "SettlementDate":
        v = parseDateMDY(raw); break;
      case "Customer_ID":
        v = String(raw).trim().replace(/\s+/g,"").toUpperCase(); break;
      default:
        v = String(raw ?? "").trim();
    }
    out[idx] = v;
  });
  return out;
}

function toCSV(headers, rows) {
  const esc = v => {
    const s = String(v ?? "").replace(/"/g,'""');
    return /[",\n]/.test(s) ? `"${s}"` : s;
  };
  return [headers, ...rows].map(r => r.map(esc).join(",")).join("\n");
}

// -------------------------------
// Run
// -------------------------------
(async () => {
  try {
    const [,, bucket, key] = process.argv;
    if (!bucket || !key) {
      console.error("Usage: node ocr_pdftocsv.js <bucket> <s3Key>");
      process.exit(1);
    }

    console.log(`📄 Starting Textract job for s3://${bucket}/${key}...`);

    // Start async analysis
    const startResp = await textract.send(new StartDocumentAnalysisCommand({
      DocumentLocation: { S3Object: { Bucket: bucket, Name: key } },
      FeatureTypes: ["TABLES"]
    }));

    const jobId = startResp.JobId;
    console.log(`📝 Textract JobId = ${jobId}`);

    // Poll until job completes
    let status = "IN_PROGRESS";
    let response;
    while (status === "IN_PROGRESS") {
      await sleep(5000);
      response = await textract.send(new GetDocumentAnalysisCommand({ JobId: jobId }));
      status = response.JobStatus;
      console.log(`⏳ Status = ${status}`);
    }

    if (status !== "SUCCEEDED") {
      throw new Error(`Textract job failed: ${status}`);
    }

    // Fetch all paginated results
    let blocks = [];
    let nextToken = undefined;
    do {
      const pageResp = await textract.send(new GetDocumentAnalysisCommand({
        JobId: jobId,
        NextToken: nextToken
      }));
      blocks.push(...(pageResp.Blocks || []));
      nextToken = pageResp.NextToken;
    } while (nextToken);

    console.log(`📦 Retrieved ${blocks.length} blocks from Textract`);

    const rawRows = extractTables(blocks);
    if (!rawRows.length) throw new Error("No table rows found.");

    const candidateHeaderIdx = rawRows.findIndex(r => (r.filter(Boolean).length >= 6));
    const headerRow = candidateHeaderIdx >= 0 ? rawRows[candidateHeaderIdx] : rawRows[0];
    const { indexForCanon } = normalizeHeaders(headerRow);

    const dataRows = rawRows.slice(candidateHeaderIdx + 1)
      .filter(r => r.some(v => String(v||"").trim() !== ""));
    const normalizedRows = dataRows.map(r => normalizeRowToCanonical(r, indexForCanon));

    const goodRows = normalizedRows.filter(r => r[0] && r[7]);
    const badRows = normalizedRows.filter(r => !(r[0] && r[7]));

    // Upload good rows
    const csv = toCSV(CANONICAL_HEADERS, goodRows);
    const csvKey = key.replace(/\.pdf$/i, "_structured_trades.csv");
    await s3.send(new PutObjectCommand({
      Bucket: bucket,
      Key: csvKey,
      Body: csv
    }));
    console.log(`✅ Saved ${goodRows.length} rows to s3://${bucket}/${csvKey}`);

    // Upload exceptions
    if (badRows.length) {
      const badCsv = toCSV(CANONICAL_HEADERS, badRows);
      const badKey = key.replace(/\.pdf$/i, "_structured_trades_exceptions.csv");
      await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: badKey,
        Body: badCsv
      }));
      console.warn(`⚠️ ${badRows.length} exception rows written to s3://${bucket}/${badKey}`);
    }

  } catch (err) {
    console.error(`❌ OCR failed: ${err.message}`);
    process.exit(1);
  }
})();
