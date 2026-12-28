"""Keep newly issued pairing material and the local ledger private to the OS user."""
import os
from pathlib import Path
import stat


def _linked(path: Path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def private_root(root: Path) -> Path:
    """Reject ambiguous --root values before changing any directory permissions."""
    root = root.absolute()
    if ".." in root.parts or any(_linked(p) for p in (root, *root.parents)):
        raise ValueError("协作目录不能经过链接或联接，请指定独立目录")
    root.mkdir(mode=0o700, exist_ok=True, parents=True)
    if not (root / "ledger.sqlite3").is_file():
        allowed = {"server.log", "preview.log", "archive.sqlite3", "archive.sqlite3-wal", "archive.sqlite3-shm"}
        if any(child.name not in allowed or not child.is_file() for child in root.iterdir()):
            raise ValueError("协作目录包含其他资料，请使用专用的空目录")
    for name in ("ledger.sqlite3", "ledger.sqlite3-wal", "ledger.sqlite3-shm", "queue.lock",
                 "pair.txt", "instance.txt", "archive.sqlite3", "archive.sqlite3-workbench.lock"):
        path = root / name
        if _linked(path) or (path.exists() and (not path.is_file() or path.stat().st_nlink > 1)):
            raise ValueError("协作目录的私有文件不可为链接")
    return root


def restrict(path: Path):
    if _linked(path):
        raise ValueError("协作凭据与台账不能使用链接")
    if os.name != "nt":
        path.chmod(0o700 if path.is_dir() else 0o600)
        return
    import ctypes as ct
    from ctypes import wintypes as w

    adv = ct.WinDLL("advapi32", use_last_error=True)
    kernel = ct.WinDLL("kernel32", use_last_error=True)
    token = w.HANDLE()
    if not adv.OpenProcessToken(w.HANDLE(-1), 8, ct.byref(token)):  # TOKEN_QUERY
        raise ct.WinError(ct.get_last_error())
    try:
        length = w.DWORD()
        adv.GetTokenInformation(token, 1, None, 0, ct.byref(length))
        user = ct.create_string_buffer(length.value)
        if not adv.GetTokenInformation(token, 1, user, length, ct.byref(length)):
            raise ct.WinError(ct.get_last_error())
        name = w.LPWSTR()
        if not adv.ConvertSidToStringSidW(ct.c_void_p.from_buffer(user), ct.byref(name)):
            raise ct.WinError(ct.get_last_error())
        try:
            flags = "OICI" if path.is_dir() else ""
            sddl = f"D:P(A;{flags};FA;;;{name.value})(A;{flags};FA;;;SY)"
        finally:
            kernel.LocalFree(name)
    finally:
        kernel.CloseHandle(token)
    descriptor = ct.c_void_p()
    if not adv.ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, ct.byref(descriptor), None):
        raise ct.WinError(ct.get_last_error())
    try:
        # Set the DACL only on this object. Never reset inherited access across an unrelated tree.
        if not adv.SetFileSecurityW(str(path), w.DWORD(0x80000004), descriptor):
            raise ct.WinError(ct.get_last_error())
    finally:
        kernel.LocalFree(descriptor)
