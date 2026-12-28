"""局部双角色会勘。每次模型调用单独落盘，事务不跨网络请求。"""
import json
import sqlite3
import time
from contextlib import contextmanager
from uuid import uuid4

from fastapi import HTTPException
from . import store

UNKNOWN = ["结构安全", "内部腐朽情况", "维修费用"]


@contextmanager
def connect():
    with store.connect() as db:
        db.row_factory = sqlite3.Row
        db.execute("""CREATE TABLE IF NOT EXISTS vision_surveys(
            id TEXT PRIMARY KEY, photo TEXT, region INTEGER, state TEXT,
            lease TEXT, expires REAL, observer TEXT, reviewer TEXT, error TEXT,
            UNIQUE(photo,region))""")
        db.execute("""CREATE TABLE IF NOT EXISTS vision_calls(
            id TEXT PRIMARY KEY, survey TEXT, lease TEXT, role TEXT, model TEXT,
            start REAL, end REAL, status TEXT, request TEXT, response TEXT, error TEXT)""")
        yield db


def recover(db):
    now = time.time()
    stalled = db.execute("SELECT id,lease FROM vision_surveys WHERE lease IS NOT NULL AND expires<?",(now,)).fetchall()
    for row in stalled:
        message = "任务中断或超过总时限，可继续会勘。"
        db.execute("UPDATE vision_calls SET status='中断',end=?,error=? WHERE survey=? AND lease=? AND end IS NULL",
                   (now,message,row["id"],row["lease"]))
        db.execute("UPDATE vision_surveys SET state='失败',lease=NULL,error=? WHERE id=? AND lease=?",(message,row["id"],row["lease"]))


def snapshot(db, row):
    if not row:
        return None
    calls = []
    for c in db.execute("SELECT * FROM vision_calls WHERE survey=? ORDER BY rowid",(row["id"],)):
        calls.append({"id":c["id"],"role":c["role"],"model":c["model"],"start":c["start"],
                      "end":c["end"],"status":c["status"],"error":c["error"],
                      "request":json.loads(c["request"]),
                      "response":json.loads(c["response"]) if c["response"] else None})
    return {"id":row["id"],"photo_id":row["photo"],"region":row["region"],"state":row["state"],
            "observer":json.loads(row["observer"]) if row["observer"] else None,
            "reviewer":json.loads(row["reviewer"]) if row["reviewer"] else None,
            "error":row["error"],"calls":calls,"unknowns":UNKNOWN}


def by_photo(photo):
    with connect() as db:
        recover(db)
        rows=db.execute("SELECT * FROM vision_surveys WHERE photo=?",(photo,)).fetchall()
        return {r["region"]:snapshot(db,r) for r in rows}


def current(photo, region):
    with connect() as db:
        recover(db)
        return snapshot(db,db.execute("SELECT * FROM vision_surveys WHERE photo=? AND region=?",(photo,region)).fetchone())


def acquire(photo, region, *, fresh=False):
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        recover(db)
        row=db.execute("SELECT * FROM vision_surveys WHERE photo=? AND region=?",(photo,region)).fetchone()
        if row and row["state"] == "已完成" and not fresh:
            return snapshot(db,row), None
        if row and row["lease"]:
            raise HTTPException(409,"该选区正在会勘，请查看当前进度。")
        uid=row["id"] if row else uuid4().hex
        lease=uuid4().hex
        if fresh and db.execute("SELECT 1 FROM sqlite_master WHERE name='followup_versions'").fetchone():
            if db.execute("SELECT 1 FROM followup_versions WHERE photo=? AND seq=?",(photo,region)).fetchone():
                raise HTTPException(409,"初次判断已进入版本历史，请通过补图或纠正选区继续。")
        if fresh and row:
            db.execute("UPDATE vision_surveys SET observer=NULL,reviewer=NULL WHERE id=?",(uid,))
        stage="复核中" if not fresh and row and row["observer"] else "初审中"
        db.execute("""INSERT INTO vision_surveys(id,photo,region,state,lease,expires) VALUES(?,?,?,?,?,?)
            ON CONFLICT(photo,region) DO UPDATE SET state=excluded.state,lease=excluded.lease,expires=excluded.expires,error=NULL""",
                   (uid,photo,region,stage,lease,time.time()+180))
        return snapshot(db,db.execute("SELECT * FROM vision_surveys WHERE id=?",(uid,)).fetchone()),lease


def start_call(uid,lease,role,model,request):
    call=uuid4().hex
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM vision_surveys WHERE id=? AND lease=?",(uid,lease)).fetchone():
            raise HTTPException(409,"会勘任务已过期。")
        db.execute("INSERT INTO vision_calls(id,survey,lease,role,model,start,status,request) VALUES(?,?,?,?,?,?,?,?)",
                   (call,uid,lease,role,model,time.time(),"等待模型",store.dump(request)))
    return call


def finish_call(uid,lease,call,role,raw,validated):
    initial=role=="看图员"
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row=db.execute("SELECT lease FROM vision_surveys WHERE id=?",(uid,)).fetchone()
        if not row or row["lease"]!=lease:
            raise HTTPException(409,"会勘任务已过期。")
        db.execute("UPDATE vision_calls SET end=?,status='成功',response=? WHERE id=?",(time.time(),store.dump(raw),call))
        if initial:
            db.execute("UPDATE vision_surveys SET observer=?,state='复核中' WHERE id=?",(store.dump(validated),uid))
        else:
            db.execute("UPDATE vision_surveys SET reviewer=?,state='已完成',lease=NULL WHERE id=?",(store.dump(validated),uid))


def fail(uid,lease,message):
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("UPDATE vision_calls SET end=?,status='失败',error=? WHERE survey=? AND lease=? AND end IS NULL",
                   (time.time(),message,uid,lease))
        db.execute("UPDATE vision_surveys SET state='失败',error=?,lease=NULL WHERE id=? AND lease=?",(message,uid,lease))


def save_response(uid,lease,call,raw):
    with connect() as db:
        db.execute("UPDATE vision_calls SET response=? WHERE id=? AND survey=? AND lease=? AND end IS NULL",
                   (store.dump(raw),call,uid,lease))


def reject_call(uid,lease,call,error):
    with connect() as db:
        db.execute("UPDATE vision_calls SET status='失败',end=?,error=? WHERE id=? AND survey=? AND lease=? AND end IS NULL",
                   (time.time(),error,call,uid,lease))
