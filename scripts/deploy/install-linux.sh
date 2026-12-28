#!/usr/bin/env bash
# Install the private loopback workbench only. Never expose it as the public visitor service.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
die() { echo "$*" >&2; exit 1; }
[[ $EUID == 0 && $# == 1 && $1 =~ ^[[:xdigit:]]{64}$ ]] || die '用法：以管理员身份运行 install-linux.sh <独立核对过的 SHA-256>'
stage=/root/gujian-stage
input=$stage/gujian-app.tar.gz
base=/opt/gujian-workbench
unit=/etc/systemd/system/gujian-workbench.service
service=gujian-workbench.service
data=/var/lib/gujian-workbench
builder=gujian-build
protected() {
    [[ -e "$1" && ! -L "$1" && $(stat -c %u "$1") == 0 ]] || die "需要 root 持有且非链接的路径 $1"
    (( (8#$(stat -c %a "$1") & 022) == 0 )) || die "目录或文件可由其他用户写入 $1"
}
for path in /root "$stage" "$input" "$stage/release_bundle.py" /opt /var/lib; do protected "$path"; done
[[ $(stat -c %a "$stage") == 700 && -f "$input" && -f "$stage/release_bundle.py" ]] || die '暂存目录需为 0700，包和解包工具须为普通文件'
printf '%s  %s\n' "$1" "$input" | sha256sum -c -
command -v systemctl >/dev/null
python3 -I -c 'import sys, venv; sys.exit(sys.version_info < (3,11))' || die '需要系统 Python 3.11+ 和 venv'
if [[ -e $unit || -L $unit ]]; then
    protected "$unit"
    grep -Fxq "Environment=GUJIAN_ENV_FILE=$data/settings.env" "$unit" || die '旧版部署请先离线迁移设置并备份 unit，禁止自动复制旧发布目录的 .env'
fi
if ss -ltn | grep -q ':18080 ' && ! systemctl is-active --quiet "$service"; then die '18080 端口已被占用'; fi
for path in "$base" "$base/releases"; do
    if [[ ! -e $path && ! -L $path ]]; then mkdir -m 0755 "$path"; fi
    protected "$path"
done
exec 9>"$base/deploy.lock"
flock -n 9 || die '已有部署运行中'
old=
if [[ -L $base/current ]]; then
    old=$(readlink -e "$base/current")
    [[ $(dirname "$old") == "$base/releases" ]] || die '当前版本路径异常'
    protected "$old"
elif [[ -e $base/current ]]; then
    die 'current 必须是发布链接'
fi
for account in gujian "$builder"; do
    id "$account" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$account"
    [[ $(id -u "$account") != 0 ]] || die '服务不能以 root 身份运行'
done
[[ $(id -u gujian) != "$(id -u "$builder")" ]] || die '构建与运行用户须隔离'
if [[ ! -e $data && ! -L $data ]]; then install -d -m 0700 -o gujian -g gujian "$data"; fi
[[ -d $data && ! -L $data && $(stat -c %U:%a "$data") == gujian:700 ]] || die '数据目录须由 gujian 持有且权限为 0700'
# No privileged operation opens a service-writable file. Creation cannot follow a symlink.
runuser -u gujian -- python3 -I - "$data/settings.env" <<'PY'
import os, stat, sys
path = sys.argv[1]
try:
    os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600))
except FileExistsError:
    s = os.lstat(path)
    if not stat.S_ISREG(s.st_mode) or s.st_uid != os.geteuid() or s.st_mode & 0o077 or s.st_nlink != 1:
        raise SystemExit("设置文件必须为 gujian 专有的普通文件")
PY

# Root owns the verified bundle. Install all wheels offline, without running as root.
tmp=$(mktemp -d "$base/.bundle.XXXXXXXX")
cleanup() { rm -f -- "$tmp/app.tar.gz" "$tmp/release_bundle.py"; rmdir -- "$tmp"; }
trap cleanup EXIT
chgrp "$builder" "$tmp"
chmod 0750 "$tmp"
install -o root -g "$builder" -m 0440 "$input" "$tmp/app.tar.gz"
install -o root -g "$builder" -m 0440 "$stage/release_bundle.py" "$tmp/release_bundle.py"
release=$(mktemp -d "$base/releases/$(date -u +%Y%m%dT%H%M%SZ).XXXXXXXX")
chown "$builder:$builder" "$release"
as_builder() {
    runuser -u "$builder" -- env -i PATH=/usr/bin:/bin HOME="$release" PIP_CONFIG_FILE=/dev/null "$@"
}
cd "$release"
umask 022
as_builder python3 -I "$tmp/release_bundle.py" unpack "$tmp/app.tar.gz" "$1" "$release"
as_builder python3 -I -m venv --copies .venv
as_builder .venv/bin/python -I -m pip --disable-pip-version-check install --no-index --no-cache-dir \
    --no-deps --only-binary=:all: --require-hashes -r wheels.lock
as_builder .venv/bin/python -I -m pip check
chown -hR root:root "$release"
chmod 0755 "$release"
umask 077
cat > "$unit" <<'UNIT'
[Unit]
Description=Gujian private workbench
After=network-online.target
[Service]
User=gujian
Group=gujian
WorkingDirectory=/opt/gujian-workbench/current
Environment=GAME_DB=/var/lib/gujian-workbench/game.db
Environment=GUJIAN_ENV_FILE=/var/lib/gujian-workbench/settings.env
Environment=PYTHONDONTWRITEBYTECODE=1
ExecStart=/opt/gujian-workbench/current/.venv/bin/python -m uvicorn backend.server:app --host 127.0.0.1 --port 18080 --no-proxy-headers
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=/var/lib/gujian-workbench
UMask=0077
[Install]
WantedBy=multi-user.target
UNIT
chmod 0644 "$unit"
systemctl daemon-reload
link_version() {
    ln -s -- "$1" "$base/.next.$$"
    mv -Tf -- "$base/.next.$$" "$base/current"
}
systemctl enable "$service"
link_version "$release"
if systemctl restart "$service"; then
    for i in $(seq 1 20); do
        if curl --noproxy '*' --silent --fail --max-time 2 http://127.0.0.1:18080/api/health >/dev/null; then
            echo 'DEPLOY_OK'; exit 0
        fi
        sleep 1
    done
fi
if [[ -n $old ]]; then link_version "$old"; systemctl restart "$service"; else systemctl stop "$service"; fi
die '本机健康检查失败，已保留发布目录，请查看服务日志。'
