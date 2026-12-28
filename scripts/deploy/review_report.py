"""Read only aggregated visit counts on the server after administrator authentication."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re

CST = timezone(timedelta(hours=8))
CATEGORIES = ("iPhone", "iPad", "Android", "电脑", "其他移动")


def rows(folder, date):
    path = folder / (date.isoformat() + ".json")
    if path.is_symlink():
        raise ValueError("invalid path")
    try:
        entries = json.loads(path.read_text(encoding="utf-8"))["minutes"]
    except FileNotFoundError:
        return []
    out = []
    for minute in sorted(entries):
        if not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", minute):
            raise ValueError("invalid minute")
        for name in CATEGORIES:
            if name not in entries[minute]:
                continue
            opened, new = entries[minute][name]
            if type(opened) is not int or type(new) is not int or not 0 <= new <= opened:
                raise ValueError("invalid counts")
            out.append((date.isoformat(), minute, name, opened, new))
    return out


def report(folder, now):
    print("古建修缮局  |  受邀用户站访问统计    " + now.strftime("%Y-%m-%d %H:%M") + " 北京时间")
    print("仅管理员可见  ·  统计启用后的入口页请求  ·  同一浏览器每天首次打开计一次新增")
    recent = []
    print("\n日期          打开次数   浏览器估数   最早至最晚      设备打开次数")
    for i in range(7):
        date = now.date() - timedelta(days=i)
        events = rows(folder, date)
        if not events and i:
            continue
        recent.extend(reversed(events))
        opened = sum(x[3] for x in events)
        new = sum(x[4] for x in events)
        times = events[0][1] + "–" + events[-1][1] if events else "     —     "
        counts = {k: sum(x[3] for x in events if x[2] == k) for k in CATEGORIES}
        devices = "  ".join("%s × %d" % (k, count) for k, count in counts.items() if count)
        print("%s    %-9d  %-11d  %s     %s" % (date.isoformat(), opened, new, times, devices))
    if recent:
        print("\n最近 20 组访问    按分钟和设备汇总")
        for date, minute, name, opened, new in recent[:20]:
            print("%s %s    打开 %d 次    当日新增 %d    %s" % (date, minute, opened, new, name))
    print("\n浏览器估数不能确认人数或身份。换设备、无痕模式或清除 Cookie 会影响计数。")
    print("已过滤本站巡检、常见预加载与已知自动请求。静态资源、模型请求均不计入。")


if __name__ == "__main__":
    report(Path("/var/lib/gujian-review/visit-counts"), datetime.now(CST))
