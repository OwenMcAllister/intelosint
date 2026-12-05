import sqlite3
from datetime import datetime, timezone
from pathlib import Path


def now():
    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


def connect():
    Path("data").mkdir(exist_ok=True)
    conn = sqlite3.connect("data/personas.sqlite")
    conn.row_factory = sqlite3.Row
    conn.executescript(Path("db/schema.sql").read_text())
    migrate(conn)
    return conn


def migrate(conn, root="."):
    """Apply each migration once; safe to call on every start."""
    for column, name in (("cohort", "002_cyber_cohort.sql"), ("motivation", "003_intelosint.sql"),
                         ("motivation_raw_path", "004_intelosint_evidence.sql")):
        if column not in {row[1] for row in conn.execute("PRAGMA table_info(person)")}:
            conn.executescript((Path(root) / "db/migrations" / name).read_text())
    conn.executescript((Path(root) / "db/migrations/005_actor_relation.sql").read_text())


def upsert(conn, table, keys, values):
    fields = list(values)
    updates = ", ".join(f"{k}=excluded.{k}" for k in fields if k not in keys)
    conn.execute(
        f"INSERT INTO {table} ({','.join(fields)}) VALUES ({','.join('?' for _ in fields)}) "
        f"ON CONFLICT ({','.join(keys)}) DO UPDATE SET {updates}", list(values.values())
    )
