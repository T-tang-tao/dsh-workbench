"""Local Windows Credential Manager, with opaque project-scoped references."""
from __future__ import annotations

import ctypes
from ctypes import wintypes
import hashlib
import json
from pathlib import Path
import sys
from urllib.parse import urlsplit, urlunsplit


def normalize_remote(remote_url: str) -> str:
    """Return a credential-free, stable identity for an HTTP(S) Git repository."""
    if not isinstance(remote_url, str) or not remote_url.strip():
        raise ValueError("请先保存项目远端仓库配置")
    try:
        parsed = urlsplit(remote_url.strip())
        if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
            raise ValueError("仓库地址无效")
        if parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ValueError("仓库地址不能包含凭据或查询参数")
        port = parsed.port
        host = parsed.hostname.lower()
        if ":" in host and not host.startswith("["):
            host = f"[{host}]"
        if port and not ((parsed.scheme.lower() == "https" and port == 443) or (parsed.scheme.lower() == "http" and port == 80)):
            host = f"{host}:{port}"
        path = parsed.path.rstrip("/")
        if not path or path == "/":
            raise ValueError("仓库地址必须包含仓库路径")
        return urlunsplit((parsed.scheme.lower(), host, path, "", ""))
    except ValueError as exc:
        raise ValueError("请先配置有效的 HTTP/HTTPS 远端仓库地址") from exc


def credential_id(workspace: Path, project_id: str, remote_url: str) -> str:
    identity = json.dumps([str(workspace.resolve()).casefold(), project_id, normalize_remote(remote_url)], ensure_ascii=False)
    return "dsh-dev-workbench/" + hashlib.sha256(identity.encode()).hexdigest()


class WindowsVault:
    def __init__(self):
        class Credential(ctypes.Structure):
            _fields_ = [("Flags", wintypes.DWORD), ("Type", wintypes.DWORD),
                        ("TargetName", wintypes.LPWSTR), ("Comment", wintypes.LPWSTR),
                        ("LastWritten", wintypes.FILETIME), ("CredentialBlobSize", wintypes.DWORD),
                        ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)), ("Persist", wintypes.DWORD),
                        ("AttributeCount", wintypes.DWORD), ("Attributes", ctypes.c_void_p),
                        ("TargetAlias", wintypes.LPWSTR), ("UserName", wintypes.LPWSTR)]
        self.credential = Credential
        self.api = ctypes.WinDLL("advapi32", use_last_error=True)
        self.api.CredWriteW.argtypes = [ctypes.POINTER(Credential), wintypes.DWORD]
        self.api.CredWriteW.restype = wintypes.BOOL
        self.api.CredReadW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.POINTER(ctypes.POINTER(Credential))]
        self.api.CredReadW.restype = wintypes.BOOL
        self.api.CredFree.argtypes = [ctypes.c_void_p]

    def write(self, key, value):
        blob = (ctypes.c_ubyte * len(value)).from_buffer_copy(value)
        record = self.credential(Type=1, TargetName=key, CredentialBlobSize=len(value),
                                 CredentialBlob=blob, Persist=2, UserName="dev-workbench")
        if not self.api.CredWriteW(ctypes.byref(record), 0):
            raise OSError("Credential Manager write failed")

    def read(self, key):
        pointer = ctypes.POINTER(self.credential)()
        if not self.api.CredReadW(key, 1, 0, ctypes.byref(pointer)):
            if ctypes.get_last_error() == 1168:
                return None
            raise OSError("Credential Manager read failed")
        try:
            return ctypes.string_at(pointer.contents.CredentialBlob, pointer.contents.CredentialBlobSize)
        finally:
            self.api.CredFree(pointer)


def _backend():
    if sys.platform != "win32":
        raise OSError("OS credential backend is not available on this platform")
    return WindowsVault()


def read_credential(workspace, project_id, remote_url):
    if not remote_url:
        return None
    target = credential_id(workspace, project_id, remote_url)
    try:
        value = _backend().read(target)
        if value is None:
            return None
        result = json.loads(value.decode("utf-8"))
        if (not isinstance(result, dict) or not isinstance(result.get("token"), str)
                or result.get("remote") != normalize_remote(remote_url)):
            raise ValueError("invalid credential record")
        return {"username": str(result.get("username", "")), "token": result["token"]}
    except (OSError, ValueError, TypeError):
        raise ValueError("无法读取系统凭据库，请检查当前操作系统账户的凭据服务。") from None


def credential_view(workspace, project_id, remote_url):
    if not remote_url:
        return {"configured": False, "credentialId": "", "message": "请先保存项目远端仓库配置"}
    target = credential_id(workspace, project_id, remote_url)
    result = read_credential(workspace, project_id, remote_url)
    return {"configured": result is not None, "credentialId": target,
            "message": "令牌已加密保存在本机系统凭据库" if result else "尚未配置该远端仓库的令牌"}


def store_credential(workspace, project_id, remote_url, username, token):
    normalized_remote = normalize_remote(remote_url)
    if not isinstance(token, str) or not token or any(char in token for char in "\r\n\0"):
        raise ValueError("令牌不能为空或包含控制字符")
    if not isinstance(username, str) or any(char in username for char in "\r\n\0:"):
        raise ValueError("仓库用户名无效")
    value = json.dumps({"username": username, "token": token, "remote": normalized_remote}, ensure_ascii=False).encode("utf-8")
    if len(value) > 2400:
        raise ValueError("令牌超过系统凭据库允许的长度")
    try:
        vault = _backend()
        target = credential_id(workspace, project_id, normalized_remote)
        vault.write(target, value)
        if vault.read(target) != value:
            raise OSError("credential verification failed")
    except (OSError, ValueError, TypeError):
        raise ValueError("无法写入系统凭据库；配置未保存。请检查本机凭据服务，不支持明文回退。") from None
    return {"configured": True, "credentialId": target, "message": "令牌已加密保存在本机系统凭据库"}
