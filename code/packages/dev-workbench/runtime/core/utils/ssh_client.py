"""Linux 连接客户端（paramiko 封装）。

职责：
- SSH 远程执行命令（支持 sudo）；
- SFTP 上传/下载；
- 连接信息来自 env.ssh，禁止硬编码。

安全约束（见 #8）：
- 默认 ``host_key_policy="reject"``：未知 host 不静默接受，遇未知主机立即抛
  ``paramiko.SSHException``；只有 ``known_hosts`` / ``host_key_policy="auto_add"``
  显式声明才允许回落；
- 连接日志、命令日志、stdout/stderr 输出统一经 ``security.redaction.redact``
  脱敏，禁止 password / token / cookie / JWT / Authorization 头落地；
- ``run()`` 拒绝把 self.password 直接拼进命令；调用方若硬把密码塞进 cmd 字符串
  也由 redaction 拉黑，避免被日志回看时泄漏。

仅在 env.ssh 配置存在时才实例化（惰性 import paramiko，未装不影响 API 用例）。
"""
from __future__ import annotations

import os
from typing import Any, Dict, Optional, Tuple

from security.policy import PolicyViolation
from security.redaction import redact
from utils.logger import log

_HOST_KEY_POLICIES = ("reject", "warning", "auto_add")


class SSHClient:
    """Paramiko SSHClient 的安全封装。

    参数：
        host_key_policy: 主机公钥策略。可选：

            - ``"reject"``（默认）：``paramiko.RejectPolicy``，未知 host 拒绝连接；
            - ``"warning"``：``paramiko.WarningPolicy``，仅打日志仍接受；
            - ``"auto_add"``：``paramiko.AutoAddPolicy``，写入 known_hosts。
              生产/test 环境严禁默认启用；只有兼容遗留 dev 沙箱时显式配。

        known_hosts: 可选路径，加载为可信 host key 池；未提供则 paramiko 使用
            ``~/.ssh/known_hosts`` / 默认路径。
        strip_sensitive_output: ``run()`` 输出 / 日志是否经 ``redact`` 拉黑敏感
            字段，默认 True。
    """

    def __init__(
        self,
        host: str,
        username: str,
        port: int = 22,
        password: Optional[str] = None,
        key_filename: Optional[str] = None,
        timeout: int = 10,
        *,
        host_key_policy: str = "reject",
        known_hosts: Optional[str] = None,
        strip_sensitive_output: bool = True,
    ):
        if host_key_policy not in _HOST_KEY_POLICIES:
            raise ValueError(
                f"host_key_policy 必须是 {_HOST_KEY_POLICIES} 之一，收到 {host_key_policy!r}"
            )
        self.host = host
        self.username = username
        self.port = port
        self.password = password
        self.key_filename = key_filename
        self.timeout = timeout
        self.host_key_policy = host_key_policy
        self.known_hosts = known_hosts
        self.strip_sensitive_output = strip_sensitive_output
        self._client = None

    @classmethod
    def from_env(cls, env: dict) -> "SSHClient":
        ssh = (env or {}).get("ssh", {}) or {}
        if not ssh:
            raise ValueError("环境配置缺少 ssh 段（env.ssh）")
        # env 显式配置 host_key_policy 时优先；缺失保留默认 reject。auto_add 必须显式。
        policy = str(ssh.get("host_key_policy", "reject")).lower()
        return cls(
            host=ssh["host"],
            username=ssh["username"],
            port=int(ssh.get("port", 22)),
            password=ssh.get("password"),
            key_filename=ssh.get("key_filename"),
            timeout=int(ssh.get("timeout", 10)),
            host_key_policy=policy,
            known_hosts=ssh.get("known_hosts"),
            strip_sensitive_output=bool(ssh.get("strip_sensitive_output", True)),
        )

    # ------------------------------------------------------------------
    # 内部工具
    # ------------------------------------------------------------------
    @staticmethod
    def _safe_log(level: str, msg: str, *args: Any) -> None:
        """统一日志入口：先 redact 再 log，避免临时参数中夹带敏感字面量。"""
        rendered_args = tuple(redact(arg) if isinstance(arg, str) else arg for arg in args)
        rendered_msg = redact(msg) if isinstance(msg, str) else msg
        getattr(log, level)(rendered_msg, *rendered_args)

    def _resolve_host_key_policy(self, paramiko_module: Any) -> Any:
        """根据 self.host_key_policy 返回 paramiko 策略实例。

        选择 ``warning`` 时额外标注日志，便于后续审计知道仍走兼容路径。
        """
        if self.host_key_policy == "reject":
            return paramiko_module.RejectPolicy()
        if self.host_key_policy == "warning":
            self._safe_log("warning", "SSH host_key_policy=warning，未知主机仅告警仍接受")
            return paramiko_module.WarningPolicy()
        if self.host_key_policy == "auto_add":
            self._safe_log(
                "warning",
                "SSH host_key_policy=auto_add 显式回退：首次连接未知 host 将写入 known_hosts，"
                "生产 / test 严禁默认启用",
            )
            return paramiko_module.AutoAddPolicy()
        raise ValueError(f"不支持的 host_key_policy: {self.host_key_policy!r}")

    def connect(self):
        if self._client is not None:
            return self._client
        import paramiko  # type: ignore

        client = paramiko.SSHClient()
        client.load_system_host_keys()
        if self.known_hosts:
            try:
                client.load_host_keys(self.known_hosts)
            except OSError as exc:
                # known_hosts 显式声明但加载失败：默认 reject 策略下该路径缺失即拒绝连接
                self._safe_log(
                    "error",
                    "SSH load_host_keys 失败 host=%s path=%s err=%s",
                    self.host,
                    self.known_hosts,
                    str(exc),
                )
                if self.host_key_policy == "reject":
                    raise
        client.set_missing_host_key_policy(self._resolve_host_key_policy(paramiko))
        client.connect(
            hostname=self.host,
            port=self.port,
            username=self.username,
            password=self.password,
            key_filename=self.key_filename,
            timeout=self.timeout,
        )
        self._client = client
        # 不打印 password（即使为空也不打印）；host/user/port 走 redact 兜底
        self._safe_log(
            "info",
            "SSH 已连接 user=%s host=%s port=%s policy=%s",
            self.username,
            self.host,
            self.port,
            self.host_key_policy,
        )
        return client

    def run(
        self,
        cmd: str,
        sudo: bool = False,
        timeout: int = 60,
        get_pty: bool = False,
    ) -> Tuple[int, str, str]:
        """执行命令，返回 ``(return_code, stdout, stderr)``。

        安全约束：
            - 命令字符串禁止包含 ``self.password`` 拼接段；命中立即抛
              ``PolicyViolation``，避免回看日志泄漏；
            - stdout/stderr 截断 500 字符再写日志前过 ``redact``，
              屏蔽 ``Authorization`` / ``Cookie`` / ``password=`` / Bearer 等。
        """
        if self.password and self.password in cmd:
            raise PolicyViolation("SSH 命令禁止拼接 self.password，避免日志泄漏")
        if not isinstance(cmd, str) or not cmd.strip():
            raise PolicyViolation("SSH 命令必须为非空字符串")

        client = self.connect()
        full = f"sudo -S {cmd}" if sudo else cmd
        # cmd 走 redact（兜底，防止调用方硬塞敏感字面量）
        self._safe_log("info", "SSH run: %s", full if not self.strip_sensitive_output else redact(full))
        stdin, stdout, stderr = client.exec_command(full, timeout=timeout, get_pty=get_pty)
        if sudo and self.password:
            # stdin 喂密码：不在任何日志记录 password 字面量
            self._safe_log("debug", "SSH sudo feed password via stdin len=%d", len(self.password))
            stdin.write(self.password + "\n")
            stdin.flush()
        out = stdout.read().decode("utf-8", "ignore")
        err = stderr.read().decode("utf-8", "ignore")
        rc = stdout.channel.recv_exit_status()
        out_preview = redact(out[:500])
        err_preview = redact(err[:500])
        self._safe_log("info", "SSH rc=%s | out=%s | err=%s", rc, out_preview, err_preview)
        return rc, out, err

    def put(self, local: str, remote: str) -> None:
        client = self.connect()
        sftp = client.open_sftp()
        try:
            sftp.put(local, remote)
            self._safe_log("info", "SFTP upload local=%s remote=%s", local, remote)
        finally:
            sftp.close()

    def get(self, remote: str, local: str) -> None:
        client = self.connect()
        sftp = client.open_sftp()
        try:
            sftp.get(remote, local)
            self._safe_log("info", "SFTP download remote=%s local=%s", remote, local)
        finally:
            sftp.close()

    def close(self):
        if self._client is not None:
            self._client.close()
            self._client = None

    def __enter__(self):
        self.connect()
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()


# 暴露给测试的安全标记位，便于契约测试断言"默认拒绝"
DEFAULT_HOST_KEY_POLICY = "reject"
