"""Read-model and bulk-purge checks for the disposable benchmark fixture."""

import json
import time
from urllib.parse import urlencode


def verify_index(sql, client):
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
    print(
        f"index {pages} requests {total} bytes {(time.perf_counter()-start)*1000:.2f}ms",
        flush=True,
    )
    file = next(iter(files))
    folder = next(iter(folders))
    sql(
        f"UPDATE folder SET name='updated',revision=revision+1 WHERE id='{folder}'; UPDATE entry SET favorite=NOT favorite, revision=revision+1 WHERE id='{file}'"
    )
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
    sql(f"DELETE FROM folder WHERE id='{folder}'")
    ids = sql(
        "SELECT id FROM entry WHERE revision=0 ORDER BY id LIMIT 500"
    ).splitlines()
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
        "SELECT sum(calls) FROM pg_stat_statements WHERE query ~* '^(select|update|delete) ' AND query NOT LIKE '%pg_stat_statements%'"
    )
    print(f"purge statements={calls}", flush=True)
    data, _ = read({"since": boundary})
    if (
        set(data["removedFiles"]) != set(ids)
        or data["removedFolders"] != [folder]
        or sql("SELECT used_bytes FROM vault WHERE owner_id='admin'") != "9500"
    ):
        raise ValueError("Purge or deletion delta incorrect")
    if int(calls) > 35:
        raise ValueError("Unbounded purge statements")
