"""Read-model and bulk-purge checks for the disposable benchmark fixture."""

import concurrent.futures
import hashlib
import json
import subprocess
from pathlib import Path
from uuid import UUID
import time
from urllib.parse import urlencode


def legacy_index(client):
    start = time.perf_counter()
    path = "library"
    total = pages = 0
    files = set()
    while True:
        raw = client.send(path)
        pages += 1
        total += len(raw)
        page = json.loads(raw)
        files.update(f["id"] for f in page["files"])
        if len(page["files"]) < 200:
            break
        last = page["files"][-1]
        path = "library?" + urlencode({"before": last["modified"], "after": last["id"]})
    head = client.send("library")
    if len(files) != 10000 or len(json.loads(head)["folders"]) != 3000:
        raise ValueError("Incomplete legacy index")
    print(
        f"index {pages+1} requests {total+len(head)} bytes {(time.perf_counter()-start)*1000:.2f}ms",
        flush=True,
    )


def overlapping_commits(db, sql, read, since, client):
    older, newer = sql(
        "SELECT id FROM entry WHERE revision=0 ORDER BY id LIMIT 2"
    ).splitlines()

    def favorite(file):
        conn = type(client)(client.http.port)
        conn.headers = client.headers.copy()
        try:
            conn.send(f"files/{file}/favorite?revision=0&enabled=true", method="PUT")
        finally:
            conn.http.close()

    # Stall the earlier request at projection time while a second file commits.
    with subprocess.Popen(
        [
            "docker",
            "exec",
            "-i",
            db,
            "psql",
            "-U",
            "crypcloud",
            "-qAt",
            "-v",
            "ON_ERROR_STOP=1",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as session:
        session.stdin.write(
            f"BEGIN; SELECT count(*) FROM (SELECT 1 FROM index_change WHERE object_id='{UUID(older)}' FOR UPDATE) locked;\n"
        )
        session.stdin.flush()
        if session.stdout.readline().strip() != "1":
            raise RuntimeError("Transaction setup failed")
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(favorite, older)
            try:
                for _ in range(60):
                    if (
                        sql(
                            "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND state='active'"
                        )
                        != "0"
                    ):
                        break
                    time.sleep(0.05)
                else:
                    raise RuntimeError("Projection did not wait for the index row")
                favorite(newer)
                interim, _ = read({"since": since})
            finally:
                session.communicate("COMMIT;\n", timeout=15)
            pending.result()
    if [f["id"] for f in interim["files"]] != [newer] or interim["folders"]:
        raise ValueError(
            "An uncommitted change leaked or a committed change was missed"
        )
    later, _ = read({"since": interim["boundary"]})
    if older not in {f["id"] for f in later["files"]}:
        raise ValueError("Missed a transaction committed out of order")
    print("out-of-order commit replay passed", flush=True)


def verify_index(sql, client, work, db):
    if sql("SELECT to_regclass('index_change') is not null") == "f":
        legacy_index(client)
        purge(sql, client, work)
        return

    def read(params):
        raw = client.send("search-index?" + urlencode(params))
        return json.loads(raw), len(raw)

    params = {}
    total = pages = 0
    files, folders = {}, {}
    start = time.perf_counter()
    while True:
        data, size = read(params)
        if not pages:
            boundary = data["boundary"]
        total += size
        pages += 1
        for collection, key in [(files, "files"), (folders, "folders")]:
            collection.update({item["id"]: item for item in data[key]})
        if not data["next"]:
            break
        params["after"] = data["next"]
    if len(files) != 10000 or len(folders) != 3000:
        raise ValueError(f"Index incomplete: {len(files)}, {len(folders)}")
    follow, size = read({"since": boundary})
    if follow["next"] or follow["files"] or follow["folders"]:
        raise ValueError("Unexpected changes on idle catch-up")
    total += size
    pages += 1
    print(
        f"index {pages} requests {total} bytes {(time.perf_counter()-start)*1000:.2f}ms",
        flush=True,
    )
    file = sql("SELECT id FROM entry WHERE revision=0 ORDER BY id LIMIT 1")
    folder = next(iter(folders))
    client.send(
        f"folders/{folder}",
        json.dumps({"name": "updated", "revision": 0}),
        method="PUT",
    )
    client.send(f"files/{file}/favorite?revision=0&enabled=true", method="PUT")
    start = time.perf_counter()
    data, size = read({"since": boundary})
    if [f["id"] for f in data["folders"]] != [folder] or [
        f["id"] for f in data["files"]
    ] != [file]:
        raise ValueError("Incorrect delta")
    print(f"delta {size} bytes {(time.perf_counter()-start)*1000:.2f}ms", flush=True)
    boundary = data["boundary"]
    folder = sql(
        "SELECT id FROM folder WHERE id NOT IN (SELECT folder_id FROM entry WHERE folder_id IS NOT NULL) LIMIT 1"
    )
    revision = int(sql(f"SELECT revision FROM folder WHERE id='{folder}'"))
    client.send(f"folders/{folder}?revision={revision}", method="DELETE")
    client.send(
        "trash/purge",
        json.dumps(
            {"files": [], "folders": [{"id": folder, "revision": revision + 1}]}
        ),
    )
    ids, calls = purge(sql, client, work)
    data, _ = read({"since": boundary})
    if set(data["removedFiles"]) != set(ids) or data["removedFolders"] != [folder]:
        raise ValueError("Deletion delta incorrect")
    overlapping_commits(db, sql, read, data["boundary"], client)
    verify_revision_pairs(sql, client)
    if int(calls) > 35:
        raise ValueError("Unbounded purge statements")


def purge(sql, client, work):
    ids = sql(
        "SELECT id FROM entry WHERE revision=0 ORDER BY id LIMIT 500"
    ).splitlines()
    digest = hashlib.sha256(b"x").hexdigest()
    sql(
        f"""INSERT INTO part(id,original_id,ordinal,digest)
       SELECT id,current_id,0,'{digest}' FROM entry WHERE revision=0 ORDER BY id LIMIT 500"""
    )
    paths = [Path(work) / str(UUID(i)) for i in ids]
    for path in paths:
        path.write_bytes(b"x")
    client.send(
        "files/trash-batch?restore=false",
        json.dumps([{"id": i, "revision": 0} for i in ids]),
    )
    sql("SELECT pg_stat_statements_reset()")
    start = time.perf_counter()
    client.send(
        "trash/purge",
        json.dumps({"files": [{"id": i, "revision": 1} for i in ids], "folders": []}),
    )
    print(f"purge {(time.perf_counter()-start)*1000:.2f}ms", flush=True)
    calls = sql(
        "SELECT sum(calls) FROM pg_stat_statements WHERE toplevel AND query ~* '^(select|update|delete|insert) ' AND query NOT LIKE '%pg_stat_statements%'"
    )
    print(f"purge statements={calls}", flush=True)
    if (
        any(path.exists() for path in paths)
        or sql("SELECT used_bytes FROM vault WHERE owner_id='admin'") != "9500"
        or sql("SELECT count(*) FROM part") != "0"
    ):
        raise ValueError("Purge did not reclaim all objects and storage")
    return ids, calls


def verify_revision_pairs(sql, client):
    # Mixing versions must not allow a different row's revision to satisfy a match.
    a, b, c, d = sql(
        "SELECT id FROM entry WHERE revision = 0 ORDER BY id LIMIT 4"
    ).splitlines()
    sql(f"UPDATE entry SET revision=1 WHERE id IN ('{b}', '{c}')")
    folder = sql("SELECT id FROM folder ORDER BY id LIMIT 1")
    batch = [
        {"id": a, "revision": 0},
        {"id": b, "revision": 1},
        {"id": c, "revision": 0},
        {"id": d, "revision": 1},
    ]
    failures = json.loads(
        client.send("files/move?folderId=" + folder, json.dumps(batch))
    )
    if failures != [c, d]:
        raise ValueError("Batch move did not match revision pairs")
    batch[0]["revision"] = 1
    batch[1]["revision"] = 2
    client.send("files/trash-batch?restore=false", json.dumps(batch), expected=409)
    remaining = sql(
        f"""SELECT count(*) FROM entry WHERE folder_id='{folder}' AND trashed IS NULL
        AND ((id='{a}' AND revision=1) OR (id='{b}' AND revision=2))"""
    )
    if remaining != "2":
        raise ValueError("Stale batch did not roll back")
    print("mixed revision pairs and rollback passed", flush=True)
