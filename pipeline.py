import pandas as pd
import xml.etree.ElementTree as ET
import logging
from sqlalchemy import create_engine
import re
import boto3
import io
import sys
import time
import json
from sqlalchemy import text
from urllib.parse import quote_plus

sys.stdout.reconfigure(encoding='utf-8')

sqs = boto3.client("sqs")
QUEUE_URL = "https://sqs.ap-south-1.amazonaws.com/692418943487/pipeline-start"

def wait_for_trigger():
    logging.info("⏳ Waiting for S3 event trigger from SQS...")
    while True:
        resp = sqs.receive_message(
            QueueUrl=QUEUE_URL,
            MaxNumberOfMessages=1,
            WaitTimeSeconds=20
        )
        if "Messages" in resp:
            msg = resp["Messages"][0]
            body = json.loads(msg["Body"])
            record = body["Records"][0]
            key = record["s3"]["object"]["key"]
            logging.info(f"🚀 Trigger received for {key}")

            # Delete message so it doesn’t reappear
            sqs.delete_message(
                QueueUrl=QUEUE_URL,
                ReceiptHandle=msg["ReceiptHandle"]
            )
            return

# -------------------------------
# 1. Setup Logging
# -------------------------------
LOG_FILE = "pipeline.log"
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    handlers=[logging.FileHandler(LOG_FILE), logging.StreamHandler()]
)

# -------------------------------
# 2. S3 Config
# -------------------------------
S3_BUCKET = "bnphack"
INCOMING_PREFIX = "incoming/"
OUTPUT_PREFIX = "output/"

s3 = boto3.client("s3")

# -------------------------------
# PostgreSQL Config
# -------------------------------
DB_CONFIG = {
    "host": "localhost",
    "port": "6000",  # change to 6000 only if you’re sure
    "database": "bnphack",
    "user": "postgres",
    "password": "Booty@04"
}
password = quote_plus(DB_CONFIG["password"])
CONN_STR = f"postgresql+psycopg2://{DB_CONFIG['user']}:{password}@" \
           f"{DB_CONFIG['host']}:{DB_CONFIG['port']}/{DB_CONFIG['database']}"


# -------------------------------
# 3. File Discovery
# -------------------------------
def wait_for_five_files():
    logging.info("⏳ Waiting for 5 processed input files (excluding PDFs)...")
    while True:
        resp = s3.list_objects_v2(Bucket=S3_BUCKET, Prefix=INCOMING_PREFIX)
        keys = [
            obj["Key"] for obj in resp.get("Contents", [])
            if not obj["Key"].lower().endswith(".pdf")  # 🚫 ignore raw PDFs
        ]

        # Expect exactly 5 logical input files
        if len(keys) >= 5:
            logging.info(f"📂 Found {len(keys)} valid files: {keys}")
            return keys

        time.sleep(5)

# -------------------------------
# 4. Loaders
# -------------------------------
def load_csv_from_s3(key):
    obj = s3.get_object(Bucket=S3_BUCKET, Key=key)
    return pd.read_csv(io.BytesIO(obj["Body"].read()))

def load_json_from_s3(key):
    obj = s3.get_object(Bucket=S3_BUCKET, Key=key)
    return pd.read_json(io.BytesIO(obj["Body"].read()))

def load_excel_from_s3(key):
    obj = s3.get_object(Bucket=S3_BUCKET, Key=key)
    return pd.read_excel(io.BytesIO(obj["Body"].read()))

def load_xml_from_s3(key):
    obj = s3.get_object(Bucket=S3_BUCKET, Key=key)
    tree = ET.parse(io.BytesIO(obj["Body"].read()))
    root = tree.getroot()
    all_records = []
    for record in root.findall(".//Customer"):
        row = {}
        for child in record:
            row[child.tag.strip()] = (child.text or "").strip()
        all_records.append(row)
    return pd.DataFrame(all_records)

