from sqlalchemy import create_engine
from sqlalchemy import text

from urllib.parse import quote_plus
import pandas as pd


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

try:
    engine = create_engine(CONN_STR)
    with engine.connect() as conn:
        result = conn.execute(text("SELECT version();"))
        print("✅ Connected successfully!")
        print("PostgreSQL version:", result.fetchone()[0])
except Exception as e:
    print("❌ Connection failed:", e)
