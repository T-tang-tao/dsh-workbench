/** Presentation-only redaction: retain relative evidence locators and IDs, never rewrite the ledger. */
export function redactEvidenceText(text: string): string {
  return text
    .replace(/(authorization\s*[:=]\s*bearer\s+)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|token|password|passwd|secret)\s*[:=]\s*)["']?[^"'\s,;]+/gi, '$1[REDACTED]')
    .replace(/\beyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\b/g, '[REDACTED_JWT]')
    // Quoted path may contain spaces. Keep delimiters and redact the whole path.
    .replace(/(["'`])(?:file:\/\/\/|[A-Za-z]:[\\/]|\\\\|\/(?!\/))[^\r\n]*?\1/g, '$1[REDACTED_PATH]$1')
    // Bare drive/UNC/POSIX/file-URI path tokens; do not treat project-relative paths or HTTPS URLs as local paths.
    .replace(/(?<![A-Za-z0-9_:/\\])(?:file:\/\/\/|[A-Za-z]:[\\/]|\\\\|\/(?!\/))[^\s"'`<>|,;，；。！？、（）()\[\]{}]+/g, '[REDACTED_PATH]')
}