# -------------------------------
# 5. Standardization
# -------------------------------
def standardize_columns(df, name):
    df = df.rename(columns=str.strip)
    df.columns = [col.lower().replace(" ", "_") for col in df.columns]

    found_id = next((col for col in df.columns if re.search(r"customer.*id|cust.*id", col)), None)
    if not found_id:
        raise ValueError(f"❌ {name} missing Customer ID")
    if found_id != "customer_id":
        df = df.rename(columns={found_id: "customer_id"})
    return df

def validate_dataframe(df, name):
    if "customer_id" not in df.columns:
        raise ValueError(f"{name} missing customer_id")
    df = df.dropna(subset=["customer_id"]).drop_duplicates(subset=["customer_id"])
    df["customer_id"] = df["customer_id"].astype(str).str.strip().str.zfill(5)
    logging.info(f"{name} validated: {len(df)} rows")
    return df

# -------------------------------
# 6. Dispatcher
# -------------------------------
def load_file(key):
    ext = key.split(".")[-1].lower()
    if ext == "csv":
        return load_csv_from_s3(key)
    elif ext == "json":
        return load_json_from_s3(key)
    elif ext in ("xlsx", "xls"):
        return load_excel_from_s3(key)
    elif ext == "xml":
        return load_xml_from_s3(key)
    else:
        logging.info(f"Skipping unsupported file: {key}")
        return None

# -------------------------------
# 7. Pipeline
# -------------------------------
def run_pipeline():
    logging.info("🚀 Starting pipeline...")

    # Wait for all 5 processed files
    keys = wait_for_five_files()

    datasets = {}
    for key in keys:
        try:
            df = load_file(key)
            if df is None or df.empty:
                continue
            name = key.split("/")[-1]
            df = standardize_columns(df, name)
            df = validate_dataframe(df, name)
            datasets[name] = df
            logging.info(f"✅ Loaded {name}: {len(df)} rows, {len(df.columns)} cols")
        except Exception as e:
            logging.error(f"❌ Failed to load {key}: {e}")

    if not datasets:
        logging.error("❌ No valid datasets loaded. Exiting.")
        return

    try:
        # Pick JSON dataset as master
        json_datasets = [name for name in datasets if name.lower().endswith(".json")]
        if len(json_datasets) == 0:
            logging.error("❌ No JSON master dataset found. Cannot proceed.")
            return
        if len(json_datasets) > 1:
            logging.error(f"❌ Multiple JSON files found: {json_datasets}. Expected only one master dataset.")
            return

        base_name = json_datasets[0]
        merged = datasets[base_name]
        logging.info(f"📌 Using {base_name} as base dataset")

        # Merge everything else into the JSON master
        for name, df in datasets.items():
            if name != base_name:
                merged = pd.merge(merged, df, on="customer_id", how="left")
                logging.info(f"🔗 Merged {name}, now {len(merged)} rows")

        # Remove duplicate columns
        merged = merged.loc[:, ~merged.columns.duplicated()]

        # Save merged CSV back to S3
        csv_buf = io.StringIO()
        merged.to_csv(csv_buf, index=False)
        s3_key_out = OUTPUT_PREFIX + "merged_customers.csv"
        s3.put_object(Bucket=S3_BUCKET, Key=s3_key_out, Body=csv_buf.getvalue())
        logging.info(f"💾 Saved merged dataset to s3://{S3_BUCKET}/{s3_key_out}")

        # Save merged dataset to PostgreSQL
        engine = create_engine(CONN_STR)
        merged.to_sql("merged_customers", engine, if_exists="replace", index=False)
        logging.info("🗄️  Merged dataset stored in SQL table: merged_customers")

    except Exception as e:
        logging.error(f"❌ Failed during merge/save: {e}")

# -------------------------------
# Run Worker Loop
# -------------------------------
if __name__ == "__main__":
    while True:
        wait_for_trigger()          # wait for any new S3 file event
        run_pipeline()              # check for 5 files & merge
