"""Check library writes and search synchronization on disposable PostgreSQL 17."""

import argparse
import concurrent.futures
import threading
import http.client
import json
import os
import secrets
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import urlencode

from verify_index import verify_index


FIXTURE = """
CREATE EXTENSION pg_stat_statements;
INSERT INTO folder(id,owner_id,name,revision)
SELECT md5('dir'||i)::uuid,'admin','D'||i,0 FROM generate_series(1,3000)i;
INSERT INTO entry(id,owner_id,name,current_id,revision,modified)
SELECT md5('file'||i)::uuid,'admin','F'||i,md5('ver'||i)::uuid,0,now()
FROM generate_series(1,10000)i;
INSERT INTO original(id,owner_id,entry_id,expected,mode,size_bytes,mime,name,state,thumbnail_bytes)
SELECT current_id,'admin',id,0,'PLAIN',1,'text/plain',name,'ACTIVE',0 FROM entry;
UPDATE vault SET used_bytes=10000 WHERE owner_id='admin';
INSERT INTO index_change
SELECT owner_id,id,false,0,false FROM entry UNION ALL
SELECT owner_id,id,true,0,false FROM folder;
ANALYZE;
"""


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def local_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class Client:
    def __init__(self, port):
        self.http = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
        self.headers = {}

    def send(
        self, path, body=None, content="application/json", expected=200, method=None
    ):
        self.http.request(
            method or ("POST" if body else "GET"),
            "/api/" + path,
            body,
            dict(self.headers, **{"Content-Type": content}),
        )
        res = self.http.getresponse()
        data = res.read()
        if res.status != expected:
            raise RuntimeError(f"{path} returned HTTP {res.status}")
        cookie = res.getheader("Set-Cookie")
        if cookie:
            self.headers["Cookie"] = cookie.split(";")[0]
        return data

    def login(self, password, server):
        for _ in range(120):
            if server.poll() is not None:
                raise RuntimeError("Server exited before login")
            try:
                session = json.loads(self.send("session"))
                break
            except ConnectionRefusedError:
                self.http.close()
                time.sleep(0.5)
        else:
            raise TimeoutError("Server startup timed out")
        self.headers["X-CSRF-TOKEN"] = session["csrf"]
        self.send(
            "login",
            urlencode({"username": "admin", "password": password}),
            "application/x-www-form-urlencoded",
            204,
        )
        self.headers["X-CSRF-TOKEN"] = json.loads(self.send("session"))["csrf"]


def contention(sql, client):
    workers = 8
    ids = sql("SELECT id FROM entry WHERE revision=0 ORDER BY id LIMIT 8").splitlines()
    barrier = threading.Barrier(workers, timeout=15)

    def favorite(index):
        conn = http.client.HTTPConnection(
            client.http.host, client.http.port, timeout=15
        )
        try:

            def change(file, version, enabled):
                url = f"/api/files/{file}/favorite?revision={version}&enabled={enabled}"
                conn.request("PUT", url, headers=client.headers)
                res = conn.getresponse()
                res.read()
                return res.status

            barrier.wait()
            status = change(ids[0], 0, "true")
            barrier.wait()
            for i in range(20):
                result = change(
                    ids[index],
                    i + int(index == 0),
                    str((i + int(index == 0)) % 2 == 0).lower(),
                )
                if result != 200:
                    raise RuntimeError(f"Unexpected HTTP {result}")
            return status
        finally:
            conn.close()

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        codes = sorted(pool.map(favorite, range(workers)))
    if codes != [200] + [409] * (workers - 1):
        raise ValueError(f"Stale favorite accepted: {codes}")
    if (
        sql(
            "SELECT count(*) FROM entry WHERE (revision=20 AND NOT favorite) OR (revision=21 AND favorite)"
        )
        != "8"
    ):
        raise ValueError("Concurrent writes lost")
    print("Concurrent favorites passed", flush=True)


def verify_moves(sql, client):
    for path, folders in [("library", 3000), ("library?trash=false", 0)]:
        page = json.loads(client.send(path))
        if len(page["folders"]) != folders or len(page["files"]) != 200:
            raise ValueError("Incomplete page")

    ids = sql("SELECT id FROM entry ORDER BY id LIMIT 500").splitlines()
    folder = sql("SELECT id FROM folder ORDER BY id LIMIT 1")
    sql("SELECT pg_stat_statements_reset()")
    for revision, target in enumerate(["?folderId=" + folder, ""]):
        body = json.dumps([{"id": item, "revision": revision} for item in ids])
        if json.loads(client.send("files/move" + target, body)) != []:
            raise ValueError("Move returned failed entries")
    writes, rows = sql(
        """SELECT coalesce(sum(calls),0), coalesce(sum(rows),0) FROM pg_stat_statements
           WHERE toplevel AND query LIKE 'insert into "index_change" %'"""
    ).split("|")
    if int(writes) != 2 or int(rows) != len(ids) * 2:
        raise ValueError(f"Expected one batch per move, got {writes} for {rows} rows")
    changed = sql("SELECT count(*) FROM entry WHERE revision=2 AND folder_id IS NULL")
    if int(changed) != len(ids):
        raise ValueError("Unexpected final revisions")
    print("Batch moves passed", flush=True)


def run(jar, work):
    print(jar, flush=True)
    password = secrets.token_hex(24)
    db = docker(
        "run",
        "--rm",
        "-d",
        "-p",
        "127.0.0.1::5432",
        "-e",
        "POSTGRES_PASSWORD=" + password,
        "-e",
        "POSTGRES_USER=crypcloud",
        os.environ.get("POSTGRES_IMAGE", "postgres:17"),
        "-c",
        "shared_preload_libraries=pg_stat_statements",
    )

    def sql(statement):
        return docker(
            "exec",
            db,
            "psql",
            "-U",
            "crypcloud",
            "-At",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            statement,
        )

    try:
        db_port = docker("port", db, "5432/tcp").split(":")[-1]
        port = local_port()
        env = dict(
            os.environ,
            DATABASE_URL=f"jdbc:postgresql://127.0.0.1:{db_port}/crypcloud",
            DB_USER="crypcloud",
            DB_PASSWORD=password,
            SERVER_PORT=str(port),
            SERVER_ADDRESS="127.0.0.1",
            COOKIE_SECURE="false",
            ADMIN_PASSWORD=password,
            DATA_DIR=work,
            STORAGE="local",
        )
        for _ in range(60):
            if (
                subprocess.run(
                    [
                        "docker",
                        "exec",
                        db,
                        "pg_isready",
                        "-h",
                        "127.0.0.1",
                        "-U",
                        "crypcloud",
                    ],
                    stdout=subprocess.DEVNULL,
                ).returncode
                == 0
            ):
                break
            time.sleep(0.5)
        else:
            raise TimeoutError("Database startup timed out")
        with subprocess.Popen(
            ["java", "-jar", str(jar.resolve())],
            env=env,
            cwd=work,
            stdout=subprocess.DEVNULL,
        ) as server:
            client = Client(port)
            try:
                client.login(password, server)
                sql(FIXTURE)
                verify_moves(sql, client)
                contention(sql, client)
                verify_index(sql, client, work, db)
            finally:
                client.http.close()
                server.terminate()
    finally:
        docker("stop", db)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jar", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as work:
        run(args.jar, work)
