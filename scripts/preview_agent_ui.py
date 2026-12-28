"""Local desktop UI preview. No production archive, inherited model credentials or sample writes."""
from pathlib import Path
import argparse
import os
import subprocess
import sys
import time
if __package__:
    from .browser_handoff import open_paired
else:
    from browser_handoff import open_paired
from http.client import HTTPConnection
import json

ROOT = Path(__file__).resolve().parents[1]
PORT = 8256
# The main launcher in this checkout already owns work/agent-center.
DATA = ROOT / 'work/agent-preview'
URL = f'http://127.0.0.1:{PORT}/?agents=1'


def check():
    conn = HTTPConnection('127.0.0.1', PORT, timeout=3)
    try:
        conn.request('GET', '/api/agent/instance')
        r = conn.getresponse()
        marker = DATA / 'instance.txt'
        if r.status == 200 and marker.is_file():
            info = json.loads(r.read(512))
            if info.get('port') == PORT and info.get('integrated') is True and info.get('instance') == marker.read_text('ascii'):
                if not info.get('pair_workbench'):
                    raise SystemExit('8256 正在运行旧版预览，请先关闭该预览服务再启动配对版。')
                return True
        raise SystemExit('8256 已被其他服务使用。请保留原进程。')
    except ConnectionRefusedError:
        return False
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--start', action='store_true', help='start without opening a browser')
    parser.add_argument('--home', action='store_true', help='open the original photo workbench after pairing')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    if not (ROOT/'frontend/dist/index.html').is_file():
        raise SystemExit('请先构建前端')
    if not check():
        if args.check:
            raise SystemExit('预览未运行')
        DATA.mkdir(parents=True, exist_ok=True)
        env = {k: os.environ[k] for k in ('SYSTEMROOT','WINDIR','PATH','PATHEXT','USERPROFILE',
               'APPDATA','LOCALAPPDATA','PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMDATA',
               'TEMP','TMP','BLENDER_EXE','SYSTEMDRIVE','COMSPEC') if k in os.environ}
        env.update(GAME_DB=str(ROOT/'work/preview.db'), GUJIAN_ENV_FILE=str(ROOT/'work/preview-empty.env'), PYTHONUTF8='1')
        with (DATA/'preview.log').open('ab') as log:
            proc = subprocess.Popen([sys.executable, '-B','-m','backend.local_server','--pair-workbench','--port',str(PORT),'--root',str(DATA)],
                                    env=env, cwd=ROOT, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        for _ in range(110):
            if proc.poll() is not None:
                break
            if check():
                break
            time.sleep(.4)
        if not check():
            raise SystemExit('请查看 work/agent-preview/preview.log')
    if not (args.start or args.check):
        target = URL + ('&home=1' if args.home else '')
        if not open_paired(target, DATA):
            raise SystemExit('请手动访问 ' + URL + ' 并使用本副本 work/agent-preview/pair.txt 配对')
    print('Agent 协作中心独立预览', URL)


if __name__ == '__main__':
    main()
